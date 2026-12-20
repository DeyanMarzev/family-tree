import { describe, it, expect, vi } from 'vitest'

vi.mock('@/services/api', () => import('./mocks/api.js'))
vi.mock('@/services/draftStorage', () => import('./mocks/draftStorage.js'))

import { server } from './mocks/api.js'
import { freshStores, sampleFamily } from './setup.js'
import { useFamilyStore } from '@/stores/family'
import { useChangesStore } from '@/stores/changes'

const writes = () => server.calls.filter(c => c.method !== 'GET')

async function load(role) {
  freshStores(role)
  const ids = sampleFamily(server)
  const family = useFamilyStore()
  await family.loadFromApi()
  server.calls = []
  return { family, changes: useChangesStore(), ids }
}

describe('loading', () => {
  it('maps API people and links into the store', async () => {
    const { family, ids } = await load('viewer')
    const alpha = family.persons.get(ids.alpha)
    expect(alpha.firstName).toBe('Alpha')
    expect(alpha.dob).toBe('1940-03-02')
    // Same field names as the API; empty text is '' in the store
    expect(alpha.thirdName).toBe('Sample')
    expect(alpha.secondName).toBe('')
    expect(alpha.currentResidence).toBe('')
    expect(family.relationships.find(r => r.type === 'partner')).toMatchObject({ marriageDate: null, divorceDate: null })
    expect(family.revision).toBe(1)
    expect(family.getParents(ids.gamma).sort()).toEqual([ids.alpha, ids.beta].sort())
    expect(family.getPartners(ids.alpha)).toEqual([ids.beta])
  })

  it('still loads from an older server without the change counter', async () => {
    freshStores('viewer')
    sampleFamily(server)
    server.fail = (method, path) => (path === '/revision' ? Object.assign(new Error('nf'), { status: 404 }) : null)
    const family = useFamilyStore()
    await family.loadFromApi()
    expect(family.persons.size).toBe(3)
    expect(family.revision).toBeNull()
  })
})

describe('editor saves', () => {
  it('sends only the changed fields, with their starting values', async () => {
    const { family, ids } = await load('editor')
    const alpha = family.persons.get(ids.alpha)
    await family.updatePerson(ids.alpha, { ...alpha, placeOfBirth: 'Plovdiv', dob: 'ABT 1940' })
    expect(writes()).toEqual([{
      method: 'PUT', path: `/persons/${ids.alpha}`,
      body: {
        dob: 'ABT 1940', placeOfBirth: 'Plovdiv',
        base: { dob: '1940-03-02', placeOfBirth: null },
      },
    }])
    expect(family.persons.get(ids.alpha).placeOfBirth).toBe('Plovdiv')
  })

  it('compares against the baseline the panel started from', async () => {
    const { family, ids } = await load('editor')
    const baseline = { ...family.persons.get(ids.alpha) }
    // Someone else's change arrived meanwhile; this edit only touched notes
    family.persons.set(ids.alpha, { ...baseline, placeOfBirth: 'Varna' })
    await family.updatePerson(ids.alpha, { ...baseline, notes: 'hi' }, baseline)
    expect(writes()[0].body).toEqual({ notes: 'hi', base: { notes: null } })
  })

  it('sends nothing when nothing changed', async () => {
    const { family, ids } = await load('editor')
    await family.updatePerson(ids.alpha, { ...family.persons.get(ids.alpha) })
    expect(writes()).toEqual([])
  })

  it('sends partner details', async () => {
    const { family } = await load('editor')
    await family.updateRelationship('r1'.padEnd(32, '0'), { marriageDate: '1968', marriagePlace: 'Sofia' })
    expect(writes()[0].body).toEqual({
      marriageDate: '1968', marriagePlace: 'Sofia', base: { marriageDate: null, marriagePlace: null },
    })
  })
})

