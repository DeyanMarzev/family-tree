// Canvas Engine — render loop, pan/zoom, hit testing, interaction

import { drawCard, drawCompactCard, CARD_W, CARD_H, setImageLoadCallback } from './cardRenderer.js'
import { drawConnections, computeHiddenPersonIds } from './connectionRenderer.js'
import { rowLayout, withOffsets, withoutHidden, lineageOf, familyOf, addButtonsFor, ROW_CARD_W, ROW_CARD_H, ADD_W, ADD_H } from './rowLayout.js'
import { drawRowConnections, drawAddButtons } from './rowConnections.js'
import { i18n } from '@/i18n'
import { dateYear } from '@/utils/dates'

const MIN_SCALE = 0.1
const MAX_SCALE = 4.0
const SNAP_PX = 8   // snap distance while dragging, in screen pixels

class Emitter {
  constructor() { this._l = {} }
  on(e, fn) { (this._l[e] = this._l[e] || []).push(fn) }
  off(e, fn) { if (this._l[e]) this._l[e] = this._l[e].filter(f => f !== fn) }
  emit(e, d) { (this._l[e] || []).forEach(fn => fn(d)) }
}

export const engineEvents = new Emitter()

// Module state
let canvas = null
let ctx = null
let familyStore = null
let layoutStore = null
let uiStore = null
let authStore = null
let animFrameId = null
let colors = {}
let dirty = true
let lastEmittedScale = null

const transform = { x: 0, y: 0, scale: 1 }

export function markDirty() { dirty = true }

// ---- Layout mode ----
// 'rows': automatic generation rows with compact cards (positions are not
// stored). 'free': the hand-placed layout, cards at their birth-year height.
function isRows() { return uiStore?.layoutMode === 'rows' }
function cardW() { return isRows() ? ROW_CARD_W : CARD_W }
function cardH() { return isRows() ? ROW_CARD_H : CARD_H }

// The row layout is worked out again only when the family or what is
// collapsed changes, not on every pan or zoom.
// The automatic layout always includes everyone, so folding a branch only
// hides it: every other card stays where it is. It is worked out again only
// when the family changes; cards moved by hand and folded branches are
// applied on top of it each frame.
let rowCache = null
let lastRowLayout = null
let lastFocus = null   // familyOf() of the focused person, while focusing
export function invalidateLayout() {
  rowCache = null
  markDirty()
}

function getRowLayout() {
  if (!rowCache) rowCache = rowLayout(familyStore.persons, familyStore.relationships)
  // Each card's automatic place, for snapping a dragged card back to it
  lastBaseX = new Map()
  lastBaseY = new Map()
  for (const [id, p] of rowCache.positions) { lastBaseX.set(id, p.x); lastBaseY.set(id, p.y) }
  const userId = uiStore?.currentUserId || 'default'
  const hidden = computeHiddenPersonIds(familyStore.relationships, layoutStore?.getCollapsedCouplesSet(userId) || new Set())
  const collapsed = layoutStore?.getCollapsedSet(userId) || new Set()
  const memo = new Map()
  for (const person of familyStore.persons.values()) {
    if (isHiddenByPersonCollapse(person.id, collapsed, memo)) hidden.add(person.id)
  }
  // Focus: everyone outside the family is hidden where they stand
  const focusId = uiStore?.focusPersonId
  lastFocus = focusId && familyStore.persons.has(focusId) ? familyOf(focusId, familyStore.relationships, uiStore.focusDepth) : null
  if (lastFocus) {
    const added = uiStore.focusAdded
    for (const id of familyStore.persons.keys()) {
      if (!lastFocus.members.has(id) && !added.has(id)) hidden.add(id)
    }
  }
  // "How are we related?": everyone on the chain is shown, even if folded away
  for (const id of uiStore?.relationPath || []) hidden.delete(id)
  lastRowLayout = withoutHidden(withOffsets(rowCache, layoutStore?.getRowOffsets()), hidden)
  return lastRowLayout
}

// Interaction state
let isPanning = false
let panStart = { x: 0, y: 0 }
let transformStart = { x: 0, y: 0 }
let isDraggingCard = false
let dragAnchorId = null          // the card under the pointer
let dragAnchorStart = null       // its effective (drawn) position at drag start
let dragStartWorld = { x: 0, y: 0 }
let dragMembers = new Map()      // personId → stored {x, y, dy} at drag start
let snapGuides = []              // [{ axis: 'x' | 'y', value }] in world units
let pointers = new Map()
let lastPinchDist = null
let lastTapTime = 0
let lastTapPersonId = null
const DOUBLE_TAP_MS = 350

// Long-press (touch): holding a finger still opens the same menu a right-click
// does — phones have no right-click.
const LONG_PRESS_MS = 500
const LONG_PRESS_SLOP = 10   // px the finger may wander before it counts as a drag
let longPressTimer = null
let longPressStart = null
let lastPointerType = 'mouse'

// Cached each frame from connection renderer
let coupleToggleAreas = []
let addButtons = []    // "+" buttons while focusing (rowLayout.js addButtonsFor)
let hiddenPersonIds = new Set()

