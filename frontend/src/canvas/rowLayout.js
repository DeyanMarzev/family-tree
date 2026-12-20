// Row layout — one row per generation, fully automatic.
//
// Couples (and anyone with several partners) form one block that is never
// split. Each block gets a generation from its relationships (a child one row
// below its parents, partners in the same row), so a family whose ancestors
// go back further does not push its in-laws out of line. Within a row, blocks
// are ordered to keep lines from crossing, children are centred under their
// parents, and siblings run in birth order. The result also carries the
// geometry of every line, so drawing needs no layout knowledge.

import { dateYear } from '@/utils/dates'

export const ROW_CARD_W = 184
export const ROW_CARD_H = 84
const PARTNER_GAP = 40   // between two partner cards
const SIBLING_GAP = 24   // between blocks that share a parent
const FAMILY_GAP = 64    // between unrelated neighbours
const ROW_GAP = 116      // vertical space between rows, where the lines run
export const ROW_H = ROW_CARD_H + ROW_GAP
const START_X = 80
const START_Y = 80
const BUS_OFFSET = 24    // first bus line this far above the children's row
const LANE_GAP = 12      // further bus lines in the same gap
const MAX_LANES = 6
const ORDER_SWEEPS = 12
const X_PASSES = 30

const isBirth = r => (r.parentType || 'birth') === 'birth'
export const pairKey = (a, b) => [a, b].sort().join('|')

/**
 * @param {Map<string, Object>} persons  Only the people to show
 * @param {Array} relationships  All relationships (others are ignored)
 * @returns {{ positions: Map<string,{x,y}>, partnerLines: Array, families: Array, rows: number }}
 */
