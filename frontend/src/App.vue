<template>
  <!-- Login gate -->
  <LoginScreen v-if="!auth.currentUser" />

  <!-- Main app shell -->
  <div v-else class="app-shell">
    <AppToolbar
      :zoom-level="zoomLevel"
      @zoom-in="onZoomIn"
      @zoom-out="onZoomOut"
      @fit-all="onFitAll"
      @navigate="onNavigate"
      @person-added="onPersonAdded"
      @open-admin="showAdminDialog = true"
    />
    <!-- Save error (admin draft) -->
    <div v-if="ui.saveError" class="save-error-banner" role="alert">
      <span>{{ ui.saveError }}</span>
      <button class="save-error-close" @click="ui.saveError = ''" :title="$t('panel.close')">✕</button>
    </div>

    <!-- Someone else changed what the admin's draft also changes -->
    <ConflictBar />

    <div class="app-main">
      <!-- Detail panel -->
      <DetailPanel @navigate="onNavigate" />

      <!-- Canvas -->
      <TreeCanvas
        ref="treeCanvasRef"
        @contextmenu="onContextMenu"
        @card-click="onCardClick"
      />
    </div>

    <!-- Overlays -->
    <ContextMenu @action="onContextMenuAction" />
    <ConfirmDialog />
    <LinkPersonModal @select="onLinkPersonSelected" />
    <AdminDialog v-if="showAdminDialog" @close="showAdminDialog = false" />
  </div>
</template>

<script setup>
import { ref, watch, onMounted, onUnmounted, nextTick } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAuthStore } from '@/stores/auth'
import { useFamilyStore } from '@/stores/family'
import { useLayoutStore } from '@/stores/layout'
import { useUiStore } from '@/stores/ui'
import { useChangesStore } from '@/stores/changes'
import { isCardDragging, engineEvents } from '@/canvas/engine.js'
import { autoArrange } from '@/canvas/layout.js'

import LoginScreen from '@/components/LoginScreen.vue'
import AdminDialog from '@/components/AdminDialog.vue'
import AppToolbar from '@/components/AppToolbar.vue'
import DetailPanel from '@/components/DetailPanel.vue'
import TreeCanvas from '@/components/TreeCanvas.vue'
import ContextMenu from '@/components/ContextMenu.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import LinkPersonModal from '@/components/LinkPersonModal.vue'
import ConflictBar from '@/components/ConflictBar.vue'

const auth = useAuthStore()
const family = useFamilyStore()
const layout = useLayoutStore()
const ui = useUiStore()
const changes = useChangesStore()
const { locale } = useI18n()

const treeCanvasRef = ref(null)
const zoomLevel = ref(1)
const showAdminDialog = ref(false)

onMounted(async () => {
  document.documentElement.setAttribute('data-theme', ui.theme)
  await auth.restoreSession()
  // Data loading is handled exclusively by the watch(auth.currentUser) below.
})

// When user logs in, load their data
watch(
  () => auth.currentUser,
  async (user, prev) => {
    if (user && !prev) {
      await Promise.all([family.loadFromStorage(), layout.loadFromStorage()])
      await nextTick()
      treeCanvasRef.value?.fitAll()
      // An admin's unsaved draft from a previous session is offered back
      await changes.offerRestore()
    }
  }
)

// Sync currentUserId into ui store
watch(
  () => auth.currentUser,
  (user) => ui.setCurrentUserId(user?.id || 'default'),
  { immediate: true }
)

// Arrange mode is for admins only — leave it on logout or demotion
watch(
  () => auth.isAdmin,
  (isAdmin) => { if (!isAdmin) ui.setArrangeMode(false) }
)

// Warn before closing or reloading the tab with unsaved admin changes
// (they're also kept as a local draft, but this avoids surprises).
function onBeforeUnload(e) {
  if (!changes.isDirty) return
  e.preventDefault()
  e.returnValue = ''
}
onMounted(() => window.addEventListener('beforeunload', onBeforeUnload))
onUnmounted(() => window.removeEventListener('beforeunload', onBeforeUnload))

