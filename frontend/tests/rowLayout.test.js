import { describe, it, expect } from 'vitest'
import { rowLayout, withOffsets, withoutHidden, lineageOf, assignBusLanes, familyOf, addButtonsFor, ROW_CARD_W, ROW_CARD_H, ROW_H } from '@/canvas/rowLayout'
import { computeHiddenPersonIds } from '@/canvas/connectionRenderer'
import { initials } from '@/canvas/cardRenderer'

const person = (id, dob, gender) => [id, { id, dob: dob ? `${dob}-01-01` : null, gender }]
const people = (...list) => new Map(list.map(p => (Array.isArray(p) ? person(...p) : person(p))))
const partner = (a, b, status) => ({ type: 'partner', personA: a, personB: b, status })
const parent = (p, c, parentType) => ({ type: 'parent-child', personA: p, personB: c, parentType })
const kids = (a, b, ...cs) => cs.flatMap(c => [parent(a, c), parent(b, c)])
const centre = p => p.x + ROW_CARD_W / 2

// Three generations, two families joined by a marriage, a second marriage
// and a step-child: enough to tangle a naive layout.
function sampleTree() {
  const persons = people(
    ['g1', 1900, 'male'], ['g2', 1902, 'female'],
    ['a', 1925], ['b', 1928], ['c', 1931],
    ['q1', 1880], ['q2', 1882], ['p1', 1898], ['p2', 1900], ['d', 1926], ['e', 1930],
    ['a2', 1927],
    ['k1', 1950], ['k2', 1952], ['k3', 1955], ['k4', 1958], ['k5', 1960],
    ['x', 1949], ['y', 1951],
  )
  const rels = [
    partner('g1', 'g2'), ...kids('g1', 'g2', 'a', 'b', 'c'),
    partner('q1', 'q2'), ...kids('q1', 'q2', 'p1'),
    partner('p1', 'p2'), ...kids('p1', 'p2', 'd', 'e'),
    partner('a', 'd'), ...kids('a', 'd', 'k1', 'k2'),
    partner('a', 'a2', 'past'), ...kids('a', 'a2', 'k3'),
    partner('c', 'e'), ...kids('c', 'e', 'k4', 'k5'),
    parent('a', 'x', 'step'), parent('y', 'x'), partner('y', 'k5'),
  ]
  return { persons, rels }
}

