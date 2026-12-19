// Lines for the row layout. All the geometry comes from rowLayout(); this only
// strokes it. Lines are drawn before the cards, so they never cover one.
//
// Partners: a short line between their cards, dashed and grey once separated.
// Children: one trunk down from the parents, a bar just above the children's
// row, and a short drop to each child. When someone is selected, the lines to
// their ancestors and descendants are drawn in the accent colour and the rest
// fade.

import { ROW_CARD_H, pairKey } from './rowLayout.js'

const TOGGLE_R = 8   // screen pixels
const FADED = 0.22

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {Object} layout  Result of rowLayout()
 * @param {Array} relationships  All relationships (to know which couples have children)
 * @param {Object} colors
 * @param {number} scale
 * @param {Set} collapsedCouples
 * @param {Set|null} lineage  People to highlight, or null for none
 * @returns {{ coupleToggleAreas: Array }}
 */
export function drawRowConnections(ctx, layout, relationships, colors, scale, collapsedCouples, lineage) {
  const lw = px => px / scale
  const DASH = [lw(6), lw(4)]
  const inLine = id => !lineage || lineage.has(id)

  // ---- Children ----
  for (const f of layout.families) {
    const lit = lineage ? f.drops.filter(d => lineage.has(d.id) && f.parents.some(p => lineage.has(p))) : []
    ctx.save()
    ctx.strokeStyle = colors.parentChildLine
    ctx.lineWidth = lw(1.5)
    ctx.setLineDash(f.dashed ? DASH : [])
    if (lineage) ctx.globalAlpha = FADED
    familyPath(ctx, f, f.drops)
    ctx.stroke()
    if (lit.length) {
      ctx.globalAlpha = 1
      ctx.strokeStyle = colors.accent
      ctx.lineWidth = lw(2.5)
      familyPath(ctx, f, lit)
      ctx.stroke()
    }
    ctx.restore()
  }

  // ---- Partners ----
  for (const p of layout.partnerLines) {
    const lit = lineage && inLine(p.a) && inLine(p.b)
    ctx.save()
    ctx.strokeStyle = p.past ? colors.partnerLine : colors.coupleLineColor
    ctx.lineWidth = lw(p.past ? 1.5 : 2.5)
    ctx.setLineDash(p.past ? DASH : [])
    if (lineage && !lit) ctx.globalAlpha = FADED
    ctx.beginPath()
    if (p.adjacent) {
      ctx.moveTo(p.x1, p.y)
      ctx.lineTo(p.x2, p.y)
    } else {
      // Partners with someone between them: a loop under the cards
      const below = p.y + ROW_CARD_H / 2 + 10
      const ax = p.x1 - 20
      const bx = p.x2 + 20
      ctx.moveTo(ax, p.y + ROW_CARD_H / 2)
      ctx.lineTo(ax, below)
      ctx.lineTo(bx, below)
      ctx.lineTo(bx, p.y + ROW_CARD_H / 2)
    }
    ctx.stroke()
    ctx.restore()
  }

  // ---- Collapse buttons on couples with children ----
  const coupleWithKids = new Set()
  const parentsOf = new Map()
  for (const r of relationships || []) {
    if (r.type !== 'parent-child') continue
    if (!parentsOf.has(r.personB)) parentsOf.set(r.personB, [])
    parentsOf.get(r.personB).push(r.personA)
  }
  for (const ps of parentsOf.values()) {
    for (let i = 0; i < ps.length; i++) {
      for (let j = i + 1; j < ps.length; j++) coupleWithKids.add(pairKey(ps[i], ps[j]))
    }
  }

  const coupleToggleAreas = []
  if (scale < 0.3) return { coupleToggleAreas }
  const r = Math.min(lw(TOGGLE_R), 13)
  for (const p of layout.partnerLines) {
    if (!p.adjacent || !coupleWithKids.has(p.coupleKey)) continue
    const collapsed = collapsedCouples?.has(p.coupleKey) ?? false
    ctx.save()
    if (lineage && !(inLine(p.a) && inLine(p.b))) ctx.globalAlpha = FADED
    ctx.beginPath()
    ctx.arc(p.midX, p.y, r, 0, Math.PI * 2)
    ctx.fillStyle = collapsed ? colors.accent : colors.cardDefault
    ctx.fill()
    ctx.strokeStyle = colors.accent
    ctx.lineWidth = lw(1.5)
    ctx.setLineDash([])
    ctx.stroke()
    ctx.fillStyle = collapsed ? '#ffffff' : colors.accent
    ctx.font = `bold ${r * 1.2}px sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(collapsed ? '+' : '−', p.midX, p.y)
    ctx.restore()
    coupleToggleAreas.push({ x: p.midX, y: p.y, r, coupleKey: p.coupleKey })
  }
  return { coupleToggleAreas }
}

// Trunk from the parents down to the bar, the bar across the given children,
// and a drop to each of them.
function familyPath(ctx, f, drops) {
  const xs = drops.map(d => d.x)
  const minX = Math.min(f.tx, ...xs)
  const maxX = Math.max(f.tx, ...xs)
  ctx.beginPath()
  ctx.moveTo(f.trunk[0][0], f.trunk[0][1])
  for (const [x, y] of f.trunk.slice(1)) ctx.lineTo(x, y)
  ctx.lineTo(f.tx, f.busY)
  if (maxX > minX) {
    ctx.moveTo(minX, f.busY)
    ctx.lineTo(maxX, f.busY)
  }
  for (const d of drops) {
    ctx.moveTo(d.x, f.busY)
    ctx.lineTo(d.x, d.y)
  }
}
