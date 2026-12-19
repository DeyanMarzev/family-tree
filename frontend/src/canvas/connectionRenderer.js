// Connection renderer — couple-based layout with midpoint children drop.
// Horizontal bars are staggered to prevent overlaps when multiple couples
// share the same row or have X ranges that intersect.

import { CARD_W, CARD_H } from './cardRenderer.js'

const TOGGLE_R = 9      // world units — radius of the collapse toggle circle
const MIN_BAR_GAP = 22  // minimum world-unit gap between overlapping horizontal bars

/**
 * Compute the set of person IDs that should be hidden due to collapsed couples.
 * Exported so engine can pre-compute before drawing cards, allowing connections
 * to be drawn on top of cards without hiding card content.
 */
export function computeHiddenPersonIds(relationships, collapsedCouplesSet) {
  const rels = relationships || []
  const partnerRels = rels.filter(r => r.type === 'partner')

  const childrenOf = new Map()
  for (const rel of rels.filter(r => r.type === 'parent-child')) {
    if (!childrenOf.has(rel.personA)) childrenOf.set(rel.personA, [])
    childrenOf.get(rel.personA).push(rel.personB)
  }

  const partnersOf = new Map()
  for (const rel of partnerRels) {
    if (!partnersOf.has(rel.personA)) partnersOf.set(rel.personA, [])
    partnersOf.get(rel.personA).push(rel.personB)
    if (!partnersOf.has(rel.personB)) partnersOf.set(rel.personB, [])
    partnersOf.get(rel.personB).push(rel.personA)
  }

  const hiddenPersonIds = new Set()
  for (const rel of partnerRels) {
    const { personA: a, personB: b } = rel
    const coupleKey = [a, b].sort().join('|')
    if (!(collapsedCouplesSet?.has(coupleKey) ?? false)) continue
    const aKids = new Set(childrenOf.get(a) || [])
    const sharedChildren = (childrenOf.get(b) || []).filter(c => aKids.has(c))
    for (const cid of sharedChildren) {
      collectDescendants(cid, childrenOf, partnersOf, hiddenPersonIds)
    }
  }

  return hiddenPersonIds
}

/**
 * Draw all connections and return hit-test areas + hidden person IDs.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {Array} relationships
 * @param {Map} positions  Map<personId, {x, y}>
 * @param {Object} colors
 * @param {number} scale
 * @param {Set} collapsedCouplesSet  Set<coupleKey> for current user
 * @param {Set|null} precomputedHiddenIds  Optional pre-computed hidden person IDs
 * @returns {{ coupleToggleAreas: Array, hiddenPersonIds: Set }}
 */
