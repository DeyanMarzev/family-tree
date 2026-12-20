import { describe, it, expect } from 'vitest'
import { relate, describe as say } from '@/utils/kinship'

// A made-up family:
//   Old ─ George+Grace ─ Dan+Mary ─ Tom (+Wendy ─ Kid), Sue
//       └ Gus          │ Dan+Eve (past) ─ Hal (Ste is his stepfather)
//                      └ Alice+Bob ─ Carl ─ Cara
//   Mary's brother Max; Wendy's father Walt and brother Wes; Nobody.
const people = [
  ['old', 'm'], ['george', 'm'], ['grace', 'f'], ['gus', 'm'], ['dan', 'm'], ['mary', 'f'],
  ['eve', 'f'], ['alice', 'f'], ['bob', 'm'], ['tom', 'm'], ['sue', 'f'], ['hal', 'm'],
  ['carl', 'm'], ['cara', 'f'], ['wendy', 'f'], ['kid', 'm'], ['walt', 'm'], ['wes', 'm'],
  ['max', 'm'], ['ste', 'm'], ['granny', 'f'], ['nobody', 'n'],
]
const persons = new Map(people.map(([id, g]) => [id, {
  id, firstName: id[0].toUpperCase() + id.slice(1),
  gender: g === 'm' ? 'male' : g === 'f' ? 'female' : 'unknown',
}]))
const pc = (parent, child, parentType = 'birth') => ({ type: 'parent-child', personA: parent, personB: child, parentType })
const pr = (a, b, status = 'current') => ({ type: 'partner', personA: a, personB: b, status })
const rels = [
  pc('old', 'george'), pc('old', 'gus'),
  pr('george', 'grace'), pc('george', 'dan'), pc('grace', 'dan'), pc('george', 'alice'), pc('grace', 'alice'),
  pr('dan', 'mary'), pc('dan', 'tom'), pc('mary', 'tom'), pc('dan', 'sue'), pc('mary', 'sue'),
  pr('dan', 'eve', 'past'), pc('dan', 'hal'), pc('eve', 'hal'), pc('ste', 'hal', 'step'),
  pr('alice', 'bob'), pc('alice', 'carl'), pc('bob', 'carl'), pc('carl', 'cara'),
  pr('tom', 'wendy'), pc('tom', 'kid'), pc('wendy', 'kid'),
  pc('walt', 'wendy'), pc('walt', 'wes'), pc('granny', 'mary'), pc('granny', 'max'),
]
const nameOf = p => p.firstName

function both(a, b) {
  const r = relate(a, b, rels)
  return [say(r, a, b, persons, nameOf, 'en'), say(r, a, b, persons, nameOf, 'bg')]
}