export function rowLayout(persons, relationships) {
  const result = {
    positions: new Map(), partnerLines: [], families: [], rows: 0,
    linesFor: () => ({ partnerLines: [], families: [] }),
  }
  if (!persons || persons.size === 0) return result

  const ids = Array.from(persons.keys())
  const rels = (Array.isArray(relationships) ? relationships : []).filter(r =>
    r.personA !== r.personB && persons.has(r.personA) && persons.has(r.personB))
  const parentLinks = rels.filter(r => r.type === 'parent-child')
  const year = id => dateYear(persons.get(id)?.dob) ?? null
  const yearKey = id => year(id) ?? 9999

  // A child is placed by its birth parents; adoptive, step and foster links
  // only place a child who has no birth parent shown.
  const hasBirthParent = new Set(parentLinks.filter(isBirth).map(r => r.personB))
  const placeLinks = parentLinks.filter(r => isBirth(r) || !hasBirthParent.has(r.personB))

  // ---- Partners and blocks ----
  const partnersOf = new Map(ids.map(id => [id, []]))
  const partnerRel = new Map()
  for (const r of rels) {
    if (r.type !== 'partner') continue
    const key = pairKey(r.personA, r.personB)
    if (partnerRel.has(key)) continue
    partnerRel.set(key, r)
    partnersOf.get(r.personA).push(r.personB)
    partnersOf.get(r.personB).push(r.personA)
  }

  const units = []            // { members: [ids] }
  const unitOf = new Map()
  for (const id of ids) {
    if (unitOf.has(id)) continue
    const comp = []
    const stack = [id]
    unitOf.set(id, units.length)
    while (stack.length) {
      const cur = stack.pop()
      comp.push(cur)
      for (const p of partnersOf.get(cur)) {
        if (!unitOf.has(p)) { unitOf.set(p, units.length); stack.push(p) }
      }
    }
    units.push({ members: orderPartners(comp, partnersOf) })
  }
  const n = units.length

  // ---- Block-to-block parent links ----
  const edges = []            // { pu, cu, p, c }
  const parentsU = units.map(() => new Set())
  const childrenU = units.map(() => new Set())
  for (const r of placeLinks) {
    const pu = unitOf.get(r.personA)
    const cu = unitOf.get(r.personB)
    if (pu === cu) continue
    edges.push({ pu, cu, p: r.personA, c: r.personB })
    parentsU[cu].add(pu)
    childrenU[pu].add(cu)
  }

  const gen = assignGenerations(n, parentsU, childrenU)
  const rowCount = Math.max(...gen) + 1
  result.rows = rowCount

  // ---- Order blocks within each row ----
  const unitYear = u => Math.min(...units[u].members.map(yearKey))
  const rows = initialOrder(n, gen, rowCount, parentsU, childrenU, unitYear, edges, yearKey)
  const width = u => units[u].members.length * ROW_CARD_W + (units[u].members.length - 1) * PARTNER_GAP
  const share = (a, b) => [...parentsU[a]].some(p => parentsU[b].has(p))
  const gapBetween = (a, b) => share(a, b) ? SIBLING_GAP : FAMILY_GAP

  reduceCrossings(rows, parentsU, childrenU, width, gapBetween, unitYear, edges)

  // Rough positions, used to choose which partner goes on which side
  let x = packRows(rows, width, gapBetween)
  for (const row of rows) {
    for (const u of row) orientPartners(u, units, edges, x, width, parentsU, childrenU, persons)
  }

  // ---- Horizontal positions: children under parents, parents over children ----
  const memberOffset = (u, id) => {
    const j = units[u].members.indexOf(id)
    return j * (ROW_CARD_W + PARTNER_GAP) + ROW_CARD_W / 2
  }
  // Where a parent link starts: between the two parents when they are partners
  // side by side, otherwise under the parent's own card.
  const parentsOfChild = new Map()
  for (const r of placeLinks) {
    if (!parentsOfChild.has(r.personB)) parentsOfChild.set(r.personB, [])
    parentsOfChild.get(r.personB).push(r.personA)
  }
  const parentAnchor = (pu, p, c) => {
    const members = units[pu].members
    const j = members.indexOf(p)
    for (const other of parentsOfChild.get(c) || []) {
      const k = members.indexOf(other)
      if (k >= 0 && Math.abs(k - j) === 1) {
        return Math.max(j, k) * (ROW_CARD_W + PARTNER_GAP) - PARTNER_GAP / 2
      }
    }
    return memberOffset(pu, p)
  }
  const edgeIn = units.map(() => [])
  const edgeOut = units.map(() => [])
  for (const e of edges) {
    const link = { ...e, pa: parentAnchor(e.pu, e.p, e.c), ca: memberOffset(e.cu, e.c) }
    edgeIn[e.cu].push(link)
    edgeOut[e.pu].push(link)
  }

  // Each row in turn is placed where its links to the rows above and below
  // are shortest overall (least squares), keeping its order and gaps. A block
  // with no links barely resists, so it moves aside for one that has some.
  const placeRow = row => {
    const wants = row.map(u => [
      ...edgeIn[u].map(e => x[e.pu] + e.pa - e.ca),
      ...edgeOut[u].map(e => x[e.cu] + e.ca - e.pa),
    ])
    const desired = row.map((u, i) => wants[i].length ? wants[i].reduce((s, v) => s + v, 0) / wants[i].length : x[u])
    const weight = wants.map(w => w.length || 0.01)
    const placed = fitInOrder(row, desired, weight, width, gapBetween)
    row.forEach((u, i) => { x[u] = placed[i] })
  }
  for (let pass = 0; pass < X_PASSES; pass++) {
    for (let r = 0; r < rowCount; r++) placeRow(rows[r])
    for (let r = rowCount - 1; r >= 0; r--) placeRow(rows[r])
  }

  // ---- Card positions ----
  let minX = Infinity
  for (let u = 0; u < n; u++) minX = Math.min(minX, x[u])
  const shift = START_X - minX
  const rowY = r => START_Y + r * ROW_H
  for (let u = 0; u < n; u++) {
    units[u].members.forEach((id, j) => {
      result.positions.set(id, { x: Math.round(x[u] + shift + j * (ROW_CARD_W + PARTNER_GAP)), y: rowY(gen[u]) })
    })
  }

  // ---- Lines ----
  // Worked out from wherever the cards are, so they also follow cards that
  // were dragged away from their place (withOffsets).
  const linesFor = positions => {
    const partnerLines = buildPartnerLines(partnerRel, positions, units, unitOf)
    const families = buildFamilies(parentLinks, positions, partnerLines)
    assignBusLanes(families)
    return { partnerLines, families }
  }
  Object.assign(result, linesFor(result.positions))
  result.linesFor = linesFor
  return result
}

/**
 * The layout with some cards moved by hand: offsets is Map<personId, {rx, ry}>,
 * how far each was dragged from its automatic place. The lines are redrawn to
 * reach the moved cards.
 */
export function withOffsets(layout, offsets) {
  if (!offsets || offsets.size === 0) return layout
  const positions = new Map()
  for (const [id, p] of layout.positions) {
    const o = offsets.get(id)
    positions.set(id, o ? { x: p.x + o.rx, y: p.y + o.ry } : p)
  }
  return { ...layout, positions, ...layout.linesFor(positions) }
}