describe('parent types', () => {
  it('starts a third parent as a step-parent', async () => {
    const { family, ids } = await load('editor')
    const stranger = await family.addPerson({ firstName: 'Delta', gender: 'male' })
    await family.addRelationship({ type: 'parent-child', personA: stranger.id, personB: ids.gamma })
    const post = writes().find(c => c.path === '/relationships')
    expect(post.body.parentType).toBe('step')
  })

  it('refuses a third birth parent', async () => {
    const { family, ids } = await load('admin')
    const stranger = await family.addPerson({ firstName: 'Delta', gender: 'male' })
    const rel = await family.addRelationship({ type: 'parent-child', personA: stranger.id, personB: ids.gamma })
    await expect(family.updateRelationship(rel.id, { parentType: 'birth' })).rejects.toThrow(/2 birth parents/)
    await expect(family.addRelationship({
      type: 'parent-child', personA: ids.gamma, personB: ids.alpha,
    })).rejects.toThrow(/cycle/)
  })
})

describe('admin draft', () => {
  it('records changes locally instead of saving', async () => {
    const { family, changes, ids } = await load('admin')
    await family.updatePerson(ids.alpha, { ...family.persons.get(ids.alpha), notes: 'first' })
    await family.updatePerson(ids.alpha, { ...family.persons.get(ids.alpha), notes: 'second', dod: '2001' })
    expect(writes()).toEqual([])
    expect(changes.operations).toEqual([{
      op: 'updatePerson', id: ids.alpha,
      data: { notes: 'second', dod: '2001' },
      base: { notes: null, dod: null },   // the server's values, from the first edit
    }])
  })

  it('folds edits of a new person into its creation', async () => {
    const { family, changes } = await load('admin')
    const p = await family.addPerson({ firstName: 'New', gender: 'female' })
    await family.updatePerson(p.id, { ...family.persons.get(p.id), placeOfBirth: 'Ruse' })
    expect(changes.operations).toHaveLength(1)
    expect(changes.operations[0]).toMatchObject({ op: 'createPerson', data: { firstName: 'New', placeOfBirth: 'Ruse' } })
  })

  it('drops everything about a person added and removed in the same draft', async () => {
    const { family, changes, ids } = await load('admin')
    const p = await family.addPerson({ firstName: 'Temp' })
    await family.addRelationship({ type: 'partner', personA: p.id, personB: ids.gamma })
    const ev = await family.addEvent({ personId: p.id, type: 'work', place: 'X' })
    await family.updateEvent(ev.id, { place: 'Y' })
    await family.deletePerson(p.id)
    expect(changes.operations).toEqual([])
  })

  it('keeps events in date order and coalesces their edits', async () => {
    const { family, changes, ids } = await load('admin')
    await family.addEvent({ personId: ids.alpha, type: 'burial', date: '2001' })
    const moved = await family.addEvent({ personId: ids.alpha, type: 'moved', date: '1965', place: 'Sofia' })
    await family.updateEvent(moved.id, { note: 'by train' })
    expect(family.persons.get(ids.alpha).events.map(e => e.type)).toEqual(['moved', 'burial'])
    expect(changes.operations.map(o => o.op)).toEqual(['createEvent', 'createEvent'])
    expect(changes.operations[1].data).toMatchObject({ type: 'moved', note: 'by train' })
    await family.deleteEvent(moved.id)
    expect(changes.operations.map(o => o.op)).toEqual(['createEvent'])
  })

  it('sends the whole draft in one save', async () => {
    const { family, changes, ids } = await load('admin')
    await family.updatePerson(ids.beta, { ...family.persons.get(ids.beta), notes: 'x' })
    expect(await changes.save()).toBe(true)
    const post = writes().find(c => c.path === '/changes')
    expect(post.body.operations).toHaveLength(1)
    expect(changes.operations).toEqual([])
  })
})

