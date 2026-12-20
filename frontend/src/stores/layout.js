import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { api } from '@/services/api'
import { useAuthStore } from '@/stores/auth'

export const useLayoutStore = defineStore('layout', () => {
  const positions         = ref(new Map())
  const collapsed         = ref(new Map())
  const manuallyPositioned = ref(new Map())
  const collapsedCouples  = ref(new Map())
  const layoutLoaded      = ref(false)

  // ---- Positions ----
  // Positions are global (shared by all users) — keyed by personId only.
  // Each entry is { x, y, dy, rx, ry }: x, y and dy are for the Free layout
  // (y is only used for people the timeline can't place; dy is the user's
  // vertical offset from the computed birth-year Y). rx and ry are how far the
  // card was dragged from its automatic place in the Rows layout.

  // Positions set by the user since the last successful save. Only these are
  // sent to the server, so auto-arranged positions never reach the DB.
  // For admins they wait for the toolbar Save (stores/changes.js); for anyone
  // else they're saved automatically.
  const pendingPositions = new Map()
  const pendingCount = ref(0)
  function syncPendingCount() { pendingCount.value = pendingPositions.size }

  // Admins stage changes until they press Save
  function isStaging() { return useAuthStore().isAdmin }
  // Bumped on every local position change so an in-flight refresh can tell
  // its response is stale.
  let positionsVersion = 0

  // Free layout position; the Rows offset is kept
  function setPosition(personId, x, y, dy) {
    const prev = positions.value.get(personId) || {}
    setEntry(personId, { ...prev, x, y, dy: dy ?? prev.dy ?? 0 })
  }

  // A whole stored entry (both layouts), e.g. from undo or a restored draft
  function setEntry(personId, entry) {
    const pos = { x: 0, y: 0, dy: 0, ...entry }
    positions.value.set(personId, pos)
    pendingPositions.set(personId, pos)
    syncPendingCount()
    positionsVersion++
    if (!isStaging()) scheduleSave()
  }

  // Rows layout: how far the card is from its automatic place. Silent while
  // dragging; the drag's end records it (movePeople).
  function setRowOffsetSilent(personId, rx, ry) {
    const prev = positions.value.get(personId) || { x: 0, y: 0, dy: 0 }
    positions.value.set(personId, { ...prev, rx, ry })
  }

  // Map<personId, {rx, ry}> of the cards moved away from their Rows place
  function getRowOffsets() {
    const out = new Map()
    for (const [id, p] of positions.value) {
      if (p.rx || p.ry) out.set(id, { rx: p.rx || 0, ry: p.ry || 0 })
    }
    return out
  }

  // ---- Staged positions (admin Save) ----

  function getPendingPositions() {
    return Object.fromEntries(pendingPositions)
  }

  function clearPendingPositions() {
    pendingPositions.clear()
    syncPendingCount()
  }

  // ---- Batched moves with undo / redo ----
  //
  // History is local to this browser session. Undo replays the "before"
  // positions through the normal save path, so it can overwrite a move another
  // editor made to the same card in the meantime.

  const MAX_HISTORY = 50
  const undoStack = ref([])
  const redoStack = ref([])
  const canUndo = computed(() => undoStack.value.length > 0)
  const canRedo = computed(() => redoStack.value.length > 0)

  // moves: [{ id, before: {x, y, dy} | null, after: {x, y, dy} }]
  function movePeople(moves) {
    const changed = moves.filter(m => !samePos(m.before, m.after))
    if (changed.length === 0) return
    applyMoves(changed, 'after')
    undoStack.value.push(changed)
    if (undoStack.value.length > MAX_HISTORY) undoStack.value.shift()
    redoStack.value = []
  }

  function undo() {
    const entry = undoStack.value.pop()
    if (!entry) return
    applyMoves(entry, 'before')
    redoStack.value.push(entry)
  }

  function redo() {
    const entry = redoStack.value.pop()
    if (!entry) return
    applyMoves(entry, 'after')
    undoStack.value.push(entry)
  }

  function applyMoves(moves, which) {
    for (const m of moves) {
      const pos = m[which]
      if (pos) setEntry(m.id, { rx: 0, ry: 0, ...pos })
    }
    if (!isStaging()) saveNow()
  }

  function samePos(a, b) {
    return !!a && !!b && a.x === b.x && a.y === b.y && (a.dy ?? 0) === (b.dy ?? 0) &&
      (a.rx ?? 0) === (b.rx ?? 0) && (a.ry ?? 0) === (b.ry ?? 0)
  }

  function clearHistory() {
    undoStack.value = []
    redoStack.value = []
  }

  // Set position in memory only — not saved.
  // Used by auto-arrange so it never overwrites the canonical layout in the DB.
  function setPositionSilent(personId, x, y, dy) {
    const prev = positions.value.get(personId) || {}
    positions.value.set(personId, { ...prev, x, y, dy: dy ?? prev.dy ?? 0 })
  }

  // Put back a whole entry without saving (a drag cut short)
  function setEntrySilent(personId, entry) {
    positions.value.set(personId, { ...entry })
  }

  // Forget all layout state for a deleted person so later saves don't
  // reference it.
  function removePerson(personId) {
    positions.value.delete(personId)
    pendingPositions.delete(personId)
    syncPendingCount()
    for (const map of [collapsed.value, manuallyPositioned.value]) {
      for (const set of map.values()) set.delete(personId)
    }
  }

  function getPosition(personId) {
    return positions.value.get(personId) || null
  }

  // ---- Per-person collapse (double-click) ----

  function toggleCollapse(userId, personId) {
    if (!collapsed.value.has(userId)) collapsed.value.set(userId, new Set())
    const set = collapsed.value.get(userId)
    set.has(personId) ? set.delete(personId) : set.add(personId)
    scheduleSave()
  }

  function getCollapsedSet(userId) {
    return collapsed.value.get(userId) || new Set()
  }

  function isCollapsed(userId, personId) {
    return getCollapsedSet(userId).has(personId)
  }

  // ---- Manual positioning ----

  function setManuallyPositioned(userId, personId, manual) {
    if (!manuallyPositioned.value.has(userId)) {
      manuallyPositioned.value.set(userId, new Set())
    }
    if (manual) {
      manuallyPositioned.value.get(userId).add(personId)
    } else {
      manuallyPositioned.value.get(userId).delete(personId)
    }
    scheduleSave()
  }

  function isManuallyPositioned(userId, personId) {
    return manuallyPositioned.value.get(userId)?.has(personId) || false
  }

  // ---- Couple collapse ----

  function makeCoupleKey(a, b) { return [a, b].sort().join('|') }

  function toggleCoupleCollapse(userId, coupleKey) {
    if (!collapsedCouples.value.has(userId)) {
      collapsedCouples.value.set(userId, new Set())
    }
    const set = collapsedCouples.value.get(userId)
    set.has(coupleKey) ? set.delete(coupleKey) : set.add(coupleKey)
    scheduleSave()
  }

  function isCoupleCollapsed(userId, coupleKey) {
    return collapsedCouples.value.get(userId)?.has(coupleKey) || false
  }

  function getCollapsedCouplesSet(userId) {
    return collapsedCouples.value.get(userId) || new Set()
  }

  // ---- Persistence (debounced PUT /api/layouts) ----
  //
  // Two writers (debounce timer + saveNow) can both try to fire a PUT. To avoid
  // out-of-order responses overwriting newer state, we chain saves: if a save
  // is already in flight, the next call awaits it then issues a fresh PUT with
  // the latest state.

  let saveTimer = null
  let inFlight = null

  function scheduleSave() {
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(saveToApi, 1500)
  }

  async function saveToApi() {
    saveTimer = null
    const auth = useAuthStore()
    if (!auth.currentUser) return
    // Wait for any in-flight save to finish, then send the latest serialised state.
    if (inFlight) {
      try { await inFlight } catch { /* ignore — we're about to retry */ }
    }
    inFlight = (async () => {
      // While staging, positions wait for the admin's Save; this PUT only
      // carries the personal collapse state.
      const sent = isStaging() ? new Map() : new Map(pendingPositions)
      try {
        await api.put('/layouts', _serialise(sent))
        // Clear what was saved, unless it changed again while the PUT was in flight
        for (const [id, pos] of sent) {
          if (pendingPositions.get(id) === pos) pendingPositions.delete(id)
        }
        syncPendingCount()
      } catch (err) {
        console.warn('Layout save failed:', err.message)
      }
    })()
    try { await inFlight } finally { inFlight = null }
  }

  // Save immediately — cancels any pending debounce timer first.
  // Called when a drag ends so the position is persisted before any logout.
  async function saveNow() {
    if (saveTimer) {
      clearTimeout(saveTimer)
      saveTimer = null
    }
    await saveToApi()
  }

  function _serialise(positionsToSend) {
    return {
      positions: Object.fromEntries(positionsToSend),
      collapsed: Object.fromEntries(
        Array.from(collapsed.value.entries()).map(([k, v]) => [k, Array.from(v)])
      ),
      manuallyPositioned: Object.fromEntries(
        Array.from(manuallyPositioned.value.entries()).map(([k, v]) => [k, Array.from(v)])
      ),
      collapsedCouples: Object.fromEntries(
        Array.from(collapsedCouples.value.entries()).map(([k, v]) => [k, Array.from(v)])
      ),
    }
  }

  // ---- Load from API ----

  async function loadFromStorage() {
    const auth = useAuthStore()
    if (!auth.currentUser) return false
    // Reset layoutLoaded so the applyAutoArrange watcher fires (false → true) on
    // every login, even when switching between users in the same browser session.
    layoutLoaded.value = false
    try {
      const data = await api.get('/layouts')
      loadFromExport(data)
      layoutLoaded.value = true
      return true
    } catch (err) {
      console.warn('Layout load failed:', err.message)
      layoutLoaded.value = true
      return false
    }
  }

  // Refresh only X/Y positions from the server without resetting per-user state
  // (collapsed, manuallyPositioned, collapsedCouples). Safe to call periodically.
  async function refreshPositions() {
    const auth = useAuthStore()
    if (!auth.currentUser) return
    // Skip if a save is in flight or queued — the local state is more current than the DB.
    if (saveTimer || inFlight) return
    const versionAtStart = positionsVersion
    try {
      const data = await api.get('/layouts')
      if (!data?.positions) return
      // A drag or save started while this GET was in flight — its response
      // predates the local change and would snap cards back.
      if (positionsVersion !== versionAtStart || saveTimer || inFlight) return
      for (const [key, val] of Object.entries(data.positions)) {
        if (!pendingPositions.has(key)) positions.value.set(key, val)
      }
    } catch (err) {
      console.warn('Layout position refresh failed:', err.message)
    }
  }

  function loadFromExport(userLayouts) {
    pendingPositions.clear()
    syncPendingCount()
    clearHistory()
    positions.value         = new Map()
    collapsed.value         = new Map()
    manuallyPositioned.value = new Map()
    collapsedCouples.value  = new Map()
    if (!userLayouts) return

    for (const [key, val] of Object.entries(userLayouts.positions || {})) {
      positions.value.set(key, val)
    }
    for (const [userId, ids] of Object.entries(userLayouts.collapsed || {})) {
      collapsed.value.set(userId, new Set(ids))
    }
    for (const [userId, ids] of Object.entries(userLayouts.manuallyPositioned || {})) {
      manuallyPositioned.value.set(userId, new Set(ids))
    }
    for (const [userId, keys] of Object.entries(userLayouts.collapsedCouples || {})) {
      collapsedCouples.value.set(userId, new Set(keys))
    }
  }

  return {
    positions,
    collapsed,
    manuallyPositioned,
    collapsedCouples,
    layoutLoaded,
    setPosition,
    setEntry,
    setPositionSilent,
    setEntrySilent,
    setRowOffsetSilent,
    getRowOffsets,
    removePerson,
    getPosition,
    movePeople,
    pendingCount,
    getPendingPositions,
    clearPendingPositions,
    undo,
    redo,
    canUndo,
    canRedo,
    toggleCollapse,
    getCollapsedSet,
    isCollapsed,
    setManuallyPositioned,
    isManuallyPositioned,
    makeCoupleKey,
    toggleCoupleCollapse,
    isCoupleCollapsed,
    getCollapsedCouplesSet,
    loadFromExport,
    loadFromStorage,
    refreshPositions,
    saveNow,
  }
})