// A line between each couple: straight when side by side, stepped when one
// card has been moved higher or lower, and from one card's bottom to the
// other's top when they are above each other. `mid` is where the collapse
// button sits and the children's line starts.
function buildPartnerLines(partnerRel, pos, units, unitOf) {
  const W = ROW_CARD_W, H = ROW_CARD_H
  const out = []
  for (const [key, rel] of partnerRel) {
    const pa = pos.get(rel.personA), pb = pos.get(rel.personB)
    if (!pa || !pb) continue
    const [a, b] = pa.x <= pb.x ? [rel.personA, rel.personB] : [rel.personB, rel.personA]
    const l = pos.get(a), r = pos.get(b)
    const members = units[unitOf.get(a)].members
    const adjacent = unitOf.get(a) === unitOf.get(b) && Math.abs(members.indexOf(a) - members.indexOf(b)) === 1
    const ly = l.y + H / 2, ry = r.y + H / 2
    const x1 = l.x + W, x2 = r.x
    let points, mid = null, loop = false
    if (!adjacent && l.y === r.y) {
      // Someone stands between them: a loop under the cards
      const below = l.y + H + 10
      points = [[x1 - 20, l.y + H], [x1 - 20, below], [x2 + 20, below], [x2 + 20, r.y + H]]
      loop = true
    } else if (x2 > x1 + 4) {
      const mx = (x1 + x2) / 2
      points = ly === ry ? [[x1, ly], [x2, ry]] : [[x1, ly], [mx, ly], [mx, ry], [x2, ry]]
      mid = [mx, Math.max(ly, ry)]
    } else {
      const [u, d] = l.y <= r.y ? [l, r] : [r, l]
      const ux = u.x + W / 2, dx = d.x + W / 2
      const my = (u.y + H + d.y) / 2
      points = [[ux, u.y + H], [ux, my], [dx, my], [dx, d.y]]
      mid = [(ux + dx) / 2, my]
    }
    out.push({ a, b, coupleKey: key, past: rel.status === 'past', points, mid, loop })
  }
  return out
}

// Partners in a block, in order: a chain follows the partner links; anyone
// with three or more partners stands in the middle of them.
function orderPartners(comp, partnersOf) {
  if (comp.length <= 2) return comp
  const inComp = new Set(comp)
  const deg = id => partnersOf.get(id).filter(p => inComp.has(p)).length
  if (comp.every(id => deg(id) <= 2)) {
    const start = comp.find(id => deg(id) === 1) ?? comp[0]
    const order = [start]
    const seen = new Set(order)
    let cur = start
    for (;;) {
      const next = partnersOf.get(cur).find(p => inComp.has(p) && !seen.has(p))
      if (!next) break
      order.push(next); seen.add(next); cur = next
    }
    for (const id of comp) if (!seen.has(id)) order.push(id)
    return order
  }
  const hub = comp.reduce((best, id) => deg(id) > deg(best) ? id : best, comp[0])
  const others = comp.filter(id => id !== hub)
  const half = Math.ceil(others.length / 2)
  return [...others.slice(0, half), hub, ...others.slice(half)]
}

// Generation of each block. Counted relative to relatives (parent one row up,
// child one row down), so it does not matter which side of a marriage has more
// recorded ancestors. Then children are kept below their parents, and blocks
// are nudged to shorten the links that skip a row.
function assignGenerations(n, parentsU, childrenU) {
  const gen = new Array(n).fill(null)
  for (let s = 0; s < n; s++) {
    if (gen[s] !== null) continue
    const comp = [s]
    gen[s] = 0
    const queue = [s]
    while (queue.length) {
      const u = queue.shift()
      for (const p of parentsU[u]) if (gen[p] === null) { gen[p] = gen[u] - 1; queue.push(p); comp.push(p) }
      for (const c of childrenU[u]) if (gen[c] === null) { gen[c] = gen[u] + 1; queue.push(c); comp.push(c) }
    }
    const min = Math.min(...comp.map(u => gen[u]))
    for (const u of comp) gen[u] -= min
  }

  // Children below parents (repeat until settled; bounded in case of loops in the data)
  for (let pass = 0; pass < n + 1; pass++) {
    let changed = false
    for (let u = 0; u < n; u++) {
      for (const p of parentsU[u]) {
        if (gen[u] < gen[p] + 1) { gen[u] = gen[p] + 1; changed = true }
      }
    }
    if (!changed) break
  }

  // Shorten links: move each block towards its relatives within what its
  // parents and children allow.
  for (let pass = 0; pass < 8; pass++) {
    let changed = false
    for (let u = 0; u < n; u++) {
      const ps = [...parentsU[u]].map(p => gen[p])
      const cs = [...childrenU[u]].map(c => gen[c])
      if (!ps.length && !cs.length) continue
      const lo = ps.length ? Math.max(...ps) + 1 : -Infinity
      const hi = cs.length ? Math.min(...cs) - 1 : Infinity
      if (lo > hi) continue
      const targets = [...ps.map(g => g + 1), ...cs.map(g => g - 1)].sort((a, b) => a - b)
      const median = targets[Math.floor((targets.length - 1) / 2)]
      const g = Math.min(hi, Math.max(lo, median))
      if (g !== gen[u]) { gen[u] = g; changed = true }
    }
    if (!changed) break
  }

  // Move whole branches to close a skipped row: a block with everyone above it
  // one row down (or with everyone below it one row up), together with any
  // relatives hanging only from that group, when no line out of the group gets
  // too short. Each move shortens at least one line, so this always ends.
  const shiftBranch = (u, down) => {
    const [along, back] = down ? [parentsU, childrenU] : [childrenU, parentsU]
    const group = new Set([u])
    const stack = [u]
    while (stack.length) {
      for (const p of along[stack.pop()]) if (!group.has(p)) { group.add(p); stack.push(p) }
    }
    for (let grew = true; grew;) {
      grew = false
      for (const g of [...group]) {
        for (const c of back[g]) {
          if (group.has(c) || back[c].size) continue
          if ([...along[c]].every(p => group.has(p))) { group.add(c); grew = true }
        }
      }
    }
    let out = 0
    for (const g of group) {
      for (const c of back[g]) {
        if (group.has(c)) continue
        if (Math.abs(gen[c] - gen[g]) < 2) return false
        out++
      }
    }
    if (!out) return false
    for (const g of group) gen[g] += down ? 1 : -1
    return true
  }
  for (let pass = 0; pass < 4 * n; pass++) {
    let moved = false
    for (let u = 0; u < n && !moved; u++) {
      moved = (childrenU[u].size > 0 && shiftBranch(u, true)) ||
        (parentsU[u].size > 0 && shiftBranch(u, false))
    }
    if (!moved) break
  }

  const min = Math.min(...gen)
  return gen.map(g => g - min)
}

