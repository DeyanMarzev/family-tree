<template>
  <div class="app-toolbar">
    <span class="toolbar-logo">🌳 {{ $t('app.title') }}</span>

    <div class="toolbar-divider"></div>

    <!-- Add Person -->
    <button class="toolbar-btn btn-add" @click="addPerson" v-if="auth.canEdit">
      ＋ <span>{{ $t('toolbar.addPerson') }}</span>
    </button>

    <div class="toolbar-divider" v-if="auth.canEdit"></div>

    <!-- Search -->
    <SearchBar @navigate="onNavigate" />

    <div class="toolbar-spacer"></div>

    <!-- Zoom controls -->
    <button class="toolbar-btn" @click="emit('zoomOut')" :title="$t('toolbar.zoomOut')">−</button>
    <span class="zoom-display">{{ zoomPercent }}%</span>
    <button class="toolbar-btn" @click="emit('zoomIn')" :title="$t('toolbar.zoomIn')">＋</button>
    <button class="toolbar-btn" @click="emit('fitAll')" :title="$t('toolbar.fitAll')">⊡</button>

    <!-- Lock Position toggle (on = cards locked; off = arrange mode) + undo/redo (admins and editors) -->
    <template v-if="auth.canEdit">
      <div class="toolbar-divider"></div>
      <button
        class="toolbar-btn"
        :class="{ active: !ui.arrangeMode }"
        @click="ui.toggleArrangeMode()"
        :title="$t('toolbar.lockPositionHint')"
      >
        {{ ui.arrangeMode ? '🔓' : '🔒' }} <span>{{ $t('toolbar.lockPosition') }}</span>
      </button>
      <template v-if="ui.arrangeMode">
        <button class="toolbar-btn" :disabled="!layout.canUndo" @click="layout.undo()" :title="$t('toolbar.undo')">↶</button>
        <button class="toolbar-btn" :disabled="!layout.canRedo" @click="layout.redo()" :title="$t('toolbar.redo')">↷</button>
      </template>
    </template>

    <!-- Save / Discard the admin's staged changes -->
    <template v-if="auth.isAdmin">
      <div class="toolbar-divider"></div>
      <button
        class="toolbar-btn btn-save"
        :class="{ dirty: changes.isDirty }"
        :disabled="!changes.isDirty || changes.saving || changes.conflicts.length > 0"
        @click="changes.save()"
        :title="changes.conflicts.length ? $t('conflicts.saveBlocked') : $t('toolbar.saveHint')"
      >
        💾 <span>{{ changes.saving ? $t('toolbar.saving') : $t('toolbar.save') }}</span>
        <span v-if="changes.isDirty && !changes.saving">({{ changes.count }})</span>
      </button>
      <button
        v-if="changes.isDirty"
        class="toolbar-btn"
        :disabled="changes.saving"
        @click="changes.discard()"
        :title="$t('toolbar.discardHint')"
      >
        ✕ <span>{{ $t('toolbar.discard') }}</span>
      </button>
    </template>

    <div class="toolbar-divider"></div>

    <!-- Everything used less often: theme, language, export/import, admin, logout -->
    <div class="toolbar-more" ref="moreRef">
      <button
        class="toolbar-btn"
        :class="{ active: moreOpen }"
        @click="moreOpen = !moreOpen"
        :title="$t('toolbar.more')"
        :aria-expanded="moreOpen"
      >⋯</button>
      <div v-if="moreOpen" class="more-menu" role="menu">
        <div class="more-user">{{ auth.currentUser?.displayName }}</div>
        <button class="more-item" role="menuitem" @click="run(() => ui.toggleTheme())">
          {{ ui.theme === 'light' ? '🌙' : '☀️' }}
          {{ ui.theme === 'light' ? $t('toolbar.darkTheme') : $t('toolbar.lightTheme') }}
        </button>
        <button class="more-item" role="menuitem" @click="run(onLocaleToggle)">
          🌐 {{ ui.locale === 'bg' ? 'English' : 'Български' }}
        </button>
        <div class="more-divider"></div>
        <button class="more-item" role="menuitem" @click="run(() => exportImport.exportData())">
          ↓ {{ $t('toolbar.export') }}
        </button>
        <button v-if="auth.isAdmin" class="more-item" role="menuitem" @click="run(() => exportImport.triggerImportDialog())">
          ↑ {{ $t('toolbar.import') }}
        </button>
        <button v-if="auth.isAdmin" class="more-item" role="menuitem" @click="run(() => emit('openAdmin'))">
          ⚙ {{ $t('toolbar.adminSettings') }}
        </button>
        <div class="more-divider"></div>
        <button class="more-item" role="menuitem" @click="run(logout)">
          ⏻ {{ $t('toolbar.logout') }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { useUiStore } from '@/stores/ui'
import { useAuthStore } from '@/stores/auth'
import { useFamilyStore } from '@/stores/family'
import { useLayoutStore } from '@/stores/layout'
import { useChangesStore } from '@/stores/changes'
import { useExportImport } from '@/composables/useExportImport'
import { getViewportCenter } from '@/canvas/engine.js'
import { CARD_W, CARD_H } from '@/canvas/cardRenderer.js'
import SearchBar from './SearchBar.vue'

const props = defineProps({
  zoomLevel: { type: Number, default: 1 },
})

const emit = defineEmits(['zoomIn', 'zoomOut', 'fitAll', 'navigate', 'personAdded', 'openAdmin'])

const ui = useUiStore()
const auth = useAuthStore()
const family = useFamilyStore()
const layout = useLayoutStore()
const changes = useChangesStore()
const exportImport = useExportImport()
const { locale } = useI18n()

const zoomPercent = computed(() => Math.round(props.zoomLevel * 100))

async function addPerson() {
  const newPerson = await family.createPerson({})
  // Place the new card in the middle of what's currently on screen
  const center = getViewportCenter() || { x: 400 + CARD_W / 2, y: 300 + CARD_H / 2 }
  layout.setPosition(newPerson.id, center.x - CARD_W / 2, center.y - CARD_H / 2)
  ui.openNewPerson(newPerson.id)
  emit('personAdded', newPerson.id)
}

// Unsaved admin changes stay in this browser's draft and are offered back at
// the next login — but confirm first so nobody logs out by accident.
function logout() {
  if (changes.isDirty) ui.showConfirm('unsavedLogout', () => auth.logout())
  else auth.logout()
}

// The "⋯" menu closes after any choice, on a click elsewhere and on Esc.
const moreOpen = ref(false)
const moreRef = ref(null)
function run(action) {
  moreOpen.value = false
  action()
}
function onDocPointer(e) {
  if (moreOpen.value && !moreRef.value?.contains(e.target)) moreOpen.value = false
}
function onKey(e) {
  if (e.key === 'Escape') moreOpen.value = false
}
onMounted(() => {
  document.addEventListener('pointerdown', onDocPointer, true)
  document.addEventListener('keydown', onKey)
})
onUnmounted(() => {
  document.removeEventListener('pointerdown', onDocPointer, true)
  document.removeEventListener('keydown', onKey)
})

function onNavigate(personId) {
  emit('navigate', personId)
}

function onLocaleToggle() {
  const newLocale = ui.locale === 'bg' ? 'en' : 'bg'
  ui.setLocale(newLocale)
  locale.value = newLocale
}
</script>

<style scoped>
.toolbar-more {
  position: relative;
  flex-shrink: 0;
}
.toolbar-more > .toolbar-btn {
  font-size: 18px;
  line-height: 1;
  min-width: 34px;
}
.more-menu {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  min-width: 200px;
  padding: 4px;
  background: var(--context-menu-bg);
  border: 1px solid var(--border);
  border-radius: 10px;
  box-shadow: var(--context-menu-shadow);
  z-index: 500;
}
.more-user {
  padding: 6px 12px 8px;
  font-size: 12px;
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 240px;
}
.more-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 8px 12px;
  font-size: 13px;
  text-align: left;
  background: transparent;
  color: var(--text-primary);
  border: none;
  border-radius: 7px;
  cursor: pointer;
  white-space: nowrap;
}
.more-item:hover {
  background: var(--bg-tertiary);
}
.more-divider {
  height: 1px;
  background: var(--border);
  margin: 4px 0;
}
@media (pointer: coarse) {
  .more-item {
    padding: 11px 14px;
    font-size: 15px;
  }
}
</style>
