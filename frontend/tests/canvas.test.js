import { describe, it, expect } from 'vitest'
import { autoArrange, getTimelineY } from '@/canvas/layout'
import { computeHiddenPersonIds, drawConnections } from '@/canvas/connectionRenderer'
import { CARD_W, CARD_H } from '@/canvas/cardRenderer'

const people = (...ids) => new Map(ids.map(id => [id, { id }]))
const partner = (a, b) => ({ type: 'partner', personA: a, personB: b })
const parent = (p, c, parentType) => ({ type: 'parent-child', personA: p, personB: c, parentType })

describe('auto-arrange', () => {
  it('puts partners side by side and children one row lower, centred under them', () => {
    const pos = autoArrange(people('dad', 'mum', 'kid'), [
      partner('dad', 'mum'), parent('dad', 'kid'), parent('mum', 'kid'),
    ])
    const [dad, mum, kid] = ['dad', 'mum', 'kid'].map(id => pos.get(id))
    expect(dad.y).toBe(mum.y)
    expect(mum.x - dad.x).toBeGreaterThan(CARD_W)
    expect(kid.y).toBeGreaterThan(dad.y)
    const coupleMid = (dad.x + mum.x + CARD_W) / 2
    expect(kid.x + CARD_W / 2).toBeCloseTo(coupleMid)
  })

  it('stacks three generations', () => {
    const pos = autoArrange(people('g', 'p', 'c'), [parent('g', 'p'), parent('p', 'c')])
    const ys = ['g', 'p', 'c'].map(id => pos.get(id).y)
    expect(ys[0]).toBeLessThan(ys[1])
    expect(ys[1]).toBeLessThan(ys[2])
  })

  it('places a child by its birth parents, not a step-parent', () => {
    // The step-father's line is three generations deep; the child must sit
    // one row below the mother, not be pulled down below the step-father.
    const pos = autoArrange(people('mum', 's1', 's2', 'stepdad', 'kid'), [
      parent('mum', 'kid'),
      parent('s1', 's2'), parent('s2', 'stepdad'), parent('stepdad', 'kid', 'step'),
    ])
    const rowGap = pos.get('s2').y - pos.get('s1').y
    expect(pos.get('kid').y - pos.get('mum').y).toBe(rowGap)
    // Without a birth parent in the tree, an adoptive link still places the child
    const adopted = autoArrange(people('a', 'k'), [parent('a', 'k', 'adoptive')])
    expect(adopted.get('k').y).toBeGreaterThan(adopted.get('a').y)
  })

  it('never overlaps cards in a row', () => {
    const ids = ['p1', 'p2', 'c1', 'c2', 'c3', 'c4', 'x']
    const pos = autoArrange(people(...ids), [
      partner('p1', 'p2'), ...['c1', 'c2', 'c3', 'c4'].flatMap(c => [parent('p1', c), parent('p2', c)]),
    ])
    const rows = new Map()
    for (const [, p] of pos) rows.set(p.y, [...(rows.get(p.y) || []), p.x].sort((a, b) => a - b))
    for (const xs of rows.values()) {
      for (let i = 1; i < xs.length; i++) expect(xs[i] - xs[i - 1]).toBeGreaterThanOrEqual(CARD_W)
    }
    expect(pos.size).toBe(ids.length)
  })

  it('copes with an empty tree', () => {
    expect(autoArrange(new Map(), []).size).toBe(0)
    expect(autoArrange(null, null).size).toBe(0)
  })
})

describe('timeline', () => {
  it('maps years linearly between the margins', () => {
    expect(getTimelineY(1900, 1900, 2000, 1200)).toBe(100)
    expect(getTimelineY(2000, 1900, 2000, 1200)).toBe(1100)
    expect(getTimelineY(1950, 1900, 2000, 1200)).toBe(600)
    expect(getTimelineY(null, 1900, 2000, 1200)).toBe(600)
  })
})

describe('collapsing a couple', () => {
  it('hides their children and the children’s families, not the couple', () => {
    const rels = [
      partner('a', 'b'), parent('a', 'k'), parent('b', 'k'),
      partner('k', 'spouse'), parent('k', 'gk'), parent('spouse', 'gk'),
      parent('a', 'half'),  // only one of the couple: stays visible
    ]
    const hidden = computeHiddenPersonIds(rels, new Set(['a|b']))
    expect([...hidden].sort()).toEqual(['gk', 'k', 'spouse'])
    expect(computeHiddenPersonIds(rels, new Set()).size).toBe(0)
  })
})

// A canvas stand-in that records the dash pattern of every stroke
function recordingContext() {
  const strokes = []
  let dash = []
  let path = []
  const ctx = new Proxy({}, {
    get(target, key) {
      if (key in target) return target[key]
      if (key === 'setLineDash') return d => { dash = d }
      if (key === 'beginPath') return () => { path = [] }
      if (key === 'moveTo' || key === 'lineTo') return (x, y) => path.push([x, y])
      if (key === 'stroke') return () => strokes.push({ dashed: dash.length > 0, path: [...path] })
      return () => {}
    },
    set(target, key, value) { target[key] = value; return true },
  })
  return { ctx, strokes }
}

describe('drawing links', () => {
  const colors = { parentChildLine: '#888', accent: '#00f', cardDefault: '#fff' }
  const pos = new Map([
    ['dad', { x: 0, y: 0 }], ['mum', { x: 200, y: 0 }],
    ['kid', { x: 100, y: 300 }], ['stepkid', { x: 300, y: 300 }],
  ])
  const strokeTo = (strokes, p) => strokes.filter(s => s.path.some(([x, y]) => x === p.x + CARD_W / 2 && y === p.y))

  it('draws birth links solid and other parent types dashed', () => {
    const { ctx, strokes } = recordingContext()
    drawConnections(ctx, [
      partner('dad', 'mum'),
      parent('dad', 'kid', 'birth'), parent('mum', 'kid'),
      parent('dad', 'stepkid', 'step'), parent('mum', 'stepkid', 'step'),
    ], pos, colors, 1, new Set())
    const kid = strokeTo(strokes, pos.get('kid'))
    const step = strokeTo(strokes, pos.get('stepkid'))
    expect(kid.length).toBeGreaterThan(0)
    expect(step.length).toBeGreaterThan(0)
    expect(kid.every(s => !s.dashed)).toBe(true)
    expect(step.every(s => s.dashed)).toBe(true)
  })

  it('offers a collapse toggle for a couple with children, and hides them when collapsed', () => {
    const rels = [partner('dad', 'mum'), parent('dad', 'kid'), parent('mum', 'kid')]
    const open = drawConnections(recordingContext().ctx, rels, pos, colors, 1, new Set())
    expect(open.coupleToggleAreas).toHaveLength(1)
    expect(open.coupleToggleAreas[0]).toMatchObject({ coupleKey: 'dad|mum', y: CARD_H / 2 })
    expect(open.hiddenPersonIds.size).toBe(0)

    const { ctx, strokes } = recordingContext()
    const closed = drawConnections(ctx, rels, pos, colors, 1, new Set(['dad|mum']))
    expect([...closed.hiddenPersonIds]).toEqual(['kid'])
    expect(strokeTo(strokes, pos.get('kid'))).toHaveLength(0)
  })
})