// First order: walk the families from the oldest couple down, children in
// birth order, so relatives start out next to each other.
function initialOrder(n, gen, rowCount, parentsU, childrenU, unitYear, edges, yearKey) {
  const childYear = new Map()
  for (const e of edges) {
    const y = yearKey(e.c)
    if (!childYear.has(e.cu) || y < childYear.get(e.cu)) childYear.set(e.cu, y)
  }
  const rows = Array.from({ length: rowCount }, () => [])
  const seen = new Set()
  const visit = start => {
    const stack = [start]
    while (stack.length) {
      const u = stack.pop()
      if (seen.has(u)) continue
      seen.add(u)
      rows[gen[u]].push(u)
      const kids = [...childrenU[u]].sort((a, b) => (childYear.get(a) ?? 9999) - (childYear.get(b) ?? 9999))
      const next = [...kids.flatMap(c => [c, ...parentsU[c]]), ...parentsU[u]]
      for (let i = next.length - 1; i >= 0; i--) if (!seen.has(next[i])) stack.push(next[i])
    }
  }
  const roots = Array.from({ length: n }, (_, u) => u)
    .sort((a, b) => gen[a] - gen[b] || unitYear(a) - unitYear(b))
  for (const u of roots) visit(u)
  return rows
}

// Barycentre sweeps: each block moves towards the middle of its parents (going
// down) or children (going up). Keeps the order with the fewest crossings.
function reduceCrossings(rows, parentsU, childrenU, width, gapBetween, unitYear, edges) {
  const score = () => countCrossings(rows, edges)
  let best = rows.map(r => r.slice())
  let bestScore = score()
  const sortRow = (row, neighbours, x) => {
    const key = new Map(row.map(u => {
      const ns = [...neighbours(u)].filter(v => x[v] !== undefined)
      return [u, ns.length ? ns.reduce((s, v) => s + x[v], 0) / ns.length : x[u]]
    }))
    row.sort((a, b) => key.get(a) - key.get(b) || unitYear(a) - unitYear(b))
  }
  // Each round ends going down, so siblings finish grouped under their parents
  for (let sweep = 0; sweep < ORDER_SWEEPS; sweep++) {
    let x = centres(rows, width, gapBetween)
    for (let r = rows.length - 2; r >= 0; r--) {
      sortRow(rows[r], u => childrenU[u].size ? childrenU[u] : parentsU[u], x)
      x = centres(rows, width, gapBetween)
    }
    for (let r = 1; r < rows.length; r++) {
      sortRow(rows[r], u => parentsU[u].size ? parentsU[u] : childrenU[u], x)
      x = centres(rows, width, gapBetween)
    }
    const s = score()
    if (s < bestScore) { bestScore = s; best = rows.map(r => r.slice()) }
  }
  rows.forEach((row, i) => { row.splice(0, row.length, ...best[i]) })
}

function countCrossings(rows, edges) {
  const index = new Map()
  const rowOf = new Map()
  rows.forEach((row, r) => row.forEach((u, i) => { index.set(u, i); rowOf.set(u, r) }))
  const byRow = new Map()
  for (const e of edges) {
    const r = rowOf.get(e.pu)
    if (rowOf.get(e.cu) !== r + 1) continue
    if (!byRow.has(r)) byRow.set(r, [])
    byRow.get(r).push([index.get(e.pu), index.get(e.cu)])
  }
  let crossings = 0
  for (const list of byRow.values()) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const [a1, b1] = list[i], [a2, b2] = list[j]
        if ((a1 - a2) * (b1 - b2) < 0) crossings++
      }
    }
  }
  return crossings
}