// Effective positions used for the last rendered frame — kept in sync with render()
// so that hitTest always matches what is actually drawn on screen.
let lastEffectivePositions = new Map()
// Base Y (before the user's dy offset) and the cards drawn in the last frame.
let lastBaseY = new Map()
let lastBaseX = new Map()   // Rows layout only
let lastVisibleIds = new Set()

// ---- Init / Destroy ----

export function init(canvasEl, fStore, lStore, uStore, aStore) {
  canvas = canvasEl
  ctx = canvas.getContext('2d')
  familyStore = fStore
  layoutStore = lStore
  uiStore = uStore
  authStore = aStore
  refreshColors()
  setImageLoadCallback(markDirty)
  bindEvents()
  startRenderLoop()
  markDirty()
}

export function destroy() {
  stopRenderLoop()
  unbindEvents()
  setImageLoadCallback(null)
  canvas = null
  ctx = null
  authStore = null
  lastEmittedScale = null
}

// ---- Colors ----

export function refreshColors() {
  markDirty()
  if (!canvas) return
  const s = getComputedStyle(document.documentElement)
  const g = v => s.getPropertyValue(v).trim()
  colors = {
    bg: g('--canvas-bg') || '#f5f5f0',
    cardDefault: g('--card-default') || '#ffffff',
    cardMale: g('--card-male') || '#dbeafe',
    cardFemale: g('--card-female') || '#fce7f3',
    cardBorder: g('--card-border') || '#d1d5db',
    cardText: g('--card-text') || '#111827',
    cardSubtext: g('--card-subtext') || '#6b7280',
    accent: g('--accent') || '#6366f1',
    coupleLineColor: g('--couple-line') || '#374151',
    parentChildLine: g('--parent-child-line') || '#4b5563',
    photoBorder: g('--photo-border') || '#d1d5db',
    silhouetteBg: g('--silhouette-bg') || '#e5e7eb',
    silhouette: g('--silhouette') || '#9ca3af',
    timelineRuler: g('--timeline-ruler') || '#d1d5db',
    timelineText: g('--timeline-text') || '#6b7280',
    lassoFill: 'rgba(99,102,241,0.08)',
    lassoBorder: 'rgba(99,102,241,0.6)',
    snapGuide: g('--snap-guide') || '#f59e0b',
    partnerLine: g('--partner-line') || '#9ca3af',
    stripeMale: g('--stripe-male') || '#3b82f6',
    stripeFemale: g('--stripe-female') || '#ec4899',
    stripeUnknown: g('--stripe-unknown') || '#9ca3af',
    cardDeceased: g('--card-deceased') || '#f3f4f6',
    accentFill: g('--accent-fill') || '#6366f1',
    onFill: g('--on-fill') || '#ffffff',
    // How much of a faded card / line still shows when someone is selected
    fadeCard: parseFloat(g('--fade-card')) || 0.25,
    fadeLine: parseFloat(g('--fade-line')) || 0.22,
  }
}

export function getColors() { return colors }

// ---- Render Loop ----

function startRenderLoop() {
  const loop = () => {
    if (dirty) {
      dirty = false
      try { render() } catch (e) { console.error('Render error:', e) }
    }
    animFrameId = requestAnimationFrame(loop)
  }
  animFrameId = requestAnimationFrame(loop)
}
function stopRenderLoop() {
  if (animFrameId) cancelAnimationFrame(animFrameId)
  animFrameId = null
}