describe("other people's changes", () => {
  it('reloads and replays the draft, flagging fields both changed', async () => {
    const { family, changes, ids } = await load('admin')
    await family.updatePerson(ids.alpha, { ...family.persons.get(ids.alpha), placeOfBirth: 'Mine', notes: 'n' })
    // Someone else changes the same place of birth, and Beta's notes
    server.persons[0].placeOfBirth = 'Theirs'
    server.persons[1].notes = 'their note'
    server.revision = 2
    await changes.checkServer()

    expect(family.revision).toBe(2)
    expect(family.persons.get(ids.beta).notes).toBe('their note')        // theirs arrives
    expect(family.persons.get(ids.alpha).placeOfBirth).toBe('Mine')        // the draft stays on top
    expect(changes.conflicts).toEqual([{
      kind: 'person', id: ids.alpha, fields: [{ field: 'placeOfBirth', theirs: 'Theirs', mine: 'Mine' }],
    }])
    expect(await changes.save()).toBe(false)   // blocked until resolved
  })

  it('"keep mine" saves over theirs; "use theirs" drops the change', async () => {
    const { family, changes, ids } = await load('admin')
    const alpha = family.persons.get(ids.alpha)
    await family.updatePerson(ids.alpha, { ...alpha, placeOfBirth: 'Mine', notes: 'Mine too' })
    Object.assign(server.persons[0], { placeOfBirth: 'Theirs', notes: 'Theirs too' })
    server.revision = 2
    await changes.checkServer()
    const [conflict] = changes.conflicts
    expect(conflict.fields.map(f => f.field).sort()).toEqual(['notes', 'placeOfBirth'])

    // Resolve per conflict (both fields belong to one person here)
    changes.resolveConflict({ ...conflict, fields: [conflict.fields.find(f => f.field === 'notes')] }, 'theirs')
    changes.resolveConflict({ ...conflict, fields: [conflict.fields.find(f => f.field === 'placeOfBirth')] }, 'mine')
    changes.conflicts = []
    const op = changes.operations[0]
    expect(op.data).toEqual({ placeOfBirth: 'Mine' })
    expect(op.base).toEqual({ placeOfBirth: 'Theirs' })
    expect(family.persons.get(ids.alpha).notes).toBe('Theirs too')
  })

  it('drops draft changes that no longer apply', async () => {
    const { family, changes, ids } = await load('admin')
    await family.updatePerson(ids.gamma, { ...family.persons.get(ids.gamma), notes: 'x' })
    server.persons = server.persons.filter(p => p.id !== ids.gamma)
    server.relationships = server.relationships.filter(r => r.type === 'partner')
    server.revision = 3
    await changes.checkServer()
    expect(changes.operations).toEqual([])
    expect(family.persons.has(ids.gamma)).toBe(false)
  })

  it('does nothing when the counter has not moved', async () => {
    const { changes } = await load('editor')
    await changes.checkServer()
    expect(server.calls.map(c => c.path)).toEqual(['/revision'])
  })
})

describe('moving cards', () => {
  const tick = () => new Promise(r => setTimeout(r, 0))

  it('saves an editor’s move in the Rows layout straight away, keeping the Free position', async () => {
    const { ids } = await load('editor')
    const { useLayoutStore } = await import('@/stores/layout')
    const layout = useLayoutStore()
    layout.setPositionSilent(ids.alpha, 100, 200, 5)
    const before = { ...layout.getPosition(ids.alpha) }
    layout.movePeople([{ id: ids.alpha, before, after: { ...before, rx: 30, ry: -10 } }])
    await tick()
    const put = writes().find(c => c.method === 'PUT' && c.path === '/layouts')
    expect(put.body.positions[ids.alpha]).toEqual({ x: 100, y: 200, dy: 5, rx: 30, ry: -10 })

    // Moving the card in the Free layout keeps its Rows offset
    layout.setPosition(ids.alpha, 150, 200, 0)
    expect(layout.getPosition(ids.alpha)).toMatchObject({ x: 150, rx: 30, ry: -10 })
    expect(layout.getRowOffsets().get(ids.alpha)).toEqual({ rx: 30, ry: -10 })

    // Undo puts the Rows offset back too
    layout.undo()
    expect(layout.getPosition(ids.alpha)).toMatchObject({ x: 100, rx: 0, ry: 0 })
    expect(layout.getRowOffsets().has(ids.alpha)).toBe(false)
  })

  it('sends an admin’s Rows move with the Save', async () => {
    const { changes, ids } = await load('admin')
    const { useLayoutStore } = await import('@/stores/layout')
    const layout = useLayoutStore()
    layout.setPositionSilent(ids.beta, 1, 2, 0)
    const before = { ...layout.getPosition(ids.beta) }
    layout.movePeople([{ id: ids.beta, before, after: { ...before, rx: 0, ry: 40 } }])
    await tick()
    expect(writes()).toEqual([])
    expect(await changes.save()).toBe(true)
    const post = writes().find(c => c.path === '/changes')
    expect(post.body.positions[ids.beta]).toMatchObject({ rx: 0, ry: 40 })
  })
})