// Keyboard shortcuts: Ctrl/⌘+Z undo, Ctrl/⌘+Shift+Z or Ctrl+Y redo,
// A toggles arrange mode, Esc leaves it (admins and editors). Ignored while typing.
function onKeydown(e) {
  const el = e.target
  if (el instanceof HTMLElement &&
      (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))) return
  if (!auth.canEdit) return

  const mod = e.ctrlKey || e.metaKey
  const key = e.key.toLowerCase()
  if (mod && key === 'z') {
    e.preventDefault()
    e.shiftKey ? layout.redo() : layout.undo()
  } else if (mod && key === 'y') {
    e.preventDefault()
    layout.redo()
  } else if (!mod && !e.altKey && key === 'a') {
    ui.toggleArrangeMode()
  } else if (key === 'escape' && ui.arrangeMode) {
    ui.setArrangeMode(false)
  }
}
onMounted(() => document.addEventListener('keydown', onKeydown))
onUnmounted(() => document.removeEventListener('keydown', onKeydown))

// Sync locale with vue-i18n
watch(
  () => ui.locale,
  (l) => { locale.value = l },
  { immediate: true }
)

// Track zoom level via engine event (no polling).
const onEngineZoom = ({ scale }) => { zoomLevel.value = scale }
onMounted(() => {
  engineEvents.on('zoom', onEngineZoom)
  // Seed the initial zoom from the engine on next tick (after init).
  nextTick(() => {
    const t = treeCanvasRef.value?.getTransform?.()
    if (t) zoomLevel.value = t.scale
  })
})
onUnmounted(() => {
  engineEvents.off('zoom', onEngineZoom)
})

// Poll so everyone sees other people's changes in near-real-time: card moves,
// and (when the server's change counter moves) people, links and photos.
// Skipped while a card is being dragged or the tab is hidden; checked again
// as soon as the tab is shown.
let positionPollInterval = null
async function pollServer() {
  if (document.hidden || !auth.currentUser || isCardDragging()) return
  await layout.refreshPositions()
  await changes.checkServer()
}
function onVisibilityChange() {
  if (!document.hidden) pollServer()
}
onMounted(() => {
  positionPollInterval = setInterval(pollServer, 8000)
  document.addEventListener('visibilitychange', onVisibilityChange)
})
onUnmounted(() => {
  if (positionPollInterval) clearInterval(positionPollInterval)
  document.removeEventListener('visibilitychange', onVisibilityChange)
})

function onZoomIn() { treeCanvasRef.value?.zoomIn() }
function onZoomOut() { treeCanvasRef.value?.zoomOut() }
function onFitAll() { treeCanvasRef.value?.fitAll() }

function onNavigate(personId) {
  treeCanvasRef.value?.panToPerson(personId)
}

function onPersonAdded(personId) {
  treeCanvasRef.value?.panToPerson(personId)
}

function onContextMenu() {}
function onCardClick() {}

async function onContextMenuAction({ type, personId, x, y }) {
  switch (type) {
    case 'edit':
      ui.selectPerson(personId)
      break
    case 'addFather':
      await addAndLink(personId, 'father')
      break
    case 'addMother':
      await addAndLink(personId, 'mother')
      break
    case 'addChild':
      await addAndLink(personId, 'child')
      break
    case 'addPartner':
      await addAndLink(personId, 'partner')
      break
    case 'linkAsParent':
      ui.openLinkPersonModal(personId, 'parent')
      break
    case 'linkAsChild':
      ui.openLinkPersonModal(personId, 'child')
      break
    case 'linkAsPartner':
      ui.openLinkPersonModal(personId, 'partner')
      break
    case 'resetPosition':
    case 'resetBranch':
      resetPositions(personId, type === 'resetBranch')
      break
    case 'toggleCollapse':
      layout.toggleCollapse(ui.currentUserId, personId)
      break
    case 'delete':
      ui.showConfirm('deletePerson', async () => {
        await family.deletePerson(personId)
        if (ui.selectedPersonId === personId) ui.closePanel()
      })
      break
    case 'addPersonHere': {
      const transform = treeCanvasRef.value?.getTransform?.() || { x: 0, y: 0, scale: 1 }
      const worldX = (x - transform.x) / transform.scale
      const worldY = (y - transform.y) / transform.scale
      const newPerson = await family.createPerson({})
      layout.setPosition(newPerson.id, worldX, worldY)
      ui.selectPerson(newPerson.id)
      break
    }
  }
}