export function render() {
  if (!ctx || !canvas) return

  // Match canvas to CSS size. Use setTransform (absolute, not additive) so the
  // DPR scale isn't stacked when the canvas resizes more than once.
  const dpr = window.devicePixelRatio || 1
  const cssW = canvas.clientWidth
  const cssH = canvas.clientHeight
  if (canvas.width !== cssW * dpr || canvas.height !== cssH * dpr) {
    canvas.width = cssW * dpr
    canvas.height = cssH * dpr
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

  ctx.clearRect(0, 0, cssW, cssH)
  ctx.fillStyle = colors.bg
  ctx.fillRect(0, 0, cssW, cssH)

  const positions = getEffectivePositions()
  lastEffectivePositions = positions

  ctx.save()
  ctx.translate(transform.x, transform.y)
  ctx.scale(transform.scale, transform.scale)
  const userId = uiStore?.currentUserId || 'default'
  const collapsedCouplesSet = layoutStore?.getCollapsedCouplesSet(userId) || new Set()

  if (familyStore && isRows()) {
    renderRows(positions, collapsedCouplesSet)
    ctx.restore()
    return
  }

  if (familyStore) {
    addButtons = []
    hiddenPersonIds = computeHiddenPersonIds(familyStore.relationships, collapsedCouplesSet)
  }

  // Draw connections first so cards always render on top of lines
  if (familyStore) {
    const result = drawConnections(ctx, familyStore.relationships, positions, colors, transform.scale, collapsedCouplesSet, hiddenPersonIds)
    coupleToggleAreas = result.coupleToggleAreas
  }

  // Draw cards on top of connections
  if (familyStore) {
    const collapsed = layoutStore?.getCollapsedSet(userId) || new Set()
    const collapseMemo = new Map()
    lastVisibleIds = new Set()
    for (const person of familyStore.persons.values()) {
      if (hiddenPersonIds.has(person.id)) continue
      if (isHiddenByPersonCollapse(person.id, collapsed, collapseMemo)) continue

      const pos = positions.get(person.id)
      if (!pos) continue
      lastVisibleIds.add(person.id)

      const isSelected = uiStore?.selectedPersonId === person.id ||
        uiStore?.selectedPersonIds?.has(person.id)

      drawCard(ctx, person, pos, colors, transform.scale, isSelected)
    }
  }

  drawSnapGuides(ctx, cssW, cssH)

  ctx.restore()

  // Draw timeline ruler in screen space so labels stay the same size at any zoom level
  if (uiStore?.showTimeline) drawTimelineRuler(ctx, cssW, cssH)
}

// Row layout: lines, then cards. With one person selected, their ancestors,
// descendants and partners stay bright and everyone else fades.
function renderRows(positions, collapsedCouplesSet) {
  const layout = lastRowLayout || getRowLayout()
  hiddenPersonIds = new Set()
  const selected = uiStore?.selectedPersonIds
  // "How are we related?" lights up the chain between the two people instead
  const relation = uiStore?.relationPath?.length ? uiStore.relation : null
  const lineage = relation
    ? new Set(uiStore.relationPath)
    : selected?.size === 1 && positions.has(uiStore.selectedPersonId)
      ? lineageOf(uiStore.selectedPersonId, familyStore.relationships)
      : null
  const result = drawRowConnections(ctx, layout, familyStore.relationships, colors, transform.scale, collapsedCouplesSet, lineage)
  coupleToggleAreas = result.coupleToggleAreas
  lastVisibleIds = new Set()
  for (const [id, pos] of positions) {
    const person = familyStore.persons.get(id)
    if (!person) continue
    lastVisibleIds.add(id)
    const isSelected = relation
      ? id === relation.a || id === relation.b
      : uiStore?.selectedPersonId === id || selected?.has(id) || uiStore?.relationPickFrom === id
    drawCompactCard(ctx, person, pos, colors, transform.scale, isSelected,
      !!lineage && !lineage.has(id), ROW_CARD_W, ROW_CARD_H)
  }
  // While focusing, editors get "+" buttons for adding relatives
  addButtons = []
  if (lastFocus && (authStore?.canEdit ?? false) && transform.scale >= 0.35 && !uiStore?.arrangeMode) {
    const blood = new Set([...lastFocus.blood].filter(id => positions.has(id)))
    addButtons = addButtonsFor(layout, familyStore.persons, familyStore.relationships, blood)
    const t = i18n.global.t
    drawAddButtons(ctx, addButtons, colors, transform.scale, {
      father: t('focus.addFather'), mother: t('focus.addMother'), partner: t('focus.addPartner'),
      child: t('focus.addChild'), coupleChild: t('focus.addChild'),
    })
  }
}

// ---- Position helpers ----

function getEffectivePositions() {
  const positions = new Map()
  if (!familyStore || !layoutStore) return positions
  if (isRows()) return getRowLayout().positions
  lastBaseX = new Map()
  for (const person of familyStore.persons.values()) {
    const p = layoutStore.getPosition(person.id)
    if (p) positions.set(person.id, p)
  }
  // Y = base Y (birth-year line, or a fallback for unknown DOBs) + the user's dy offset
  const baseY = computeBaseY(positions)
  lastBaseY = baseY
  const result = new Map()
  for (const [id, pos] of positions) {
    result.set(id, { x: pos.x, y: baseY.get(id) + (pos.dy || 0) })
  }
  return result
}

// Base Y for each positioned person, before their dy offset. It never depends on
// anyone's dy, so dragging one card can't shift another.
function computeBaseY(positions) {
  const baseY = new Map()
  if (!familyStore) {
    for (const [id, pos] of positions) baseY.set(id, pos.y)
    return baseY
  }

  // Collect birth years for all positioned persons
  const birthYears = new Map()
  for (const person of familyStore.persons.values()) {
    if (!positions.has(person.id)) continue
    const yr = dateYear(person.dob)
    if (yr != null) birthYears.set(person.id, yr)
  }

  const years = Array.from(birthYears.values())
  if (years.length === 0) {
    for (const [id, pos] of positions) baseY.set(id, pos.y)
    return baseY
  }

  const minYear = Math.min(...years)
  const maxYear = Math.max(...years)
  // Same formula as drawTimelineRuler
  const yearToY = year => minYear === maxYear
    ? 1000
    : ((year - minYear) / (maxYear - minYear)) * 1800 + 100

  // Build partner lookup: id → [partnerId, ...]
  const partnerOf = new Map()
  for (const rel of familyStore.relationships) {
    if (rel.type !== 'partner') continue
    if (!partnerOf.has(rel.personA)) partnerOf.set(rel.personA, [])
    if (!partnerOf.has(rel.personB)) partnerOf.set(rel.personB, [])
    partnerOf.get(rel.personA).push(rel.personB)
    partnerOf.get(rel.personB).push(rel.personA)
  }

  // For partner pairs where both have known DOBs, average their years so they share a Y
  const effectiveYear = new Map(birthYears)
  const pairedWith = new Set()
  for (const [id, partners] of partnerOf) {
    if (pairedWith.has(id)) continue
    for (const pid of partners) {
      if (birthYears.has(id) && birthYears.has(pid)) {
        const avg = (birthYears.get(id) + birthYears.get(pid)) / 2
        effectiveYear.set(id, avg)
        effectiveYear.set(pid, avg)
        pairedWith.add(id)
        pairedWith.add(pid)
        break
      }
    }
  }

  // Persons with known DOB (using averaged year for coupled pairs)
  for (const id of positions.keys()) {
    if (effectiveYear.has(id)) baseY.set(id, yearToY(effectiveYear.get(id)))
  }

  // Iteratively resolve unknown-DOB persons (up to 20 passes):
  // Priority 1 — match a partner's Y; Priority 2 — place above children
  for (let pass = 0; pass < 20; pass++) {
    let changed = false
    for (const id of positions.keys()) {
      if (baseY.has(id)) continue

      // Try to match a partner that already has a Y
      let resolvedY = null
      for (const pid of partnerOf.get(id) || []) {
        if (baseY.has(pid)) { resolvedY = baseY.get(pid); break }
      }

      // Fall back to above-children placement
      if (resolvedY === null) {
        let minChildY = Infinity
        for (const childId of familyStore.getChildren(id)) {
          if (baseY.has(childId)) minChildY = Math.min(minChildY, baseY.get(childId))
        }
        if (isFinite(minChildY)) resolvedY = minChildY - 280
      }

      if (resolvedY !== null) {
        baseY.set(id, resolvedY)
        changed = true
      }
    }
    if (!changed) break
  }

  // Fallback: stored Y for anyone still unresolved (no children, no DOB)
  for (const [id, pos] of positions) {
    if (!baseY.has(id)) baseY.set(id, pos.y)
  }

  return baseY
}

// ---- Snap guides ----

function drawSnapGuides(ctx, cssW, cssH) {
  if (snapGuides.length === 0) return
  const topLeft = screenToWorld(0, 0)
  const bottomRight = screenToWorld(cssW, cssH)
  ctx.save()
  ctx.strokeStyle = colors.snapGuide
  ctx.lineWidth = 1 / transform.scale
  ctx.setLineDash([6 / transform.scale, 4 / transform.scale])
  for (const g of snapGuides) {
    ctx.beginPath()
    if (g.axis === 'x') {
      ctx.moveTo(g.value, topLeft.y)
      ctx.lineTo(g.value, bottomRight.y)
    } else {
      ctx.moveTo(topLeft.x, g.value)
      ctx.lineTo(bottomRight.x, g.value)
    }
    ctx.stroke()
  }
  ctx.restore()
}

// Adjust a drag delta so the anchor card lines up with nearby cards (left
// edges, top edges) or with its own birth-year line. Records the guides to draw.
function applySnapping(dx, dy) {
  const threshold = SNAP_PX / transform.scale
  const ax = dragAnchorStart.x + dx
  const ay = dragAnchorStart.y + dy
  let bestX = null
  let bestY = null

  for (const id of lastVisibleIds) {
    if (dragMembers.has(id)) continue
    const pos = lastEffectivePositions.get(id)
    if (!pos) continue
    const distX = Math.abs(pos.x - ax)
    if (distX <= threshold && (!bestX || distX < bestX.dist)) bestX = { value: pos.x, dist: distX }
    const distY = Math.abs(pos.y - ay)
    if (distY <= threshold && (!bestY || distY < bestY.dist)) bestY = { value: pos.y, dist: distY }
  }

  // Snapping back onto the card's own line: its birth-year height (Free), or
  // its automatic place (Rows)
  const ownBase = lastBaseY.get(dragAnchorId)
  if (ownBase !== undefined) {
    const dist = Math.abs(ownBase - ay)
    if (dist <= threshold && (!bestY || dist <= bestY.dist)) bestY = { value: ownBase, dist }
  }
  const ownBaseX = lastBaseX.get(dragAnchorId)
  if (ownBaseX !== undefined) {
    const dist = Math.abs(ownBaseX - ax)
    if (dist <= threshold && (!bestX || dist <= bestX.dist)) bestX = { value: ownBaseX, dist }
  }

  snapGuides = []
  if (bestX) {
    dx += bestX.value - ax
    snapGuides.push({ axis: 'x', value: bestX.value })
  }
  if (bestY) {
    dy += bestY.value - ay
    snapGuides.push({ axis: 'y', value: bestY.value })
  }
  return { dx, dy }
}

function isHiddenByPersonCollapse(personId, collapsed, memo = new Map()) {
  if (!familyStore) return false
  if (memo.has(personId)) return memo.get(personId)

  const parents = familyStore.getParents(personId)
  if (parents.length === 0) {
    memo.set(personId, false)
    return false
  }

  // Seed false before recursing to break any cycles.
  memo.set(personId, false)

  // Hidden only when ALL parents are hidden (collapsed or themselves hidden).
  // If any parent is visible the person remains visible — linking a person who
  // happens to have a collapsed ancestor elsewhere must not hide new relatives.
  const hidden = parents.every(parentId =>
    collapsed.has(parentId) || isHiddenByPersonCollapse(parentId, collapsed, memo)
  )
  memo.set(personId, hidden)
  return hidden
}

// ---- Timeline ruler ----

function drawTimelineRuler(ctx, cssW, cssH) {
  if (!familyStore) return
  const years = Array.from(familyStore.persons.values())
    .map(p => dateYear(p.dob))
    .filter(Boolean)
  if (years.length === 0) return

  const minY = Math.min(...years)
  const maxY = Math.max(...years)
  const step = (maxY - minY) > 100 ? 20 : (maxY - minY) > 50 ? 10 : 5

  // Year ↔ world Y: yearToWorldY maps a calendar year to the world coordinate used
  // in computeBaseY (same formula: 100…1900 range).
  const yearSpan = maxY - minY || 1
  const yearToWorldY = y => ((y - minY) / yearSpan) * 1800 + 100
  const worldYToYear = wy => ((wy - 100) / 1800) * yearSpan + minY

  // worldY → screenY (outside ctx transform — screen space only)
  const worldToScreenY = worldY => worldY * transform.scale + transform.y

  // Work out which years are visible on screen so we always fill top-to-bottom
  const screenTopWorldY    = -transform.y / transform.scale
  const screenBottomWorldY = (cssH - transform.y) / transform.scale
  const visStartYear = Math.floor(worldYToYear(screenTopWorldY)    / step) * step
  const visEndYear   = Math.ceil (worldYToYear(screenBottomWorldY) / step) * step

  ctx.save()
  ctx.strokeStyle = colors.timelineRuler
  ctx.fillStyle = colors.timelineText
  ctx.font = `12px sans-serif`
  ctx.lineWidth = 1
  ctx.textBaseline = 'bottom'

  for (let y = visStartYear; y <= visEndYear; y += step) {
    const screenY = worldToScreenY(yearToWorldY(y))
    if (screenY < -1 || screenY > cssH + 1) continue

    ctx.beginPath()
    ctx.moveTo(0, screenY)
    ctx.lineTo(cssW, screenY)
    ctx.stroke()

    ctx.fillText(String(y), 4, screenY - 2)
  }

  ctx.restore()
}

// ---- Coordinate helpers ----

export function worldToScreen(wx, wy) {
  return { x: wx * transform.scale + transform.x, y: wy * transform.scale + transform.y }
}

export function screenToWorld(sx, sy) {
  return { x: (sx - transform.x) / transform.scale, y: (sy - transform.y) / transform.scale }
}

/**
 * Hit test at screen coordinates.
 * Returns { type: 'card', personId } | { type: 'coupleToggle', coupleKey } |
 * { type: 'add', button } | null
 */
export function hitTest(sx, sy) {
  const world = screenToWorld(sx, sy)

  // "+" buttons (while focusing) are drawn on top of everything
  for (const b of addButtons) {
    if (Math.abs(world.x - b.x) <= ADD_W / 2 && Math.abs(world.y - b.y) <= ADD_H / 2) {
      return { type: 'add', button: b }
    }
  }

  // Check couple toggle areas first (they sit on top of the line)
  for (const area of coupleToggleAreas) {
    const dx = world.x - area.x
    const dy = world.y - area.y
    if (dx * dx + dy * dy <= area.r * area.r) {
      return { type: 'coupleToggle', coupleKey: area.coupleKey }
    }
  }

  // Check cards — use lastEffectivePositions so hit testing matches what is
  // actually drawn (critical in timeline mode where Y is recalculated from DOB).
  if (!familyStore || !layoutStore || !uiStore) return null
  const userId = uiStore.currentUserId || 'default'
  const collapsed = layoutStore.getCollapsedSet(userId)

  for (const person of familyStore.persons.values()) {
    if (hiddenPersonIds.has(person.id)) continue
    if (isHiddenByPersonCollapse(person.id, collapsed)) continue
    const pos = lastEffectivePositions.get(person.id)
    if (!pos) continue
    if (world.x >= pos.x && world.x <= pos.x + cardW() &&
        world.y >= pos.y && world.y <= pos.y + cardH()) {
      return { type: 'card', personId: person.id }
    }
  }
  return null
}

// ---- Navigation ----

export function panTo(personId) {
  if (!canvas || !layoutStore || !uiStore) return
  // Use the effective (timeline-adjusted) position so we pan to where the card
  // is actually drawn, not to the raw stored Y which differs in timeline mode.
  let effective = lastEffectivePositions.get(personId) ?? getEffectivePositions().get(personId)
  // Someone just added may not be in the row layout yet
  if (!effective && isRows()) {
    rowCache = null
    effective = getEffectivePositions().get(personId)
  }
  if (!effective) return
  const cssW = canvas.clientWidth
  const cssH = canvas.clientHeight
  transform.x = cssW / 2 - (effective.x + cardW() / 2) * transform.scale
  transform.y = cssH / 2 - (effective.y + cardH() / 2) * transform.scale
  markDirty()
}

export function zoomIn() {
  const cssW = canvas?.clientWidth || 800
  const cssH = canvas?.clientHeight || 600
  zoomToward(cssW / 2, cssH / 2, Math.min(transform.scale * 1.2, MAX_SCALE))
}

export function zoomOut() {
  const cssW = canvas?.clientWidth || 800
  const cssH = canvas?.clientHeight || 600
  zoomToward(cssW / 2, cssH / 2, Math.max(transform.scale / 1.2, MIN_SCALE))
}

// Fit the whole tree on screen — or, given ids, just those people (leaving
// room at the top for the bar that floats there).
export function fitAll(onlyIds = null) {
  if (!canvas || !familyStore || !layoutStore || !uiStore) return
  // Use effective positions (timeline-adjusted Y) so the fit is accurate.
  const effectivePositions = getEffectivePositions()
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const person of familyStore.persons.values()) {
    if (onlyIds && !onlyIds.has(person.id)) continue
    const p = effectivePositions.get(person.id)
    if (!p) continue
    minX = Math.min(minX, p.x); minY = Math.min(minY, p.y)
    maxX = Math.max(maxX, p.x + cardW()); maxY = Math.max(maxY, p.y + cardH())
  }
  if (!isFinite(minX)) return
  const margin = 60
  // The details panel floats over the left of the tree: fit beside it
  // (on phones it covers everything, so ignore it there)
  const panelW = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--panel-width')) || 0
  const panelShowing = uiStore.panelOpen && familyStore.persons.has(uiStore.selectedPersonId)
  const left = panelShowing && canvas.clientWidth > 767 ? panelW : 0
  const top = onlyIds ? 90 : 0
  const cssW = canvas.clientWidth - left
  const cssH = canvas.clientHeight - top
  // Never beyond 100%: a small tree (or one focused family) stays card-sized
  const newScale = Math.min(
    (cssW - margin * 2) / (maxX - minX),
    (cssH - margin * 2) / (maxY - minY),
    1
  )
  // Centre the tree in whichever direction it doesn't fill
  transform.scale = newScale
  transform.x = left + (cssW - (maxX - minX) * newScale) / 2 - minX * newScale
  transform.y = top + (cssH - (maxY - minY) * newScale) / 2 - minY * newScale
  emitZoomIfChanged()
  markDirty()
}