// Block centres when each row is packed tight and centred on 0
function centres(rows, width, gapBetween) {
  const x = packRows(rows, width, gapBetween)
  const c = []
  for (const row of rows) for (const u of row) c[u] = x[u] + width(u) / 2
  return c
}

function packRows(rows, width, gapBetween) {
  const x = []
  for (const row of rows) {
    let cursor = 0
    row.forEach((u, i) => {
      if (i > 0) cursor += gapBetween(row[i - 1], u)
      x[u] = cursor
      cursor += width(u)
    })
    for (const u of row) x[u] -= cursor / 2
  }
  return x
}

// Put the partner who has family in the tree on the side of that family.
function orientPartners(u, units, edges, x, width, parentsU, childrenU, persons) {
  const members = units[u].members
  if (members.length < 2) return
  const parentCentre = id => {
    const ps = edges.filter(e => e.c === id).map(e => x[e.pu] + width(e.pu) / 2)
    return ps.length ? ps.reduce((s, v) => s + v, 0) / ps.length : null
  }
  const first = parentCentre(members[0])
  const last = parentCentre(members[members.length - 1])
  const centre = x[u] + width(u) / 2
  let flip = false
  if (first !== null && last !== null) flip = first > last
  else if (first !== null) flip = first > centre
  else if (last !== null) flip = last < centre
  else if (members.length === 2) {
    flip = persons.get(members[0])?.gender === 'female' && persons.get(members[1])?.gender === 'male'
  }
  if (flip) members.reverse()
}

// Closest positions to the wanted ones that keep the row's order and gaps
// (weighted least squares, by pool-adjacent-violators).
function fitInOrder(row, desired, weight, width, gapBetween) {
  const offset = []
  let o = 0
  row.forEach((u, i) => {
    if (i > 0) o += width(row[i - 1]) + gapBetween(row[i - 1], u)
    offset.push(o)
  })
  const blocks = []  // { sum, count, start, end }: count is the total weight
  row.forEach((_, i) => {
    blocks.push({ sum: (desired[i] - offset[i]) * weight[i], count: weight[i], start: i, end: i })
    while (blocks.length > 1) {
      const b = blocks[blocks.length - 1], a = blocks[blocks.length - 2]
      if (a.sum / a.count <= b.sum / b.count) break
      blocks.splice(-2, 2, { sum: a.sum + b.sum, count: a.count + b.count, start: a.start, end: b.end })
    }
  })
  const placed = new Array(row.length)
  for (const b of blocks) {
    for (let i = b.start; i <= b.end; i++) placed[i] = b.sum / b.count + offset[i]
  }
  return placed
}

