// Auto-arrange — couple-aware generational layout

import { CARD_W, CARD_H } from './cardRenderer.js'

const COUPLE_GAP = 60    // horizontal gap between two partner cards
const H_UNIT_GAP = 50    // horizontal gap between family units
const V_SPACING = 280    // vertical distance between generations
const START_X = 80
const START_Y = 80

/**
 * Auto-arrange persons into a couple-aware generational layout.
 * Returns Map<personId, {x, y}>
 */
export function autoArrange(persons, relationships) {
  const positions = new Map()
  if (!persons || persons.size === 0) return positions

  const all = Array.isArray(relationships) ? relationships : []
  // Place children under their birth parents: adoptive, step and foster links
  // only count for a child who has no birth parent in the tree
  const hasBirthParent = new Set(
    all.filter(r => r.type === 'parent-child' && (r.parentType || 'birth') === 'birth').map(r => r.personB)
  )
  const rels = all.filter(r =>
    r.type !== 'parent-child' || (r.parentType || 'birth') === 'birth' || !hasBirthParent.has(r.personB)
  )
  const partnerRels = rels.filter(r => r.type === 'partner')

  // Build adjacency
  const childrenOf = new Map()  // parentId → [childId]
  const parentsOf = new Map()   // childId  → Set<parentId>
  for (const rel of rels.filter(r => r.type === 'parent-child')) {
    if (!childrenOf.has(rel.personA)) childrenOf.set(rel.personA, [])
    childrenOf.get(rel.personA).push(rel.personB)
    if (!parentsOf.has(rel.personB)) parentsOf.set(rel.personB, new Set())
    parentsOf.get(rel.personB).add(rel.personA)
  }

  // Build family units: each unit is {type, persons[], sharedChildren[]}
  const inCouple = new Set()
  const units = []
  const personToUnit = new Map()

  for (const rel of partnerRels) {
    const { personA: a, personB: b } = rel
    if (inCouple.has(a) || inCouple.has(b)) continue  // already paired
    const aKids = new Set(childrenOf.get(a) || [])
    const sharedChildren = (childrenOf.get(b) || []).filter(c => aKids.has(c))
    const idx = units.length
    units.push({ type: 'couple', persons: [a, b], sharedChildren })
    personToUnit.set(a, idx)
    personToUnit.set(b, idx)
    inCouple.add(a)
    inCouple.add(b)
  }

  for (const [id] of persons) {
    if (inCouple.has(id)) continue
    const idx = units.length
    units.push({ type: 'single', persons: [id], sharedChildren: childrenOf.get(id) || [] })
    personToUnit.set(id, idx)
  }

  // Build unit→unit parent/child links
  const unitChildren = units.map(() => new Set())
  const unitParents = units.map(() => new Set())

  for (let i = 0; i < units.length; i++) {
    for (const childId of units[i].sharedChildren) {
      const childUnit = personToUnit.get(childId)
      if (childUnit !== undefined && childUnit !== i) {
        unitChildren[i].add(childUnit)
        unitParents[childUnit].add(i)
      }
    }
  }

  // Assign generation numbers via BFS from roots
  const generation = new Array(units.length).fill(-1)
  const queue = []
  for (let i = 0; i < units.length; i++) {
    if (unitParents[i].size === 0) {
      generation[i] = 0
      queue.push(i)
    }
  }
  while (queue.length > 0) {
    const i = queue.shift()
    for (const child of unitChildren[i]) {
      const newGen = generation[i] + 1
      if (generation[child] < newGen) {
        generation[child] = newGen
        queue.push(child)
      }
    }
  }
  // Fallback for isolated nodes
  for (let i = 0; i < units.length; i++) {
    if (generation[i] < 0) generation[i] = 0
  }

  // Group units by generation and sort within each generation
  const byGen = new Map()
  units.forEach((_, i) => {
    const g = generation[i]
    if (!byGen.has(g)) byGen.set(g, [])
    byGen.get(g).push(i)
  })

  // Unit width helper
  const unitWidth = i => units[i].type === 'couple'
    ? CARD_W * 2 + COUPLE_GAP
    : CARD_W

  // Layout each generation, attempting to center children under parents
  const unitX = new Array(units.length).fill(0)
  const unitY = new Array(units.length).fill(0)

  const sortedGens = Array.from(byGen.keys()).sort((a, b) => a - b)

  for (const gen of sortedGens) {
    const unitIdxs = byGen.get(gen)
    const y = START_Y + gen * V_SPACING

    // For each unit try to center it under its parents' midpoint
    // Pass 1: determine ideal X from parent midpoints
    const idealX = new Map()
    for (const idx of unitIdxs) {
      const parentIdxs = Array.from(unitParents[idx])
      if (parentIdxs.length > 0) {
        // Average of parent midpoints
        let sum = 0
        for (const pi of parentIdxs) {
          sum += unitX[pi] + unitWidth(pi) / 2
        }
        idealX.set(idx, sum / parentIdxs.length - unitWidth(idx) / 2)
      }
    }

    // Pass 2: assign x left-to-right, respecting ideal positions where possible
    let cursor = START_X
    for (const idx of unitIdxs) {
      const ideal = idealX.get(idx)
      const x = ideal !== undefined ? Math.max(cursor, ideal) : cursor
      unitX[idx] = x
      unitY[idx] = y
      cursor = x + unitWidth(idx) + H_UNIT_GAP
    }
  }

  // Map unit positions to person positions
  for (let i = 0; i < units.length; i++) {
    const unit = units[i]
    const x = unitX[i]
    const y = unitY[i]
    if (unit.type === 'couple') {
      positions.set(unit.persons[0], { x, y })
      positions.set(unit.persons[1], { x: x + CARD_W + COUPLE_GAP, y })
    } else {
      positions.set(unit.persons[0], { x, y })
    }
  }

  return positions
}

/**
 * Maps a birth year to a canvas Y coordinate for timeline mode.
 */
export function getTimelineY(year, minYear, maxYear, canvasHeight = 2000) {
  if (!year || minYear === maxYear) return canvasHeight / 2
  const margin = 100
  const range = canvasHeight - margin * 2
  return margin + ((year - minYear) / (maxYear - minYear)) * range
}