function zoomToward(sx, sy, newScale) {
  const world = screenToWorld(sx, sy)
  transform.scale = newScale
  transform.x = sx - world.x * newScale
  transform.y = sy - world.y * newScale
  emitZoomIfChanged()
  markDirty()
}

function emitZoomIfChanged() {
  if (transform.scale !== lastEmittedScale) {
    lastEmittedScale = transform.scale
    engineEvents.emit('zoom', { scale: transform.scale })
  }
}

export function getTransform() { return { ...transform } }

// World coordinates of the centre of the visible canvas, or null before init.
export function getViewportCenter() {
  if (!canvas) return null
  return screenToWorld(canvas.clientWidth / 2, canvas.clientHeight / 2)
}

export function isCardDragging() { return isDraggingCard }

// ---- Event Handlers ----

// Which cards move with the grabbed one: its whole branch (Alt), the current
// multi-selection if it's part of it, or just itself.
function startCardDrag(personId, sx, sy, branch) {
  const selected = uiStore?.selectedPersonIds
  let ids
  if (branch) ids = familyStore?.getBranch(personId) || [personId]
  else if ((selected?.size ?? 0) > 1 && selected.has(personId)) ids = Array.from(selected)
  else ids = [personId]

  dragMembers = new Map()
  for (const id of ids) {
    const p = layoutStore?.getPosition(id)
    if (p) dragMembers.set(id, { ...p, dy: p.dy ?? 0, rx: p.rx ?? 0, ry: p.ry ?? 0 })
  }
  const anchorPos = lastEffectivePositions.get(personId)
  if (!dragMembers.has(personId) || !anchorPos) {
    dragMembers = new Map()
    return
  }
  isDraggingCard = true
  dragAnchorId = personId
  dragAnchorStart = { ...anchorPos }
  dragStartWorld = screenToWorld(sx, sy)
  snapGuides = []
}