// Parent → children groups. A child hangs from the line between its two
// parents when they are partners side by side, otherwise from each parent's
// card. Adoptive, step and foster links are drawn apart, dashed, when the child
// also has a birth parent shown.
function buildFamilies(parentLinks, pos, partnerLines) {
  const byChild = new Map()
  for (const r of parentLinks) {
    if (!pos.has(r.personA) || !pos.has(r.personB)) continue
    if (!byChild.has(r.personB)) byChild.set(r.personB, [])
    byChild.get(r.personB).push(r)
  }
  const coupleLine = new Map(partnerLines.filter(p => !p.loop).map(p => [p.coupleKey, p]))
  const families = new Map()
  const add = (sourceKey, parents, child, dashed) => {
    const key = `${sourceKey}#${dashed ? 'd' : 's'}`
    if (!families.has(key)) families.set(key, { parents, children: [], dashed, coupleKey: parents.length === 2 ? pairKey(...parents) : null })
    families.get(key).children.push(child)
  }
  for (const [child, links] of byChild) {
    const birth = links.filter(isBirth)
    const main = birth.length ? birth : links
    const extra = birth.length ? links.filter(r => !isBirth(r)) : []
    const mainDashed = !birth.length
    const mp = main.map(r => r.personA)
    if (mp.length === 2 && coupleLine.has(pairKey(mp[0], mp[1]))) {
      add(pairKey(mp[0], mp[1]), mp.slice().sort(), child, mainDashed)
    } else {
      for (const p of mp) add(p, [p], child, mainDashed)
    }
    for (const r of extra) add(r.personA, [r.personA], child, true)
  }

  // Cards of each row, left to right, so lines that skip a row can find a gap
  const rowCards = new Map()
  for (const p of pos.values()) {
    if (!rowCards.has(p.y)) rowCards.set(p.y, [])
    rowCards.get(p.y).push(p.x)
  }
  for (const xs of rowCards.values()) xs.sort((a, b) => a - b)
  // ...but not between partners: their line and fold button are there, and a
  // line passing through would look joined to them
  const partnerSpans = new Map()
  for (const p of partnerLines) {
    const a = pos.get(p.a), b = pos.get(p.b)
    if (a.y !== b.y) continue
    if (!partnerSpans.has(a.y)) partnerSpans.set(a.y, [])
    partnerSpans.get(a.y).push([Math.min(a.x, b.x), Math.max(a.x, b.x) + ROW_CARD_W])
  }
  const channel = (rowTop, want) => {
    const xs = rowCards.get(rowTop) || []
    if (!xs.length) return want
    const spans = partnerSpans.get(rowTop) || []
    const options = [xs[0] - FAMILY_GAP / 2, xs[xs.length - 1] + ROW_CARD_W + FAMILY_GAP / 2]
    for (let i = 1; i < xs.length; i++) {
      const mid = (xs[i - 1] + ROW_CARD_W + xs[i]) / 2
      if (xs[i] - (xs[i - 1] + ROW_CARD_W) > 4 && !spans.some(([l, r]) => mid > l && mid < r)) options.push(mid)
    }
    return options.reduce((best, o) => Math.abs(o - want) < Math.abs(best - want) ? o : best)
  }

  const out = []
  for (const f of families.values()) {
    let sx, sy
    if (f.parents.length === 2) {
      [sx, sy] = coupleLine.get(f.coupleKey).mid
    } else {
      const p = pos.get(f.parents[0])
      sx = p.x + ROW_CARD_W / 2
      sy = p.y + ROW_CARD_H
    }
    const all = f.children
      .map(id => ({ id, x: pos.get(id).x + ROW_CARD_W / 2, y: pos.get(id).y }))
      .sort((a, b) => a.x - b.x)
    const drops = all.filter(d => d.y > sy)
    // A child moved up level with or above their parents: a plain elbow line
    const loose = all.filter(d => d.y <= sy).map(d => {
      const bottom = d.y + ROW_CARD_H
      const ty = bottom < sy ? bottom : d.y
      return { id: d.id, points: [[sx, sy], [d.x, sy], [d.x, ty]] }
    })
    if (!drops.length) {
      if (loose.length) {
        out.push({ parents: f.parents, coupleKey: f.coupleKey, dashed: f.dashed, sx, sy, trunk: [[sx, sy]], tx: sx, drops, loose, minX: sx, maxX: sx })
      }
      continue
    }
    // Children in different rows (one married into another generation) each
    // get their own line, so none drops straight through a row of cards.
    const byRow = new Map()
    for (const d of drops) {
      if (!byRow.has(d.y)) byRow.set(d.y, [])
      byRow.get(d.y).push(d)
    }
    let first = true
    for (const [topRow, rowDrops] of [...byRow].sort((a, b) => a[0] - b[0])) {
      // Trunk: straight down, or, when the children are more than one row
      // below, through the gaps between the cards of the rows in between.
      const trunk = [[sx, sy]]
      const parentRowTop = f.parents.length === 2 ? sy - ROW_CARD_H / 2 : sy - ROW_CARD_H
      const want = rowDrops.reduce((s, d) => s + d.x, 0) / rowDrops.length
      let tx = sx
      for (let rowTop = parentRowTop + ROW_H; rowTop < topRow; rowTop += ROW_H) {
        const jogY = rowTop - ROW_GAP + 12
        const next = channel(rowTop, want)
        trunk.push([tx, jogY], [next, jogY])
        tx = next
      }
      out.push({
        parents: f.parents, coupleKey: f.coupleKey, dashed: f.dashed,
        sx, sy, trunk, tx, drops: rowDrops, loose: first ? loose : [], rowTop: topRow,
        minX: Math.min(tx, ...rowDrops.map(d => d.x)),
        maxX: Math.max(tx, ...rowDrops.map(d => d.x)),
        busY: topRow - BUS_OFFSET,
      })
      first = false
    }
  }
  return out
}