describe('row layout', () => {
  it('puts partners side by side and a child one row lower, centred under them', () => {
    const { positions: pos } = rowLayout(people('dad', 'mum', 'kid'), [
      partner('dad', 'mum'), ...kids('dad', 'mum', 'kid'),
    ])
    const [dad, mum, kid] = ['dad', 'mum', 'kid'].map(id => pos.get(id))
    expect(dad.y).toBe(mum.y)
    expect(Math.abs(mum.x - dad.x)).toBeGreaterThan(ROW_CARD_W)
    expect(kid.y - dad.y).toBe(ROW_H)
    expect(centre(kid)).toBeCloseTo((Math.min(dad.x, mum.x) + ROW_CARD_W + Math.max(dad.x, mum.x)) / 2, 0)
  })

  it('orders siblings by birth year', () => {
    const { positions: pos } = rowLayout(
      people('dad', 'mum', ['young', 1990], ['old', 1980], ['mid', 1985]),
      [partner('dad', 'mum'), ...kids('dad', 'mum', 'young', 'old', 'mid')],
    )
    const xs = ['old', 'mid', 'young'].map(id => pos.get(id).x)
    expect(xs[0]).toBeLessThan(xs[1])
    expect(xs[1]).toBeLessThan(xs[2])
  })

  it('keeps an in-law in line even when their family goes back further', () => {
    const { positions: pos } = rowLayout(
      people('g', 'son', 'r1', 'r2', 'r3', 'wife'),
      [parent('g', 'son'), parent('r1', 'r2'), parent('r2', 'r3'), parent('r3', 'wife'), partner('son', 'wife')],
    )
    expect(pos.get('son').y).toBe(pos.get('wife').y)
    expect(pos.get('son').y - pos.get('g').y).toBe(ROW_H)
    expect(pos.get('wife').y - pos.get('r3').y).toBe(ROW_H)
  })

  it('moves a whole branch of ancestors down so no line skips a row', () => {
    // On the father's side a marriage across generations (y is p's aunt)
    // pushes the child a row down. The mother and her parent, who have no
    // other ties, must come down with it instead of leaving a gap.
    const { positions: pos } = rowLayout(
      people('g', 'mum', 'kid', 'p', 'y', 'x', 'r'),
      [
        parent('g', 'mum'), parent('mum', 'kid'), parent('p', 'kid'),
        partner('p', 'y'), parent('r', 'y'), parent('r', 'x'), parent('x', 'p'),
      ],
    )
    expect(pos.get('kid').y - pos.get('mum').y).toBe(ROW_H)
    expect(pos.get('mum').y - pos.get('g').y).toBe(ROW_H)
    expect(pos.get('kid').y - pos.get('p').y).toBe(ROW_H)
  })

  it('places a child by its birth parents, not a step-parent', () => {
    const { persons, rels } = sampleTree()
    const { positions: pos, families } = rowLayout(persons, rels)
    expect(pos.get('x').y - pos.get('y').y).toBe(ROW_H)
    const step = families.find(f => f.parents.length === 1 && f.parents[0] === 'a')
    expect(step.dashed).toBe(true)
    expect(step.drops.map(d => d.id)).toEqual(['x'])
  })

  it('keeps siblings together, with only their partners between them', () => {
    const { persons, rels } = sampleTree()
    const { positions } = rowLayout(persons, rels)
    const families = [['a', 'b', 'c'], ['k1', 'k2'], ['k4', 'k5']]
    const partnersOf = id => rels.filter(r => r.type === 'partner' && (r.personA === id || r.personB === id))
      .map(r => (r.personA === id ? r.personB : r.personA))
    for (const sibs of families) {
      const y = positions.get(sibs[0]).y
      const xs = sibs.map(id => positions.get(id).x)
      const allowed = new Set([...sibs, ...sibs.flatMap(partnersOf)])
      for (const [id, p] of positions) {
        if (p.y === y && p.x > Math.min(...xs) && p.x < Math.max(...xs)) expect(allowed.has(id)).toBe(true)
      }
    }
  })

  it('never overlaps cards in a row', () => {
    const { persons, rels } = sampleTree()
    const { positions } = rowLayout(persons, rels)
    expect(positions.size).toBe(persons.size)
    const rows = new Map()
    for (const p of positions.values()) rows.set(p.y, [...(rows.get(p.y) || []), p.x].sort((a, b) => a - b))
    for (const xs of rows.values()) {
      for (let i = 1; i < xs.length; i++) expect(xs[i] - xs[i - 1]).toBeGreaterThanOrEqual(ROW_CARD_W)
    }
  })

  it('never runs a line through a card', () => {
    const { persons, rels } = sampleTree()
    const { positions, families, partnerLines } = rowLayout(persons, rels)
    const cards = [...positions.values()]
    // Strictly inside a card (touching its edge is how lines reach it)
    const hitsCard = (x1, y1, x2, y2) => cards.some(c => {
      const [lx, hx] = [Math.min(x1, x2), Math.max(x1, x2)]
      const [ly, hy] = [Math.min(y1, y2), Math.max(y1, y2)]
      return hx > c.x + 0.5 && lx < c.x + ROW_CARD_W - 0.5 && hy > c.y + 0.5 && ly < c.y + ROW_CARD_H - 0.5
    })
    for (const f of families) {
      const trunk = [...f.trunk, [f.tx, f.busY]]
      for (let i = 1; i < trunk.length; i++) {
        expect(hitsCard(trunk[i - 1][0], trunk[i - 1][1], trunk[i][0], trunk[i][1])).toBe(false)
      }
      expect(hitsCard(f.minX, f.busY, f.maxX, f.busY)).toBe(false)
      for (const d of f.drops) expect(hitsCard(d.x, f.busY, d.x, d.y)).toBe(false)
    }
    for (const p of partnerLines) {
      for (let i = 1; i < p.points.length; i++) {
        expect(hitsCard(p.points[i - 1][0], p.points[i - 1][1], p.points[i][0], p.points[i][1])).toBe(false)
      }
    }
  })

  it('gives overlapping bars in the same gap different heights', () => {
    const { persons, rels } = sampleTree()
    const { families } = rowLayout(persons, rels)
    for (const a of families) {
      for (const b of families) {
        if (a === b || a.busY !== b.busY) continue
        expect(a.maxX < b.minX || b.maxX < a.minX).toBe(true)
      }
    }
  })

  it('marks a separated couple', () => {
    const { persons, rels } = sampleTree()
    const { partnerLines } = rowLayout(persons, rels)
    expect(partnerLines.find(p => p.coupleKey === 'a|a2').past).toBe(true)
    expect(partnerLines.find(p => p.coupleKey === 'a|d').past).toBe(false)
  })

  it('copes with an empty tree and with people who have no relatives', () => {
    expect(rowLayout(new Map(), []).positions.size).toBe(0)
    expect(rowLayout(null, null).positions.size).toBe(0)
    expect(rowLayout(people('solo', 'other'), []).positions.size).toBe(2)
  })
})

