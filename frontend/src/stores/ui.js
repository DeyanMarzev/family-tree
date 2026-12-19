import { defineStore } from 'pinia'
import { ref } from 'vue'

export const useUiStore = defineStore('ui', () => {
  const theme = ref(localStorage.getItem('theme') || 'light')
  const locale = ref(localStorage.getItem('locale') || 'bg')
  const selectedPersonId = ref(null)
  const selectedPersonIds = ref(new Set())
  const panelOpen = ref(false)
  const zoomLevel = ref(1)
  // Birth-year lines across the canvas. Off: the toolbar button was removed
  // (Dec 2026), and a browser that had it on is switched off here.
  // Cards still sit at their birth-year height either way.
  const showTimeline = ref(false)
  localStorage.removeItem('showTimeline')
  // Arrange mode: cards can be dragged (admins/editors only — enforced by callers)
  const arrangeMode = ref(false)
  // How the tree is laid out, remembered per browser. 'rows': automatic, one
  // row per generation. 'free': cards where they were placed by hand.
  const layoutMode = ref(localStorage.getItem('layoutMode') === 'free' ? 'free' : 'rows')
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
    if (layoutMode.value !== 'free') return
    arrangeMode.value = !arrangeMode.value
  }

  function setLayoutMode(mode) {
    layoutMode.value = mode === 'free' ? 'free' : 'rows'
    localStorage.setItem('layoutMode', layoutMode.value)
    // Cards can only be moved by hand in the free layout
    if (layoutMode.value !== 'free') arrangeMode.value = false
  }

  function toggleLayoutMode() {
    setLayoutMode(layoutMode.value === 'rows' ? 'free' : 'rows')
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
    setLayoutMode,
    toggleLayoutMode,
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
