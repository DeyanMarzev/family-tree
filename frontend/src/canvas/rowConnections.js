// Lines for the row layout. All the geometry comes from rowLayout(); this only
// strokes it. Lines are drawn before the cards, so they never cover one.
//
// Partners: a short line between their cards, dashed and grey once separated.
// Children: one trunk down from the parents, a bar just above the children's
// row, and a short drop to each child. When someone is selected, the lines to
// their ancestors and descendants are drawn in the accent colour and the rest
// fade.

import { pairKey, ADD_W, ADD_H } from './rowLayout.js'

const TOGGLE_R = 8   // screen pixels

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
    const litParent = lineage && f.parents.some(p => lineage.has(p))
    const lit = litParent ? f.drops.filter(d => lineage.has(d.id)) : []
    const litLoose = litParent ? f.loose.filter(d => lineage.has(d.id)) : []
    ctx.save()
    ctx.strokeStyle = colors.parentChildLine
    ctx.lineWidth = lw(1.5)
    ctx.setLineDash(f.dashed ? DASH : [])
    if (lineage) ctx.globalAlpha = colors.fadeLine ?? 0.22
    familyPath(ctx, f, f.drops, f.loose)
    ctx.stroke()
    if (lit.length || litLoose.length) {
      ctx.globalAlpha = 1
      ctx.strokeStyle = colors.accent
      ctx.lineWidth = lw(2.5)
      familyPath(ctx, f, lit, litLoose)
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
    if (lineage && !lit) ctx.globalAlpha = colors.fadeLine ?? 0.22
    polyline(ctx, p.points)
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
    if (!p.mid || !coupleWithKids.has(p.coupleKey)) continue
    const [mx, my] = p.mid
    const collapsed = collapsedCouples?.has(p.coupleKey) ?? false
    ctx.save()
    if (lineage && !(inLine(p.a) && inLine(p.b))) ctx.globalAlpha = colors.fadeLine ?? 0.22
    ctx.beginPath()
    ctx.arc(mx, my, r, 0, Math.PI * 2)
    ctx.fillStyle = collapsed ? (colors.accentFill || colors.accent) : colors.cardDefault
    ctx.fill()
    ctx.strokeStyle = colors.accent
    ctx.lineWidth = lw(1.5)
    ctx.setLineDash([])
    ctx.stroke()
    ctx.fillStyle = collapsed ? (colors.onFill || '#ffffff') : colors.accent
    ctx.font = `bold ${r * 1.2}px sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(collapsed ? '+' : '−', mx, my)
    ctx.restore()
    coupleToggleAreas.push({ x: mx, y: my, r, coupleKey: p.coupleKey })
  }
  return { coupleToggleAreas }
}

function polyline(ctx, points) {
  ctx.beginPath()
  ctx.moveTo(points[0][0], points[0][1])
  for (const [x, y] of points.slice(1)) ctx.lineTo(x, y)
}

// Trunk from the parents down to the bar, the bar across the given children,
// and a drop to each of them; children moved up beside or above their
// parents get their own elbow line.
function familyPath(ctx, f, drops, loose) {
  ctx.beginPath()
  for (const d of loose) {
    ctx.moveTo(d.points[0][0], d.points[0][1])
    for (const [x, y] of d.points.slice(1)) ctx.lineTo(x, y)
  }
  if (!drops.length) return
  const xs = drops.map(d => d.x)
  const minX = Math.min(f.tx, ...xs)
  const maxX = Math.max(f.tx, ...xs)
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

/**
 * The "+" buttons for adding relatives while focusing (addButtonsFor), drawn
 * as small dashed pills. labels maps a role to its text.
 */
export function drawAddButtons(ctx, buttons, colors, scale, labels) {
  const lw = px => px / scale
  ctx.save()
  ctx.font = '600 11px sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  for (const b of buttons) {
    const x = b.x - ADD_W / 2, y = b.y - ADD_H / 2
    ctx.beginPath()
    ctx.roundRect(x, y, ADD_W, ADD_H, ADD_H / 2)
    ctx.fillStyle = colors.bg
    ctx.fill()
    ctx.setLineDash([lw(4), lw(3)])
    ctx.lineWidth = lw(1.2)
    ctx.strokeStyle = colors.accent
    ctx.stroke()
    ctx.setLineDash([])
    ctx.fillStyle = colors.accent
    ctx.fillText(`+ ${labels[b.role] ?? ''}`, b.x, b.y + 0.5)
  }
  ctx.restore()
}