describe('folding a couple', () => {
  it('hides the branch below and moves nobody else', () => {
    const { persons, rels } = sampleTree()
    const full = rowLayout(persons, rels)
    const hidden = computeHiddenPersonIds(rels, new Set(['c|e']))
    expect([...hidden].sort()).toEqual(['k4', 'k5', 'x', 'y'])
    const folded = withoutHidden(full, hidden)
    for (const [id, p] of folded.positions) expect(p).toEqual(full.positions.get(id))
    expect(folded.positions.size).toBe(persons.size - hidden.size)
    // No line leads to a hidden person
    for (const f of folded.families) {
      for (const d of f.drops) expect(hidden.has(d.id)).toBe(false)
    }
    for (const p of folded.partnerLines) expect(hidden.has(p.a) || hidden.has(p.b)).toBe(false)
    // The couple itself stays, with its line
    expect(folded.partnerLines.some(p => p.coupleKey === 'c|e')).toBe(true)
  })
})

describe('lines that skip a row', () => {
  it('never pass through a couple, where their line and fold button are', () => {
    // dad+mum have one child in the next row and one two rows down (married
    // into the generation below), so that line has to pass the row between
    // (the two families share grandparents, so neither can move as a whole)
    const persons = people(
      ['gw', 1870, 'male'], ['gv', 1872, 'female'],
      ['dad', 1900, 'male'], ['mum', 1902, 'female'], ['w', 1900, 'male'], ['v', 1902, 'female'],
      ['h', 1925, 'female'], ['h2', 1923, 'male'], ['k', 1926, 'male'], ['n', 1928, 'female'],
      ['i', 1935, 'male'], ['p', 1950, 'female'],
    )
    const rels = [
      partner('gw', 'gv'), ...kids('gw', 'gv', 'w', 'dad'),
      partner('dad', 'mum'), ...kids('dad', 'mum', 'h', 'i'),
      partner('h', 'h2'),
      partner('w', 'v'), ...kids('w', 'v', 'k'),
      partner('k', 'n'), ...kids('k', 'n', 'p'),
      partner('i', 'p'),
    ]
    const { positions, families, partnerLines } = rowLayout(persons, rels)
    // The child two rows down gets a line of its own, through the row between
    const skipping = families.filter(f => f.trunk.length > 1)
    expect(skipping.map(f => f.drops.map(d => d.id))).toEqual([['i']])
    for (const f of skipping) {
      const verticals = []
      for (let j = 1; j < f.trunk.length; j++) {
        if (f.trunk[j - 1][0] === f.trunk[j][0]) verticals.push([f.trunk[j][0], f.trunk[j - 1][1], f.trunk[j][1]])
      }
      verticals.push([f.tx, f.trunk[f.trunk.length - 1][1], f.busY])
      for (const p of partnerLines) {
        if (f.coupleKey === p.coupleKey) continue
        const [[x1, y], [x2]] = p.points
        for (const [x, ya, yb] of verticals) {
          const crosses = x > Math.min(x1, x2) && x < Math.max(x1, x2) && y > Math.min(ya, yb) && y < Math.max(ya, yb)
          expect(crosses, `${f.parents} crosses ${p.coupleKey}`).toBe(false)
        }
      }
    }
    expect(positions.get('i').y).toBe(positions.get('p').y)
  })
})

