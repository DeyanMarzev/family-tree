import { defineStore } from 'pinia'
import { ref, watch } from 'vue'

export const useUiStore = defineStore('ui', () => {
  const theme = ref(localStorage.getItem('theme') || 'light')
  const locale = ref(localStorage.getItem('locale') || 'bg')
  const selectedPersonId = ref(null)
  const selectedPersonIds = ref(new Set())
  const panelOpen = ref(false)
  // Nobody selected (clicked the empty canvas, Esc, …): the panel closes
  watch(selectedPersonId, id => { if (!id) panelOpen.value = false }, { flush: 'sync' })
  const zoomLevel = ref(1)
  // Birth-year lines across the canvas. Off: the toolbar button was removed
  // (Dec 2026), and a browser that had it on is switched off here.
  // Cards still sit at their birth-year height either way.
  const showTimeline = ref(false)
  localStorage.removeItem('showTimeline')
  // Arrange mode: cards can be dragged, in either layout (admins and editors —
  // enforced by callers)
  const arrangeMode = ref(false)
  // How the tree is laid out: 'rows', automatic, one row per generation, with
  // cards dragged by hand on top. The older hand-placed 'free' layout is still
  // in the code but no longer offered (its toolbar button was removed in
  // Dec 2026, once cards could be moved in Rows).
  const layoutMode = ref('rows')
  localStorage.removeItem('layoutMode')
  // Focus: only this person's family is shown (canvas/rowLayout.js familyOf),
  // everyone else is hidden where they stand. Just for this browser tab.
  // focusAdded: people added while focused, shown even if not linked yet.
  // focusDepth: how many generations back the family reaches (2 =
  // grandparents, so first cousins); − / + on the family bar change it.
  const FOCUS_DEPTH = 2
  const focusPersonId = ref(null)
  const focusAdded = ref(new Set())
  const focusDepth = ref(FOCUS_DEPTH)
  // Error from the admin's Save (shown under the toolbar until dismissed)
  const saveError = ref('')
  const contextMenu = ref({ visible: false, x: 0, y: 0, personId: null })
  const confirmDialog = ref({ visible: false, message: '', onConfirm: null, onCancel: null })
  const linkPersonModal = ref({ visible: false, targetPersonId: null, role: null })

  // Used by engine to key layout positions — set by App.vue watching auth store
  const currentUserId = ref('default')

  function setCurrentUserId(id) {
    currentUserId.value = id || 'default'
  }

  function setTheme(t) {
    theme.value = t
    localStorage.setItem('theme', t)
    document.documentElement.setAttribute('data-theme', t)
  }

  function toggleTheme() {
    setTheme(theme.value === 'light' ? 'dark' : 'light')
  }

  function toggleTimeline() {
    showTimeline.value = !showTimeline.value
  }

  function setLocale(l) {
    locale.value = l
    localStorage.setItem('locale', l)
  }

  function toggleLocale() {
    setLocale(locale.value === 'bg' ? 'en' : 'bg')
  }

  function selectPerson(id) {
    selectedPersonId.value = id
    selectedPersonIds.value = new Set([id])
    if (id) panelOpen.value = true
  }

  // A card that was just created: open it with the first-name field ready
  // to type into. DetailPanel focuses the field and clears the request.
  const nameFieldFor = ref(null)
  function openNewPerson(id) {
    selectPerson(id)
    nameFieldFor.value = id
  }

  // Highlight (select) without opening the detail panel — used for touch single-tap
  function highlightPerson(id) {
    selectedPersonId.value = id
    selectedPersonIds.value = id ? new Set([id]) : new Set()
  }

  function toggleSelectPerson(id) {
    const newSet = new Set(selectedPersonIds.value)
    if (newSet.has(id)) {
      newSet.delete(id)
    } else {
      newSet.add(id)
    }
    selectedPersonIds.value = newSet
    selectedPersonId.value = newSet.size > 0 ? Array.from(newSet)[0] : null
  }

  function setSelectedPersonIds(ids) {
    selectedPersonIds.value = ids
    selectedPersonId.value = ids.size > 0 ? Array.from(ids)[0] : null
  }

  function setArrangeMode(on) {
    arrangeMode.value = !!on
  }

  function toggleArrangeMode() {
    arrangeMode.value = !arrangeMode.value
  }

  function setFocus(id) {
    focusPersonId.value = id || null
    focusAdded.value = new Set()
    focusDepth.value = FOCUS_DEPTH
  }

  function setFocusDepth(n) {
    focusDepth.value = Math.max(1, Math.round(n) || 1)
  }

  function clearFocus() { setFocus(null) }

  function keepInFocus(id) {
    if (!focusPersonId.value || !id) return
    focusAdded.value = new Set([...focusAdded.value, id])
  }

  // "How are we related?": first the person it starts from is picked
  // (relationPickFrom), then the second; relation holds the pair shown.
  const relationPickFrom = ref(null)
  const relation = ref(null)   // { a, b }
  const relationPath = ref([]) // the people linking them, for the canvas
  function startRelationPick(id) {
    relation.value = null
    relationPickFrom.value = id || null
  }
  function setRelation(a, b) {
    relationPickFrom.value = null
    relation.value = a && b ? { a, b } : null
    if (!relation.value) relationPath.value = []
  }
  function swapRelation() {
    if (relation.value) relation.value = { a: relation.value.b, b: relation.value.a }
  }
  function clearRelation() {
    relationPickFrom.value = null
    relation.value = null
    relationPath.value = []
  }

  function clearSelection() {
    selectedPersonId.value = null
    selectedPersonIds.value = new Set()
  }

  function closePanel() {
    panelOpen.value = false
    clearSelection()
  }

  function showContextMenu(x, y, personId) {
    contextMenu.value = { visible: true, x, y, personId }
  }

  function hideContextMenu() {
    contextMenu.value = { visible: false, x: 0, y: 0, personId: null }
  }

  function showConfirm(message, onConfirm, onCancel = null) {
    confirmDialog.value = { visible: true, message, onConfirm, onCancel }
  }

  function hideConfirm() {
    confirmDialog.value = { visible: false, message: '', onConfirm: null, onCancel: null }
  }

  function openLinkPersonModal(targetPersonId, role) {
    linkPersonModal.value = { visible: true, targetPersonId, role }
  }

  function closeLinkPersonModal() {
    linkPersonModal.value = { visible: false, targetPersonId: null, role: null }
  }

  // Apply stored theme on init
  document.documentElement.setAttribute('data-theme', theme.value)

  return {
    theme,
    locale,
    selectedPersonId,
    selectedPersonIds,
    panelOpen,
    zoomLevel,
    showTimeline,
    toggleTimeline,
    arrangeMode,
    layoutMode,
    focusPersonId,
    focusAdded,
    focusDepth,
    setFocus,
    setFocusDepth,
    clearFocus,
    keepInFocus,
    relationPickFrom,
    relation,
    relationPath,
    startRelationPick,
    setRelation,
    swapRelation,
    clearRelation,
    saveError,
    setArrangeMode,
    toggleArrangeMode,
    contextMenu,
    confirmDialog,
    linkPersonModal,
    currentUserId,
    setCurrentUserId,
    setTheme,
    toggleTheme,
    setLocale,
    toggleLocale,
    selectPerson,
    openNewPerson,
    nameFieldFor,
    highlightPerson,
    toggleSelectPerson,
    setSelectedPersonIds,
    clearSelection,
    closePanel,
    showContextMenu,
    hideContextMenu,
    showConfirm,
    hideConfirm,
    openLinkPersonModal,
    closeLinkPersonModal,
  }
})