// Families whose horizontal lines would overlap in the same gap get
// different heights, so no two run along each other. Among the ways to do
// that, the one where the fewest lines cross is used: a line going down
// through another family's bar, or a bar across another's line, looks like
// a link that isn't there.
export function assignBusLanes(families) {
  const byGap = new Map()
  for (const f of families) {
    if (!f.drops.length) continue
    if (!byGap.has(f.rowTop)) byGap.set(f.rowTop, [])
    byGap.get(f.rowTop).push(f)
  }
  const overlap = (a, b) => a.minX < b.maxX + 8 && b.minX < a.maxX + 8
  for (const list of byGap.values()) {
    list.sort((a, b) => a.minX - b.minX || a.maxX - b.maxX)
    // First, fewest heights, left to right
    const laneEnd = []
    for (const f of list) {
      let lane = laneEnd.findIndex(end => end < f.minX - 8)
      if (lane < 0) lane = Math.min(laneEnd.length, MAX_LANES - 1)
      laneEnd[lane] = Math.max(laneEnd[lane] ?? -Infinity, f.maxX)
      f.lane = lane
    }
    // Then, for each group of bars that overlap, the heights with fewest crossings
    for (const group of overlapGroups(list, overlap)) {
      if (group.length < 2 || group.length > 7) continue
      const lanes = Math.min(MAX_LANES, Math.max(...group.map(f => f.lane)) + 2)
      const best = { cost: laneCost(group, group.map(f => f.lane), overlap), pick: group.map(f => f.lane) }
      const pick = []
      const search = i => {
        if (i === group.length) {
          const cost = laneCost(group, pick, overlap)
          if (cost < best.cost) Object.assign(best, { cost, pick: [...pick] })
          return
        }
        for (let lane = 0; lane < lanes; lane++) {
          if (group.slice(0, i).some((g, j) => pick[j] === lane && overlap(g, group[i]))) continue
          pick[i] = lane
          search(i + 1)
        }
      }
      search(0)
      group.forEach((f, i) => { f.lane = best.pick[i] })
    }
    for (const f of list) f.busY = f.rowTop - BUS_OFFSET - f.lane * LANE_GAP
  }
}

// Bars in one gap that overlap, directly or through others
function overlapGroups(list, overlap) {
  const groups = []
  let current = []
  let end = -Infinity
  for (const f of list) {   // sorted by minX
    if (current.length && f.minX >= end + 8) { groups.push(current); current = [] }
    if (!current.length) end = -Infinity
    current.push(f)
    end = Math.max(end, f.maxX)
  }
  if (current.length) groups.push(current)
  return groups.filter(g => g.some((a, i) => g.slice(i + 1).some(b => overlap(a, b))))
}

// Crossings (weighted heavily), then how high the bars are
function laneCost(group, lanes, overlap) {
  const inside = (x, f) => x > f.minX + 0.5 && x < f.maxX - 0.5
  let crossings = 0
  for (let i = 0; i < group.length; i++) {
    for (let j = 0; j < group.length; j++) {
      if (lanes[i] <= lanes[j] || !overlap(group[i], group[j])) continue
      const hi = group[i], lo = group[j]
      // The lower bar's line comes down through the higher bar...
      if (inside(lo.tx, hi)) crossings++
      // ...and the higher bar's drops go down through the lower bar
      for (const d of hi.drops) if (inside(d.x, lo)) crossings++
    }
  }
  return crossings * 100 + lanes.reduce((s, l) => s + l, 0)
}

/**
 * The same layout with some people left out (a folded branch). Nothing moves:
 * their cards and lines are simply not drawn, and a bar that led to them
 * gets shorter.
 */
export function withoutHidden(layout, hidden) {
  if (!hidden || hidden.size === 0) return layout
  const positions = new Map([...layout.positions].filter(([id]) => !hidden.has(id)))
  const partnerLines = layout.partnerLines.filter(p => !hidden.has(p.a) && !hidden.has(p.b))
  const families = []
  for (const f of layout.families) {
    if (f.parents.every(p => hidden.has(p))) continue
    const drops = f.drops.filter(d => !hidden.has(d.id))
    const loose = f.loose.filter(d => !hidden.has(d.id))
    if (!drops.length && !loose.length) continue
    families.push({
      ...f, drops, loose,
      minX: Math.min(f.tx, ...drops.map(d => d.x)),
      maxX: Math.max(f.tx, ...drops.map(d => d.x)),
    })
  }
  return { ...layout, positions, partnerLines, families }
}

/**
 * The selected person, their partners, all their ancestors and all their
 * descendants. Used to fade everyone else.
 */
export function lineageOf(personId, relationships) {
  const set = new Set([personId])
  if (!personId) return set
  const rels = Array.isArray(relationships) ? relationships : []
  const up = new Map(), down = new Map()
  for (const r of rels) {
    if (r.type === 'partner') {
      if (r.personA === personId) set.add(r.personB)
      if (r.personB === personId) set.add(r.personA)
    } else if (r.type === 'parent-child') {
      if (!up.has(r.personB)) up.set(r.personB, [])
      up.get(r.personB).push(r.personA)
      if (!down.has(r.personA)) down.set(r.personA, [])
      down.get(r.personA).push(r.personB)
    }
  }
  for (const map of [up, down]) {
    const stack = [personId]
    const seen = new Set(stack)
    while (stack.length) {
      for (const next of map.get(stack.pop()) || []) {
        if (seen.has(next)) continue
        seen.add(next); set.add(next); stack.push(next)
      }
    }
  }
  return set
}