function startPan(sx, sy) {
  isPanning = true
  panStart = { x: sx, y: sy }
  transformStart = { x: transform.x, y: transform.y }
}

function handleDown(sx, sy, shiftKey, isTouchHighlightOnly, altKey = false) {
  const hit = hitTest(sx, sy)

  if (hit?.type === 'add') {
    engineEvents.emit('add-relative', hit.button)
    return
  }

  if (hit?.type === 'coupleToggle') {
    const userId = uiStore?.currentUserId || 'default'
    layoutStore?.toggleCoupleCollapse(userId, hit.coupleKey)
    return
  }

  if (hit?.type === 'card') {
    const personId = hit.personId
    // Choosing the second person for "How are we related?"
    const pickFrom = uiStore?.relationPickFrom
    if (pickFrom && personId !== pickFrom) {
      uiStore.setRelation(pickFrom, personId)
      startPan(sx, sy)
      markDirty()
      return
    }
    // Cards can be moved in arrange mode, by admins and editors
    const canDrag = !!uiStore?.arrangeMode && (authStore?.canEdit ?? false)
    const selected = uiStore?.selectedPersonIds
    const inMultiSelection = (selected?.size ?? 0) > 1 && selected.has(personId)

    if (!shiftKey) {
      // Grabbing a card of a multi-selection in arrange mode keeps the
      // selection, so the whole group can be dragged.
      if (!(canDrag && inMultiSelection)) {
        if (isTouchHighlightOnly) {
          uiStore?.highlightPerson(personId)
        } else {
          uiStore?.selectPerson(personId)
        }
      }
    } else {
      uiStore?.toggleSelectPerson(personId)
    }

    if (canDrag) startCardDrag(personId, sx, sy, altKey)
    // Outside arrange mode, dragging on a card pans like empty canvas
    if (!isDraggingCard) startPan(sx, sy)
    engineEvents.emit('cardClick', { personId })
  } else {
    // Empty canvas — pan
    startPan(sx, sy)
    if (!shiftKey) uiStore?.clearSelection()
  }
  markDirty()
}