describe('bar heights', () => {
  it('picks heights where lines don’t cross other families’ bars', () => {
    // Three bars in one gap: the middle one overlaps both others. With the
    // fewest heights the middle one sits above the others, so the right
    // family's line comes down through it and its drop goes through theirs.
    const bar = (minX, maxX, tx, ...drops) => ({ rowTop: 1000, minX, maxX, tx, drops: drops.map(x => ({ x })) })
    const left = bar(0, 860, 540, 0, 430, 860)
    const middle = bar(770, 1090, 770, 1090)
    const right = bar(1000, 1770, 1000, 1100, 1770)
    assignBusLanes([left, middle, right])
    const crossings = []
    for (const hi of [left, middle, right]) {
      for (const lo of [left, middle, right]) {
        if (hi.busY >= lo.busY) continue
        const inside = x => x > hi.minX && x < hi.maxX
        if (inside(lo.tx)) crossings.push('line through a bar')
        for (const d of hi.drops) if (d.x > lo.minX && d.x < lo.maxX) crossings.push('drop through a bar')
      }
    }
    expect(crossings).toEqual([])
    expect(new Set([left.busY, middle.busY, right.busY]).size).toBe(3)
  })
})

describe('focus on one family', () => {
  // His side: his grandparents gp1+gp2 → his parents dad+mum, his aunt aunt
  // (with husband uncle, son cousin); his sister sis. Her side: her parents
  // fil+mil, her brother bil. They married and have a son.
  const persons = people(
    ['gp1', 1900, 'male'], ['gp2', 1902, 'female'], ['dad', 1930, 'male'], ['mum', 1932, 'female'],
    ['aunt', 1934, 'female'], ['uncle', 1933, 'male'], ['cousin', 1960, 'male'],
    ['he', 1960, 'male'], ['sis', 1962, 'female'],
    ['fil', 1931, 'male'], ['mil', 1934, 'female'], ['she', 1961, 'female'], ['bil', 1965, 'male'],
    ['son', 1990, 'male'],
  )
  const rels = [
    partner('gp1', 'gp2'), ...kids('gp1', 'gp2', 'dad', 'aunt'),
    partner('dad', 'mum'), ...kids('dad', 'mum', 'he', 'sis'),
    partner('aunt', 'uncle'), ...kids('aunt', 'uncle', 'cousin'),
    partner('fil', 'mil'), ...kids('fil', 'mil', 'she', 'bil'),
    partner('he', 'she'), ...kids('he', 'she', 'son'),
  ]

  it('shows her blood family and their partners, not his side', () => {
    const { members, blood } = familyOf('she', rels)
    expect([...blood].sort()).toEqual(['bil', 'fil', 'mil', 'she', 'son'])
    // He is there as her partner (and their son's father), his family isn't
    expect([...members].sort()).toEqual(['bil', 'fil', 'he', 'mil', 'she', 'son'])
  })

  it('reaches cousins through the grandparents', () => {
    const { members, blood } = familyOf('he', rels)
    for (const id of ['gp1', 'gp2', 'dad', 'mum', 'aunt', 'cousin', 'sis', 'son']) expect(blood.has(id)).toBe(true)
    // Partners of the blood family, but not their own families
    expect(members.has('uncle') && members.has('she')).toBe(true)
    expect(blood.has('uncle') || members.has('fil') || members.has('bil')).toBe(false)
  })

  it('stops at the given number of generations back', () => {
    // A great-grandparent couple above gp1, with a second child whose line
    // (great-aunt, her grandson) is only reached three generations back
    const deep = [
      ...rels,
      partner('ggp1', 'ggp2'), ...kids('ggp1', 'ggp2', 'gp1', 'greataunt'),
      ...kids('greataunt', null, 'gacousin'), ...kids('gacousin', null, 'secondcousin'),
    ].filter(r => r.personA && r.personB)
    const two = familyOf('he', deep, 2)
    expect(two.maxUp).toBe(3)
    for (const id of ['gp1', 'gp2', 'dad', 'aunt', 'cousin', 'sis', 'son']) expect(two.blood.has(id)).toBe(true)
    for (const id of ['ggp1', 'ggp2', 'greataunt', 'secondcousin']) expect(two.members.has(id)).toBe(false)
    const one = familyOf('he', deep, 1)
    expect(one.blood.has('sis') && one.blood.has('son')).toBe(true)
    expect(one.members.has('gp1') || one.members.has('cousin')).toBe(false)
    const three = familyOf('he', deep, 3)
    for (const id of ['ggp1', 'greataunt', 'secondcousin']) expect(three.blood.has(id)).toBe(true)
    // No limit: the same as reaching back as far as the tree goes
    expect([...familyOf('he', deep).members].sort()).toEqual([...three.members].sort())
  })

  it('offers + buttons for the missing relatives of the blood family', () => {
    const layout = rowLayout(persons, rels)
    const { blood } = familyOf('she', rels)
    const buttons = addButtonsFor(layout, persons, rels, blood)
    const roles = id => buttons.filter(b => b.personId === id).map(b => b.role).sort()
    // Her parents have no parents recorded
    expect(roles('fil').filter(r => r !== 'coupleChild')).toEqual(['father', 'mother'])
    expect(roles('mil').filter(r => r !== 'coupleChild')).toEqual(['father', 'mother'])
    // Her unmarried brother: + partner, + child
    expect(roles('bil')).toEqual(['child', 'partner'])
    // She has both parents and a partner: nothing of her own...
    expect(roles('she').filter(r => r !== 'coupleChild')).toEqual([])
    // ...but each couple gets "+ child", for both partners
    const couple = buttons.find(b => b.role === 'coupleChild' && [b.personId, b.partnerId].sort().join() === 'fil,mil')
    expect(couple).toBeTruthy()
    // Nothing for people outside her blood family (he is only her partner)
    expect(roles('he').filter(r => r !== 'coupleChild')).toEqual([])
    // Buttons sit above / below the card they belong to
    const fil = layout.positions.get('fil')
    const father = buttons.find(b => b.personId === 'fil' && b.role === 'father')
    expect(father.y).toBeLessThan(fil.y)
    expect(father.x).toBeGreaterThan(fil.x)
    expect(father.x).toBeLessThan(fil.x + ROW_CARD_W)
  })
})

