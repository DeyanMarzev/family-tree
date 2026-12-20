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

      <!-- Bars floating over the top of the tree -->
      <div
        v-if="focusPerson || relationPickPerson || relationView"
        class="float-bars"
        :class="{ 'beside-panel': panelShowing }"
      >
        <!-- How are we related?: choosing the second person -->
        <div v-if="relationPickPerson" class="float-bar" role="status">
          <span>{{ $t('relation.pick', { name: displayName(relationPickPerson) }) }}</span>
          <button class="btn btn-ghost btn-sm" @click="ui.clearRelation()">{{ $t('relation.cancel') }}</button>
        </div>
        <!-- How are we related?: the answer -->
        <div v-else-if="relationView" class="float-bar relation-bar" role="status">
          <div class="relation-text">
            <strong>{{ relationView.text }}</strong>
            <span v-if="relationView.chain.length > 2" class="relation-chain" :title="$t('relation.chain')">
              {{ relationView.chain.join(' → ') }}
            </span>
          </div>
          <button class="bar-icon-btn" @click="ui.swapRelation()" :title="$t('relation.swap')">⇄</button>
          <button class="bar-icon-btn" @click="ui.clearRelation()" :title="$t('relation.close')">✕</button>
        </div>
        <!-- Focus: only one family is shown -->
        <div v-if="focusPerson" class="float-bar focus-bar" role="status">
          <span>{{ $t('focus.showing', { name: displayName(focusPerson) }) }}</span>
          <span class="focus-depth">
            <button
              class="bar-icon-btn"
              :disabled="ui.focusDepth <= 1"
              :title="$t('focus.closer')"
              :aria-label="$t('focus.closer')"
              @click="ui.setFocusDepth(ui.focusDepth - 1)"
            >−</button>
            <span class="focus-depth-label">{{ focusDepthLabel }}</span>
            <button
              class="bar-icon-btn"
              :disabled="ui.focusDepth >= focusMaxUp"
              :title="focusMoreTitle"
              :aria-label="$t('focus.further')"
              @click="ui.setFocusDepth(ui.focusDepth + 1)"
            >+</button>
          </span>
          <button class="btn btn-ghost btn-sm" @click="ui.clearFocus()">{{ $t('focus.showAll') }}</button>
        </div>
      </div>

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
import { ref, computed, watch, onMounted, onUnmounted, nextTick } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAuthStore } from '@/stores/auth'
import { useFamilyStore } from '@/stores/family'
import { useLayoutStore } from '@/stores/layout'
import { useUiStore } from '@/stores/ui'
import { useChangesStore } from '@/stores/changes'
import { isCardDragging, engineEvents } from '@/canvas/engine.js'
import { displayName } from '@/canvas/cardRenderer.js'
import { familyOf } from '@/canvas/rowLayout.js'
import { autoArrange } from '@/canvas/layout.js'
import { relate, describe } from '@/utils/kinship'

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
const { locale, t } = useI18n()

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
// A toggles arrange mode, Esc leaves it (admins and editors); otherwise Esc
// leaves Focus (everyone). Ignored while typing.
function onKeydown(e) {
  const el = e.target
  if (el instanceof HTMLElement &&
      (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))) return
  if (e.key === 'Escape' && (ui.relation || ui.relationPickFrom)) {
    ui.clearRelation()
    return
  }
  if (e.key === 'Escape' && !ui.arrangeMode && ui.focusPersonId) {
    ui.clearFocus()
    return
  }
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

// The details panel is open on someone (it hides itself otherwise)
const panelShowing = computed(() => ui.panelOpen && family.persons.has(ui.selectedPersonId))

// The focused person, while only their family is shown
const focusPerson = computed(() => (ui.focusPersonId && family.persons.get(ui.focusPersonId)) || null)
// Their family stops showing if they are deleted
watch(() => ui.focusPersonId && !focusPerson.value, gone => { if (gone) ui.clearFocus() })

// How far back the focused family reaches, and how far back it could go
const focusMaxUp = computed(() =>
  focusPerson.value ? familyOf(ui.focusPersonId, family.relationships, 0).maxUp : 0)
const focusDepthLabel = computed(() => {
  const n = Math.min(ui.focusDepth, Math.max(focusMaxUp.value, 1))
  return n <= 3 ? t(`focus.depth${n}`) : t('focus.depthN', { n })
})
const focusMoreTitle = computed(() =>
  ui.focusDepth >= focusMaxUp.value ? t('focus.noFurther') : t('focus.further'))

// A parent added above the top of the focused family: reach back far enough
// to show them (with their own + buttons)
function reachInFocus(personId) {
  if (!ui.focusPersonId) return
  const maxUp = familyOf(ui.focusPersonId, family.relationships, 0).maxUp
  let depth = ui.focusDepth
  while (depth < maxUp && !familyOf(ui.focusPersonId, family.relationships, depth).blood.has(personId)) depth++
  if (familyOf(ui.focusPersonId, family.relationships, depth).blood.has(personId)) ui.setFocusDepth(depth)
}

// How are we related?: the person being compared from while choosing the
// second one, and then the answer with the chain of people between them
const relationPickPerson = computed(() =>
  (ui.relationPickFrom && family.persons.get(ui.relationPickFrom)) || null)