function onMouseDown(e) {
  if (e.button === 2) return
  const rect = canvas.getBoundingClientRect()
  handleDown(e.clientX - rect.left, e.clientY - rect.top, e.shiftKey, false, e.altKey)
}

function onMouseMove(e) {
  const rect = canvas.getBoundingClientRect()
  const sx = e.clientX - rect.left
  const sy = e.clientY - rect.top

  if (isDraggingCard) {
    const world = screenToWorld(sx, sy)
    let dx = world.x - dragStartWorld.x
    let dy = world.y - dragStartWorld.y
    snapGuides = []
    // Ctrl / Cmd disables snapping
    if (!(e.ctrlKey || e.metaKey)) ({ dx, dy } = applySnapping(dx, dy))
    // Silent: one save (and one undo entry) is made when the drag ends.
    for (const [id, start] of dragMembers) {
      if (isRows()) layoutStore?.setRowOffsetSilent(id, start.rx + dx, start.ry + dy)
      else layoutStore?.setPositionSilent(id, start.x + dx, start.y, start.dy + dy)
    }
    markDirty()
  } else if (isPanning) {
    transform.x = transformStart.x + (sx - panStart.x)
    transform.y = transformStart.y + (sy - panStart.y)
    markDirty()
  }
}

function onMouseUp() {
  const wasDragging = isDraggingCard
  isDraggingCard = false
  isPanning = false
  if (!wasDragging) return
  // Record the whole drag as one undoable move; movePeople saves immediately
  // so the new position reaches the DB before any logout can race a debounce.
  const moves = []
  for (const [id, before] of dragMembers) {
    const after = layoutStore?.getPosition(id)
    if (after) moves.push({ id, before, after: { ...after } })
  }
  layoutStore?.movePeople(moves)
  dragMembers = new Map()
  dragAnchorId = null
  snapGuides = []
  markDirty()
}