/**
 * The people shown when focusing on someone: their blood family (their
 * ancestors up to `up` generations back, and everyone descended from those
 * ancestors) plus the partners of all of them and the other parents of their
 * children. With up = 2 that is grandparents, parents, aunts and uncles,
 * brothers and sisters, first cousins, and everyone's children and
 * grandchildren. Returns { members, blood, maxUp }: everyone shown, the
 * blood family alone, and how many generations back the tree goes for this
 * person (so the view knows when going further back adds nobody).
 */
export function familyOf(personId, relationships, up = Infinity) {
  const rels = Array.isArray(relationships) ? relationships : []
  const parentsOf = new Map(), childrenOf = new Map(), partnersOf = new Map()
  const push = (map, k, v) => { if (!map.has(k)) map.set(k, []); map.get(k).push(v) }
  for (const r of rels) {
    if (r.type === 'partner') {
      push(partnersOf, r.personA, r.personB)
      push(partnersOf, r.personB, r.personA)
    } else if (r.type === 'parent-child') {
      push(parentsOf, r.personB, r.personA)
      push(childrenOf, r.personA, r.personB)
    }
  }
  if (!personId) return { members: new Set(), blood: new Set(), maxUp: 0 }
  const { maxUp } = ancestorsWithin(personId, parentsOf, Infinity)
  const { seen: shownAncestors } = ancestorsWithin(personId, parentsOf, up)
  const blood = new Set(shownAncestors)
  const stack = [...shownAncestors]
  while (stack.length) {
    for (const c of childrenOf.get(stack.pop()) || []) {
      if (!blood.has(c)) { blood.add(c); stack.push(c) }
    }
  }
  const members = new Set(blood)
  for (const id of blood) {
    for (const p of partnersOf.get(id) || []) members.add(p)
    for (const c of childrenOf.get(id) || []) {
      for (const p of parentsOf.get(c) || []) members.add(p)
    }
  }
  return { members, blood, maxUp }
}

// The person and their ancestors up to `up` generations back (seen), and how
// many generations back that actually reached (maxUp)
function ancestorsWithin(personId, parentsOf, up) {
  const seen = new Set([personId])
  let generation = [personId], maxUp = 0
  while (maxUp < up) {
    const next = []
    for (const id of generation) {
      for (const p of parentsOf.get(id) || []) {
        if (!seen.has(p)) { seen.add(p); next.push(p) }
      }
    }
    if (!next.length) break
    maxUp++
    generation = next
  }
  return { seen, maxUp }
}

export const ADD_W = 76
export const ADD_H = 22

/**
 * The "+" buttons shown while focusing (familyOf), for adding relatives
 * quickly: "+ father" / "+ mother" above anyone in the blood family who is
 * missing that parent, "+ child" under each couple, and "+ partner" /
 * "+ child" under anyone in the blood family without a partner. Each is
 * { role, personId, partnerId?, x, y } with (x, y) the button's centre;
 * role is father, mother, partner, child or coupleChild.
 */
export function addButtonsFor(layout, persons, relationships, blood) {
  const pos = layout.positions
  const parentsOf = new Map(), partnered = new Set()
  for (const r of relationships || []) {
    if (r.type === 'parent-child') {
      if (!parentsOf.has(r.personB)) parentsOf.set(r.personB, [])
      parentsOf.get(r.personB).push(r.personA)
    } else if (r.type === 'partner') {
      partnered.add(r.personA)
      partnered.add(r.personB)
    }
  }
  const out = []
  const below = p => p.y + ROW_CARD_H + 6 + ADD_H / 2
  for (const id of blood) {
    const p = pos.get(id)
    if (!p) continue
    const parents = parentsOf.get(id) || []
    if (parents.length < 2) {
      const genders = parents.map(pid => persons.get(pid)?.gender)
      const above = p.y - 6 - ADD_H / 2
      if (!genders.includes('male')) out.push({ role: 'father', personId: id, x: p.x + ROW_CARD_W * 0.27, y: above })
      if (!genders.includes('female')) out.push({ role: 'mother', personId: id, x: p.x + ROW_CARD_W * 0.73, y: above })
    }
    if (!partnered.has(id)) {
      out.push({ role: 'partner', personId: id, x: p.x + ROW_CARD_W * 0.27, y: below(p) })
      out.push({ role: 'child', personId: id, x: p.x + ROW_CARD_W * 0.73, y: below(p) })
    }
  }
  for (const line of layout.partnerLines) {
    if (!line.mid || !(blood.has(line.a) || blood.has(line.b))) continue
    const a = pos.get(line.a), b = pos.get(line.b)
    if (!a || !b) continue
    out.push({ role: 'coupleChild', personId: line.a, partnerId: line.b, x: line.mid[0], y: Math.max(below(a), below(b)) })
  }
  return out
}