describe('cards moved by hand', () => {
  it('moves only the dragged card, and its lines follow it', () => {
    const { persons, rels } = sampleTree()
    const base = rowLayout(persons, rels)
    const moved = withOffsets(base, new Map([['k1', { rx: -300, ry: 90 }], ['d', { rx: 0, ry: 50 }]]))
    for (const [id, p] of moved.positions) {
      const b = base.positions.get(id)
      if (id === 'k1') expect(p).toEqual({ x: b.x - 300, y: b.y + 90 })
      else if (id === 'd') expect(p).toEqual({ x: b.x, y: b.y + 50 })
      else expect(p).toEqual(b)
    }
    // The drop still ends on the moved child's card
    const drop = moved.families.filter(f => f.coupleKey === 'a|d').flatMap(f => f.drops).find(d => d.id === 'k1')
    expect(drop).toMatchObject({ x: moved.positions.get('k1').x + ROW_CARD_W / 2, y: moved.positions.get('k1').y })
    // The couple's line steps down to the lower partner and still has its button
    const line = moved.partnerLines.find(p => p.coupleKey === 'a|d')
    expect(line.points).toHaveLength(4)
    expect(line.mid[1]).toBe(moved.positions.get('d').y + ROW_CARD_H / 2)
    // No offsets: the same layout as before
    expect(withOffsets(base, new Map())).toBe(base)
  })

  it('still links a child moved up beside their parents', () => {
    const base = rowLayout(people('dad', 'mum', 'kid'), [partner('dad', 'mum'), ...kids('dad', 'mum', 'kid')])
    const moved = withOffsets(base, new Map([['kid', { rx: 600, ry: -ROW_H }]]))
    const fam = moved.families[0]
    expect(fam.drops).toEqual([])
    expect(fam.loose.map(l => l.id)).toEqual(['kid'])
  })
})

describe('lineage', () => {
  it('is the person, their partners, ancestors and descendants — not siblings or in-laws', () => {
    const { rels } = sampleTree()
    const set = lineageOf('a', rels)
    for (const id of ['a', 'g1', 'g2', 'd', 'a2', 'k1', 'k2', 'k3', 'x']) expect(set.has(id)).toBe(true)
    for (const id of ['b', 'c', 'p1', 'e', 'k4']) expect(set.has(id)).toBe(false)
  })
})

describe('card initials', () => {
  it('uses the first and family name', () => {
    expect(initials({ firstName: 'alpha', thirdName: 'Sample' })).toBe('AS')
    expect(initials({ displayName: 'gamma' })).toBe('G')
    expect(initials({})).toBe('?')
  })
})