function onWheel(e) {
  e.preventDefault()
  const rect = canvas.getBoundingClientRect()
  const sx = e.clientX - rect.left
  const sy = e.clientY - rect.top
  const delta = e.deltaY > 0 ? 0.9 : 1.1
  zoomToward(sx, sy, Math.min(Math.max(transform.scale * delta, MIN_SCALE), MAX_SCALE))
}

function onContextMenu(e) {
  e.preventDefault()
  // On touch screens the long-press timer opens the menu; some browsers also
  // send their own contextmenu event for a long-press, which is ignored.
  if (lastPointerType === 'touch') return
  const rect = canvas.getBoundingClientRect()
  const sx = e.clientX - rect.left
  const sy = e.clientY - rect.top
  const hit = hitTest(sx, sy)
  const personId = hit?.type === 'card' ? hit.personId : null
  engineEvents.emit('contextmenu', { personId, x: e.clientX, y: e.clientY })
}

// ---- Touch (Pointer Events) ----

function cancelLongPress() {
  if (longPressTimer) clearTimeout(longPressTimer)
  longPressTimer = null
  longPressStart = null
}

// The finger stayed put: drop any drag or pan the press started, put dragged
// cards back, and open the menu for the card (or the empty canvas) under it.
function fireLongPress() {
  const start = longPressStart
  cancelLongPress()
  if (!start || pointers.size !== 1) return
  if (isDraggingCard) {
    for (const [id, entry] of dragMembers) layoutStore?.setEntrySilent(id, entry)
    dragMembers = new Map()
    dragAnchorId = null
    snapGuides = []
    isDraggingCard = false
  }
  isPanning = false
  lastTapTime = 0; lastTapPersonId = null
  if (start.personId) uiStore?.highlightPerson(start.personId)
  try { navigator.vibrate?.(30) } catch { /* not supported */ }
  engineEvents.emit('contextmenu', { personId: start.personId, x: start.x, y: start.y })
  markDirty()
}