export function drawConnections(ctx, relationships, positions, colors, scale, collapsedCouplesSet, precomputedHiddenIds = null) {
  const rels = relationships || []
  const partnerRels = rels.filter(r => r.type === 'partner')

  // Build parent→children map
  const childrenOf = new Map()
  for (const rel of rels.filter(r => r.type === 'parent-child')) {
    if (!childrenOf.has(rel.personA)) childrenOf.set(rel.personA, [])
    childrenOf.get(rel.personA).push(rel.personB)
  }

  // Build partner map
  const partnersOf = new Map()
  for (const rel of partnerRels) {
    if (!partnersOf.has(rel.personA)) partnersOf.set(rel.personA, [])
    partnersOf.get(rel.personA).push(rel.personB)
    if (!partnersOf.has(rel.personB)) partnersOf.set(rel.personB, [])
    partnersOf.get(rel.personB).push(rel.personA)
  }

  // Adoptive, step and foster parents are drawn with dashed lines
  const nonBirth = new Set(
    rels.filter(r => r.type === 'parent-child' && r.parentType && r.parentType !== 'birth')
      .map(r => `${r.personA}→${r.personB}`)
  )
  const isDashed = (parentId, childId) => nonBirth.has(`${parentId}→${childId}`)
  const DASH = [7 / scale, 5 / scale]

  // Engine pre-computes the hidden set so connections can draw on top of cards
  // without hiding their content. Fall back to computing here if the caller did not.
  const hiddenPersonIds = precomputedHiddenIds
    ?? computeHiddenPersonIds(relationships, collapsedCouplesSet)

  // ---- Pass 2: build couple descriptors ----
  const handledParentChild = new Set()
  const coupleDrops = []

  for (const rel of partnerRels) {
    const { personA: a, personB: b } = rel
    if (hiddenPersonIds.has(a) || hiddenPersonIds.has(b)) continue

    const posA = positions.get(a)
    const posB = positions.get(b)
    if (!posA || !posB) continue

    const [leftPos, rightPos] = posA.x <= posB.x ? [posA, posB] : [posB, posA]
    // Partners can sit at different heights once moved; the line then elbows at
    // midX, and the toggle / child drop hang from the lower of the two ends.
    const leftY = leftPos.y + CARD_H / 2
    const rightY = rightPos.y + CARD_H / 2
    const lineY = Math.max(leftY, rightY)
    const x1 = leftPos.x + CARD_W
    const x2 = rightPos.x
    if (x2 <= x1) continue

    const midX = (x1 + x2) / 2
    const coupleKey = [a, b].sort().join('|')
    const isCollapsed = collapsedCouplesSet?.has(coupleKey) ?? false

    const aKids = new Set(childrenOf.get(a) || [])
    // A child drops from the couple's midpoint only when both are the same
    // kind of parent (e.g. birth mother + stepfather are drawn separately)
    const sharedChildren = (childrenOf.get(b) || []).filter(c =>
      aKids.has(c) && isDashed(a, c) === isDashed(b, c)
    )

    for (const cid of sharedChildren) {
      handledParentChild.add(`${a}→${cid}`)
      handledParentChild.add(`${b}→${cid}`)
    }

    let barY = null, barMinX = midX, barMaxX = midX, minChildY = Infinity
    const childPosList = []

    if (!isCollapsed && sharedChildren.length > 0) {
      const visible = sharedChildren.filter(id => !hiddenPersonIds.has(id))
      for (const id of visible) {
        const pos = positions.get(id)
        if (!pos) continue
        childPosList.push({ id, pos, dashed: isDashed(a, id) })
        if (pos.y < minChildY) minChildY = pos.y
      }
      if (childPosList.length > 0) {
        const rawBarY = lineY + (minChildY - lineY) * 0.55
        barY = Math.max(lineY + 20, Math.min(minChildY - 20, rawBarY))
        const xs = childPosList.map(p => p.pos.x + CARD_W / 2)
        barMinX = Math.min(...xs)
        barMaxX = Math.max(...xs)
      }
    }

    coupleDrops.push({
      a, b, midX, lineY, leftY, rightY, x1, x2,
      barY, barMinX, barMaxX, minChildY,
      childPosList, coupleKey, isCollapsed, sharedChildren,
    })
  }

  // ---- Pass 3: stagger barY values to prevent overlapping horizontal bars ----
  coupleDrops.sort((a, b) => a.midX - b.midX)

  for (let i = 1; i < coupleDrops.length; i++) {
    const ci = coupleDrops[i]
    if (ci.barY === null) continue

    for (let j = 0; j < i; j++) {
      const cj = coupleDrops[j]
      if (cj.barY === null) continue
      if (Math.abs(ci.barY - cj.barY) >= MIN_BAR_GAP) continue

      const iX1 = Math.min(ci.midX, ci.barMinX)
      const iX2 = Math.max(ci.midX, ci.barMaxX)
      const jX1 = Math.min(cj.midX, cj.barMinX)
      const jX2 = Math.max(cj.midX, cj.barMaxX)

      if (iX1 > jX2 || jX1 > iX2) continue

      const candidate = cj.barY + MIN_BAR_GAP
      const maxAllowed = isFinite(ci.minChildY) ? ci.minChildY - 20 : candidate
      ci.barY = Math.max(ci.lineY + 20, Math.min(candidate, maxAllowed))
    }
  }

  // ---- Pass 4: draw couple lines and children drops ----
  const coupleToggleAreas = []

  for (const drop of coupleDrops) {
    const { midX, lineY, leftY, rightY, x1, x2, barY, barMinX, barMaxX,
            childPosList, coupleKey, isCollapsed, sharedChildren } = drop

    // ── Thick couple line (elbowed when the partners' heights differ) ──
    ctx.save()
    ctx.beginPath()
    ctx.moveTo(x1, leftY)
    ctx.lineTo(midX, leftY)
    ctx.lineTo(midX, rightY)
    ctx.lineTo(x2, rightY)
    ctx.strokeStyle = colors.coupleLineColor || colors.parentChildLine
    ctx.lineWidth = 3 / scale
    ctx.setLineDash([])
    ctx.stroke()
    ctx.restore()

    // ── Toggle button (only when couple has shared children) ──
    if (sharedChildren.length > 0) {
      const tr = TOGGLE_R / scale
      ctx.save()
      ctx.beginPath()
      ctx.arc(midX, lineY, tr, 0, Math.PI * 2)
      ctx.fillStyle = isCollapsed ? colors.accent : colors.cardDefault
      ctx.fill()
      ctx.strokeStyle = colors.accent
      ctx.lineWidth = 1.5 / scale
      ctx.stroke()
      ctx.fillStyle = isCollapsed ? '#ffffff' : colors.accent
      ctx.font = `bold ${11 / scale}px sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(isCollapsed ? '+' : '−', midX, lineY)
      ctx.textAlign = 'left'
      ctx.restore()
      coupleToggleAreas.push({ x: midX, y: lineY, r: TOGGLE_R, coupleKey })
    }

    if (isCollapsed || barY === null || childPosList.length === 0) continue

    ctx.save()
    ctx.strokeStyle = colors.parentChildLine
    ctx.lineWidth = 2 / scale
    ctx.setLineDash(childPosList.every(c => c.dashed) ? DASH : [])

    // Vertical drop from couple midpoint to barY (start below toggle circle)
    ctx.beginPath()
    ctx.moveTo(midX, lineY + TOGGLE_R / scale + 1)
    ctx.lineTo(midX, barY)
    ctx.stroke()

    // Horizontal bar spanning from leftmost to rightmost point (children + midX)
    const hBarMinX = Math.min(midX, barMinX)
    const hBarMaxX = Math.max(midX, barMaxX)
    if (hBarMinX < hBarMaxX) {
      ctx.beginPath()
      ctx.moveTo(hBarMinX, barY)
      ctx.lineTo(hBarMaxX, barY)
      ctx.stroke()
    }

    // Vertical drop to each child
    for (const { pos, dashed } of childPosList) {
      const cx = pos.x + CARD_W / 2
      ctx.setLineDash(dashed ? DASH : [])
      ctx.beginPath()
      ctx.moveTo(cx, barY)
      ctx.lineTo(cx, pos.y)
      ctx.stroke()
    }

    ctx.restore()
  }

  // ---- Pass 5: remaining parent→child lines (single parents / non-couple parents) ----
  // Group by child so multiple single parents of the same child share a horizontal bar
  // rather than drawing crossing diagonal lines.
  const childToParents = new Map()
  for (const rel of rels.filter(r => r.type === 'parent-child')) {
    const key = `${rel.personA}→${rel.personB}`
    if (handledParentChild.has(key)) continue
    if (hiddenPersonIds.has(rel.personA) || hiddenPersonIds.has(rel.personB)) continue
    const parentPos = positions.get(rel.personA)
    const childPos  = positions.get(rel.personB)
    if (!parentPos || !childPos) continue
    if (!childToParents.has(rel.personB)) childToParents.set(rel.personB, [])
    childToParents.get(rel.personB).push({ parentId: rel.personA, parentPos, dashed: isDashed(rel.personA, rel.personB) })
  }

  const placedSingleBars = []

  for (const [childId, parents] of childToParents) {
    const childPos = positions.get(childId)
    if (!childPos) continue

    ctx.save()
    ctx.strokeStyle = colors.parentChildLine
    ctx.lineWidth = 2 / scale
    ctx.setLineDash([])

    if (parents.length === 1) {
      // One parent → orthogonal L-shaped route (no diagonal lines)
      const { parentPos, dashed } = parents[0]
      ctx.setLineDash(dashed ? DASH : [])
      const px = parentPos.x + CARD_W / 2
      const cx = childPos.x + CARD_W / 2
      const parentBottom = parentPos.y + CARD_H
      const midY = (parentBottom + childPos.y) / 2
      ctx.beginPath()
      ctx.moveTo(px, parentBottom)
      ctx.lineTo(px, midY)
      ctx.lineTo(cx, midY)
      ctx.lineTo(cx, childPos.y)
      ctx.stroke()
    } else {
      // Multiple single parents → route through a shared horizontal bar
      const maxParentBottom = Math.max(...parents.map(p => p.parentPos.y + CARD_H))
      const childX = childPos.x + CARD_W / 2
      const rawBarY = maxParentBottom + (childPos.y - maxParentBottom) * 0.5
      let barY = Math.max(maxParentBottom + 20, Math.min(childPos.y - 20, rawBarY))

      const parentXs = parents.map(p => p.parentPos.x + CARD_W / 2)
      const barMinX = Math.min(...parentXs, childX)
      const barMaxX = Math.max(...parentXs, childX)

      for (const placed of placedSingleBars) {
        if (barMaxX < placed.x1 || barMinX > placed.x2) continue
        if (Math.abs(barY - placed.barY) < MIN_BAR_GAP) {
          barY = placed.barY + MIN_BAR_GAP
          barY = Math.max(maxParentBottom + 20, Math.min(childPos.y - 20, barY))
        }
      }
      placedSingleBars.push({ x1: barMinX, x2: barMaxX, barY })

      for (const { parentPos, dashed } of parents) {
        const px = parentPos.x + CARD_W / 2
        ctx.setLineDash(dashed ? DASH : [])
        ctx.beginPath()
        ctx.moveTo(px, parentPos.y + CARD_H)
        ctx.lineTo(px, barY)
        ctx.stroke()
      }

      // The shared part is solid if any of these is a birth parent
      ctx.setLineDash(parents.every(p => p.dashed) ? DASH : [])
      ctx.beginPath()
      ctx.moveTo(barMinX, barY)
      ctx.lineTo(barMaxX, barY)
      ctx.stroke()

      ctx.beginPath()
      ctx.moveTo(childX, barY)
      ctx.lineTo(childX, childPos.y)
      ctx.stroke()
    }

    ctx.restore()
  }

  return { coupleToggleAreas, hiddenPersonIds }
}

function collectDescendants(personId, childrenOf, partnersOf, result) {
  if (result.has(personId)) return
  result.add(personId)
  for (const partnerId of (partnersOf.get(personId) || [])) {
    collectDescendants(partnerId, childrenOf, partnersOf, result)
  }
  for (const childId of (childrenOf.get(personId) || [])) {
    collectDescendants(childId, childrenOf, partnersOf, result)
  }
}