describe('how two people are related', () => {
  it('parents, grandparents and children', () => {
    expect(both('dan', 'tom')).toEqual(['Dan is Tom\'s father.', 'Dan е баща на Tom.'])
    expect(both('old', 'tom')).toEqual(['Old is Tom\'s great-grandfather.', 'Old е прадядо на Tom.'])
    expect(both('cara', 'george')).toEqual(['Cara is George\'s great-granddaughter.', 'Cara е правнучка на George.'])
  })

  it('brothers and sisters, full and half', () => {
    expect(both('sue', 'tom')).toEqual(['Sue is Tom\'s sister.', 'Sue е сестра на Tom.'])
    expect(both('hal', 'tom')).toEqual(['Hal is Tom\'s half-brother.', 'Hal е полубрат на Tom.'])
  })

  it('uncles and aunts on either side, nephews and cousins', () => {
    expect(both('alice', 'tom')).toEqual(['Alice is Tom\'s aunt.', 'Alice е леля на Tom.'])
    expect(both('max', 'tom')[1]).toBe('Max е вуйчо на Tom.')     // mother's brother
    expect(both('dan', 'carl')[1]).toBe('Dan е вуйчо на Carl.')   // Carl's mother is Dan's sister
    expect(both('tom', 'alice')).toEqual(['Tom is Alice\'s nephew.', 'Tom е племенник на Alice.'])
    expect(both('carl', 'tom')).toEqual(['Carl is Tom\'s cousin.', 'Carl е братовчед на Tom.'])
  })

  it('names the person in between when one word is not enough', () => {
    expect(both('gus', 'tom')).toEqual([
      'Gus is the brother of George, Tom\'s grandfather.',
      'Gus е брат на George, дядото на Tom.',
    ])
    expect(both('cara', 'tom')).toEqual([
      'Cara is the daughter of Carl, Tom\'s cousin.',
      'Cara е дъщеря на Carl, братовчеда на Tom.',
    ])
  })

  it('partners and step-parents', () => {
    expect(both('wendy', 'tom')).toEqual(['Wendy is Tom\'s wife.', 'Wendy е съпруга на Tom.'])
    expect(both('eve', 'dan')).toEqual(['Eve is Dan\'s ex-wife.', 'Eve е бивша съпруга на Dan.'])
    // Dan's wife now is Hal's stepmother; his former wife is just that
    expect(both('mary', 'hal')).toEqual(['Mary is Hal\'s stepmother.', 'Mary е мащеха на Hal.'])
    expect(both('eve', 'tom')).toEqual([
      'Eve is the ex-wife of Dan, Tom\'s father.',
      'Eve е бивша съпруга на Dan, бащата на Tom.',
    ])
    expect(both('ste', 'hal')).toEqual(['Ste is Hal\'s stepfather.', 'Ste е пастрок на Hal.'])
    expect(both('hal', 'ste')).toEqual(['Hal is Ste\'s stepson.', 'Hal е доведен син на Ste.'])
  })

  it('in-laws, with the Bulgarian word for each side', () => {
    expect(both('walt', 'tom')).toEqual(['Walt is Tom\'s father-in-law.', 'Walt е тъст на Tom.'])
    expect(both('mary', 'wendy')).toEqual(['Mary is Wendy\'s mother-in-law.', 'Mary е свекърва на Wendy.'])
    expect(both('wes', 'tom')[1]).toBe('Wes е шурей на Tom.')
    expect(both('sue', 'wendy')[1]).toBe('Sue е зълва на Wendy.')
    expect(both('wendy', 'dan')).toEqual(['Wendy is Dan\'s daughter-in-law.', 'Wendy е снаха на Dan.'])
    expect(both('tom', 'walt')).toEqual(['Tom is Walt\'s son-in-law.', 'Tom е зет на Walt.'])
    expect(both('wendy', 'sue')).toEqual(['Wendy is Sue\'s sister-in-law.', 'Wendy е снаха на Sue.'])
  })

  it('a partner of a relative, and a relative of a partner', () => {
    expect(both('wendy', 'carl')).toEqual([
      'Wendy is the wife of Tom, Carl\'s cousin.',
      'Wendy е съпруга на Tom, братовчеда на Carl.',
    ])
    expect(both('carl', 'wendy')).toEqual([
      'Carl is the cousin of Tom, Wendy\'s husband.',
      'Carl е братовчед на Tom, мъжа на Wendy.',
    ])
  })

  it('further away: a chain of one-word steps, naming each person', () => {
    expect(both('wes', 'carl')).toEqual([
      'Wes is the brother-in-law of Tom, Carl\'s cousin.',
      'Wes е шурей на Tom, братовчеда на Carl.',
    ])
    expect(both('walt', 'carl')[1]).toBe('Walt е тъст на Tom, братовчеда на Carl.')
    // The fewest steps win: through Wes's nephew rather than his sister's husband
    expect(both('wes', 'cara')).toEqual([
      'Wes is the uncle of Kid, Cara\'s second cousin.',
      'Wes е вуйчо на Kid, втория братовчед на Cara.',
    ])
    expect(both('walt', 'cara')[1]).toBe('Walt е дядо на Kid, втория братовчед на Cara.')
    // Three steps
    expect(both('eve', 'cara')).toEqual([
      'Eve is the ex-wife of Dan, the brother of Alice, Cara\'s grandmother.',
      'Eve е бивша съпруга на Dan, брата на Alice, бабата на Cara.',
    ])
    const r = relate('wes', 'carl', rels)
    expect(r.kind).toBe('chain')
    expect(r.path[0]).toBe('wes')
    expect(r.path[r.path.length - 1]).toBe('carl')
  })

  it('not connected, or the same person', () => {
    expect(relate('nobody', 'tom', rels).kind).toBe('none')
    expect(both('nobody', 'tom')[1]).toBe('Nobody и Tom не са свързани в дървото.')
    expect(relate('tom', 'tom', rels).kind).toBe('same')
  })

  it('gives the chain of people for highlighting', () => {
    expect(relate('cara', 'tom', rels).path).toEqual(['cara', 'carl', 'alice', expect.any(String), 'dan', 'tom'])
    expect(relate('walt', 'tom', rels).path).toEqual(['walt', 'wendy', 'tom'])
  })
})