describe('details panel', () => {
  it('closes when nobody is selected', async () => {
    freshStores('viewer')
    const { useUiStore } = await import('@/stores/ui')
    const ui = useUiStore()
    ui.selectPerson('p1')
    expect(ui.panelOpen).toBe(true)
    ui.clearSelection()
    await Promise.resolve()
    expect(ui.panelOpen).toBe(false)
    // A tap that only highlights doesn't bring it back
    ui.highlightPerson('p2')
    await Promise.resolve()
    expect(ui.panelOpen).toBe(false)
  })

  it('opens a newly added person ready for their name', async () => {
    freshStores('editor')
    const { useUiStore } = await import('@/stores/ui')
    const ui = useUiStore()
    ui.openNewPerson('new1')
    expect(ui.selectedPersonId).toBe('new1')
    expect(ui.panelOpen).toBe(true)
    expect(ui.nameFieldFor).toBe('new1')
  })
})

describe('people without a name', () => {
  it('are labelled in the chosen language', async () => {
    const { i18n } = await import('@/i18n')
    const { noName } = await import('@/utils/noName')
    const { displayName } = await import('@/canvas/cardRenderer.js')
    const before = i18n.global.locale.value
    i18n.global.locale.value = 'en'
    expect(displayName({ firstName: '', thirdName: '' })).toBe('No name yet')
    i18n.global.locale.value = 'bg'
    expect(noName()).not.toBe('No name yet')
    expect(noName()).not.toBe('Unknown')
    i18n.global.locale.value = before
  })
})

describe('focus', () => {
  it('reaches back to grandparents, changeable, and resets on a new focus', async () => {
    const { useUiStore } = await import('@/stores/ui')
    const ui = useUiStore()
    ui.setFocus('p1')
    expect(ui.focusDepth).toBe(2)
    ui.setFocusDepth(4)
    expect(ui.focusDepth).toBe(4)
    ui.setFocusDepth(0)
    expect(ui.focusDepth).toBe(1)
    ui.setFocusDepth(3)
    ui.setFocus('p2')
    expect(ui.focusDepth).toBe(2)
  })

  it('remembers who was added while focused, and forgets on leaving', async () => {
    freshStores('editor')
    const { useUiStore } = await import('@/stores/ui')
    const ui = useUiStore()
    ui.keepInFocus('x')            // not focusing: nothing to remember
    expect(ui.focusAdded.size).toBe(0)
    ui.setFocus('p1')
    ui.keepInFocus('new1')
    expect([...ui.focusAdded]).toEqual(['new1'])
    ui.clearFocus()
    expect(ui.focusPersonId).toBeNull()
    expect(ui.focusAdded.size).toBe(0)
  })
})

describe('how are we related', () => {
  it('picks the first person, then the second, and can swap or close', async () => {
    freshStores('viewer')
    const { useUiStore } = await import('@/stores/ui')
    const ui = useUiStore()
    ui.startRelationPick('p1')
    expect(ui.relationPickFrom).toBe('p1')
    expect(ui.relation).toBeNull()
    ui.setRelation('p1', 'p2')
    expect(ui.relationPickFrom).toBeNull()
    expect(ui.relation).toEqual({ a: 'p1', b: 'p2' })
    ui.swapRelation()
    expect(ui.relation).toEqual({ a: 'p2', b: 'p1' })
    ui.relationPath = ['p2', 'p1']
    ui.clearRelation()
    expect(ui.relation).toBeNull()
    expect(ui.relationPath).toEqual([])
  })
})