// Put cards back where the layout on screen would place them: in Rows, their
// automatic place; in Free, their birth-year line (dy = 0) at their
// auto-arranged X. Applies to the clicked card's branch, or to the whole
// multi-selection when the card is part of one. Undoable like any other move.
function resetPositions(personId, branch) {
  const selected = ui.selectedPersonIds
  const ids = branch
    ? family.getBranch(personId)
    : (selected.size > 1 && selected.has(personId) ? Array.from(selected) : [personId])
  const auto = ui.layoutMode === 'rows' ? null : autoArrange(family.persons, family.relationships)
  const moves = []
  for (const id of ids) {
    const before = layout.getPosition(id)
    if (!before) continue
    let after
    if (auto) {
      const target = auto.get(id)
      if (!target) continue
      after = { ...before, x: target.x, y: target.y, dy: 0 }
    } else {
      after = { ...before, rx: 0, ry: 0 }
    }
    moves.push({ id, before: { ...before }, after })
  }
  layout.movePeople(moves)
}

async function addAndLink(existingPersonId, role) {
  const existingPos = layout.getPosition(existingPersonId) || { x: 400, y: 300 }

  let newX = existingPos.x
  let newY = existingPos.y
  if (role === 'father')  { newX = existingPos.x - 120; newY = existingPos.y - 200 }
  else if (role === 'mother')  { newX = existingPos.x + 120; newY = existingPos.y - 200 }
  else if (role === 'child')   { newX = existingPos.x;       newY = existingPos.y + 200 }
  else if (role === 'partner') { newX = existingPos.x + 260; newY = existingPos.y }

  const newPerson = await family.createAndLink(existingPersonId, role)
  layout.setPosition(newPerson.id, newX, newY)
  ui.selectPerson(newPerson.id)
  treeCanvasRef.value?.panToPerson(newPerson.id)
}

async function onLinkPersonSelected(selectedId) {
  const { targetPersonId, role } = ui.linkPersonModal
  if (!targetPersonId || !selectedId) return

  if (role === 'father' || role === 'mother' || role === 'parent') {
    await family.addRelationship({ type: 'parent-child', personA: selectedId, personB: targetPersonId })
  } else if (role === 'child') {
    await family.addRelationship({ type: 'parent-child', personA: targetPersonId, personB: selectedId })
  } else if (role === 'partner') {
    await family.addRelationship({ type: 'partner', personA: targetPersonId, personB: selectedId })
  }

  ui.closeLinkPersonModal()
}
</script>

<style>
@import '@/styles/global.css';
@import '@/styles/panel.css';
@import '@/styles/toolbar.css';
@import '@/styles/canvas.css';
@import '@/styles/responsive.css';
</style>

<style scoped>
.app-shell {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.save-error-banner {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 16px;
  background: var(--danger);
  color: #fff;
  font-size: 13px;
}

.save-error-banner span {
  flex: 1;
}

.save-error-close {
  color: inherit;
  background: transparent;
  font-size: 14px;
}

.app-main {
  flex: 1;
  display: flex;
  overflow: hidden;
  position: relative;
}
</style>