function onPointerDown(e) {
  lastPointerType = e.pointerType || 'mouse'
  cancelLongPress()
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
  // Capture the pointer so move/up still fire if the cursor leaves the canvas
  // mid-drag — otherwise a release-outside leaves isDraggingCard/isPanning true.
  try { canvas?.setPointerCapture?.(e.pointerId) } catch { /* ignore */ }
  if (pointers.size === 1) {
    const rect = canvas.getBoundingClientRect()
    const sx = e.clientX - rect.left
    const sy = e.clientY - rect.top
    if (e.pointerType === 'touch') {
      const hit = hitTest(sx, sy)
      const personId = hit?.type === 'card' ? hit.personId : null
      const now = Date.now()
      const isDoubleTap = personId && personId === lastTapPersonId && (now - lastTapTime) < DOUBLE_TAP_MS
      if (isDoubleTap) {
        uiStore?.selectPerson(personId)
        lastTapTime = 0; lastTapPersonId = null
      } else {
        lastTapTime = now; lastTapPersonId = personId || null
        handleDown(sx, sy, e.shiftKey, true)
        // A "+" button or fold toggle acts at once; cards and empty canvas
        // can be held for the menu.
        if (!hit || hit.type === 'card') {
          longPressStart = { x: e.clientX, y: e.clientY, personId }
          longPressTimer = setTimeout(fireLongPress, LONG_PRESS_MS)
        }
      }
    } else if (e.button === 2) {
      // Right-click only opens the menu: a card outside the selection becomes
      // the selection (without opening the panel), and a multi-selection that
      // includes it is kept, so the menu can act on all of them.
      const hit = hitTest(sx, sy)
      if (hit?.type === 'card' && !uiStore?.selectedPersonIds?.has(hit.personId)) {
        uiStore?.highlightPerson(hit.personId)
        markDirty()
      }
    } else {
      onMouseDown({ button: 0, clientX: e.clientX, clientY: e.clientY, shiftKey: e.shiftKey, altKey: e.altKey })
    }
  } else if (pointers.size === 2) {
    // A second finger turns the gesture into a pinch — put any dragged cards back.
    if (isDraggingCard) {
      for (const [id, start] of dragMembers) {
        layoutStore?.setEntrySilent(id, start)
      }
      dragMembers = new Map()
      snapGuides = []
    }
    isDraggingCard = false; isPanning = false
    lastPinchDist = getPinchDist()
  }
}

function onPointerMove(e) {
  if (!pointers.has(e.pointerId)) return
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
  if (longPressStart &&
      Math.hypot(e.clientX - longPressStart.x, e.clientY - longPressStart.y) > LONG_PRESS_SLOP) {
    cancelLongPress()
  }
  if (pointers.size === 2 && lastPinchDist !== null) {
    const dist = getPinchDist()
    const pts = Array.from(pointers.values())
    const cx = (pts[0].x + pts[1].x) / 2
    const cy = (pts[0].y + pts[1].y) / 2
    const rect = canvas.getBoundingClientRect()
    zoomToward(cx - rect.left, cy - rect.top,
      Math.min(Math.max(transform.scale * (dist / lastPinchDist), MIN_SCALE), MAX_SCALE))
    lastPinchDist = dist
  } else if (pointers.size === 1) {
    onMouseMove({ clientX: e.clientX, clientY: e.clientY, ctrlKey: e.ctrlKey, metaKey: e.metaKey })
  }
}

function onPointerUp(e) {
  cancelLongPress()
  pointers.delete(e.pointerId)
  try { canvas?.releasePointerCapture?.(e.pointerId) } catch { /* ignore */ }
  if (pointers.size < 2) lastPinchDist = null
  if (pointers.size === 0) onMouseUp()
  markDirty()
}

function getPinchDist() {
  const pts = Array.from(pointers.values())
  const dx = pts[0].x - pts[1].x; const dy = pts[0].y - pts[1].y
  return Math.sqrt(dx * dx + dy * dy)
}

let resizeObserver = null
function onWindowResize() { markDirty() }

function bindEvents() {
  if (!canvas) return
  canvas.addEventListener('pointerdown', onPointerDown)
  canvas.addEventListener('pointermove', onPointerMove)
  canvas.addEventListener('pointerup', onPointerUp)
  canvas.addEventListener('pointercancel', onPointerUp)
  canvas.addEventListener('wheel', onWheel, { passive: false })
  canvas.addEventListener('contextmenu', onContextMenu)
  window.addEventListener('resize', onWindowResize)
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => markDirty())
    resizeObserver.observe(canvas)
  }
}

function unbindEvents() {
  cancelLongPress()
  if (!canvas) return
  canvas.removeEventListener('pointerdown', onPointerDown)
  canvas.removeEventListener('pointermove', onPointerMove)
  canvas.removeEventListener('pointerup', onPointerUp)
  canvas.removeEventListener('pointercancel', onPointerUp)
  canvas.removeEventListener('wheel', onWheel)
  canvas.removeEventListener('contextmenu', onContextMenu)
  window.removeEventListener('resize', onWindowResize)
  if (resizeObserver) { resizeObserver.disconnect(); resizeObserver = null }
}