const relationView = computed(() => {
  const r = ui.relation
  if (!r || !family.persons.has(r.a) || !family.persons.has(r.b)) return null
  const result = relate(r.a, r.b, family.relationships)
  return {
    result,
    text: describe(result, r.a, r.b, family.persons, displayName, locale.value),
    chain: result.path.map(id => displayName(family.persons.get(id))),
  }
})
watch(relationView, view => {
  const path = view ? (view.result.path.length ? view.result.path : [ui.relation.a, ui.relation.b]) : []
  // The same people again (an edit elsewhere, a language switch, swapping
  // the two): leave the view where it is
  const same = path.length === ui.relationPath.length && new Set(path).size === path.length &&
    path.every(id => ui.relationPath.includes(id))
  if (!same) ui.relationPath = path
})
// Someone in it was deleted
watch(() => (ui.relation && !relationView.value) || (ui.relationPickFrom && !relationPickPerson.value),
  gone => { if (gone) ui.clearRelation() })

function onNavigate(personId) {
  // Choosing the second person for "How are we related?" from search
  if (ui.relationPickFrom && personId !== ui.relationPickFrom) {
    ui.setRelation(ui.relationPickFrom, personId)
    return
  }
  // Someone outside the focused family: show everyone again
  if (ui.focusPersonId && !ui.focusAdded.has(personId) &&
      !familyOf(ui.focusPersonId, family.relationships, ui.focusDepth).members.has(personId)) {
    ui.clearFocus()
  }
  treeCanvasRef.value?.panToPerson(personId)
}

function onPersonAdded(personId) {
  ui.keepInFocus(personId)
  treeCanvasRef.value?.panToPerson(personId)
}

// "+" buttons while focusing: add a father, mother, partner or child
async function onAddRelative({ role, personId, partnerId }) {
  if (role === 'coupleChild') {
    const child = await family.createAndLink(personId, 'child')
    await family.addRelationship({ type: 'parent-child', personA: partnerId, personB: child.id })
    ui.keepInFocus(child.id)
    ui.openNewPerson(child.id)
    treeCanvasRef.value?.panToPerson(child.id)
  } else {
    await addAndLink(personId, role)
  }
}
onMounted(() => engineEvents.on('add-relative', onAddRelative))
onUnmounted(() => engineEvents.off('add-relative', onAddRelative))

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
    case 'focus':
      ui.setFocus(personId)
      break
    case 'relate': {
      const selected = ui.selectedPersonIds
      if (selected.size === 2 && selected.has(personId)) {
        const other = [...selected].find(id => id !== personId)
        ui.setRelation(other, personId)
      } else {
        ui.startRelationPick(personId)
      }
      break
    }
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
      ui.keepInFocus(newPerson.id)
      ui.openNewPerson(newPerson.id)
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
  ui.keepInFocus(newPerson.id)
  if (role === 'father' || role === 'mother') reachInFocus(newPerson.id)
  ui.openNewPerson(newPerson.id)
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
  background: var(--danger-fill);
  color: var(--on-fill);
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

/* Float over the top of the tree, so the tree doesn't move */
.float-bars {
  position: absolute;
  top: 10px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 20;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  max-width: calc(100% - 24px);
  pointer-events: none;
}

.float-bar {
  pointer-events: auto;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 6px 8px 6px 16px;
  border-radius: 999px;
  background: var(--panel-bg);
  border: 1px solid var(--accent);
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.12);
  font-size: 13px;
  white-space: nowrap;
  max-width: 100%;
}

.float-bar span {
  overflow: hidden;
  text-overflow: ellipsis;
}

/* Family bar: − how far back + */
.float-bar .focus-depth {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  overflow: visible;
  flex-shrink: 0;
}
.focus-depth-label {
  color: var(--text-secondary);
  min-width: 0;
}
/* Phones: the name on its own line, the buttons under it */
@media (max-width: 600px) {
  .focus-bar {
    flex-wrap: wrap;
    justify-content: center;
    row-gap: 0;
    border-radius: 14px;
    padding: 6px 8px;
  }
  .focus-bar > span:first-child {
    flex-basis: 100%;
    text-align: center;
    white-space: normal;
  }
}
.bar-icon-btn:disabled,
.bar-icon-btn:disabled:hover {
  opacity: 0.4;
  cursor: default;
  background: transparent;
  color: var(--text-secondary);
}

/* The answer can be a long sentence: it wraps */
.relation-bar {
  border-radius: 14px;
  white-space: normal;
  width: max-content;
  max-width: min(640px, 100%);
  gap: 6px;
}
.relation-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-right: 6px;
}
.relation-text strong {
  font-size: 14px;
  font-weight: 600;
}
.relation-chain {
  font-size: 12px;
  color: var(--text-muted);
}
.bar-icon-btn {
  flex-shrink: 0;
  width: 30px;
  height: 30px;
  border-radius: 8px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 15px;
}
.bar-icon-btn:hover {
  background: var(--bg-tertiary);
  color: var(--text-primary);
}

/* With the details panel open, centred over the tree beside it */
.float-bars.beside-panel {
  left: calc(var(--panel-width) + (100% - var(--panel-width)) / 2);
  max-width: calc(100% - var(--panel-width) - 24px);
}

/* On phones the panel covers the screen */
@media (max-width: 767px) {
  .float-bars.beside-panel {
    display: none;
  }
}
</style>
