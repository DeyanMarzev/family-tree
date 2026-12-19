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
    <button class="toolbar-btn" @click="emit('fitAll')" :title="$t('toolbar.fitAll')">
      <span>⊡</span>
    </button>

    <!-- Automatic rows or the hand-placed layout -->
    <div class="toolbar-divider"></div>
    <button
      class="toolbar-btn"
      @click="ui.toggleLayoutMode()"
      :title="$t('toolbar.layoutHint')"
    >
      {{ ui.layoutMode === 'rows' ? '☰' : '✥' }}
      <span>{{ ui.layoutMode === 'rows' ? $t('toolbar.layoutRows') : $t('toolbar.layoutFree') }}</span>
    </button>

    <!-- Lock Position toggle (on = cards locked; off = arrange mode) + undo/redo (admins, free layout) -->
    <template v-if="auth.isAdmin && ui.layoutMode === 'free'">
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

    <!-- Export / Import -->
    <button class="toolbar-btn" @click="exportImport.exportData()" :title="$t('toolbar.export')">
      ↓ <span>{{ $t('toolbar.export') }}</span>
    </button>
    <button class="toolbar-btn" @click="exportImport.triggerImportDialog()" :title="$t('toolbar.import')" v-if="auth.isAdmin">
      ↑ <span>{{ $t('toolbar.import') }}</span>
    </button>

    <div class="toolbar-divider"></div>

    <!-- Theme toggle -->
    <button class="toolbar-btn" @click="ui.toggleTheme()" :title="$t('toolbar.theme')">
      {{ ui.theme === 'light' ? '🌙' : '☀️' }}
    </button>

    <!-- Language toggle -->
    <button class="toolbar-btn" @click="onLocaleToggle" :title="$t('toolbar.language')">
      {{ ui.locale === 'bg' ? 'EN' : 'БГ' }}
    </button>

    <div class="toolbar-divider"></div>

    <!-- User -->
    <span class="user-badge">{{ auth.currentUser?.displayName }}</span>
    <button class="toolbar-btn" v-if="auth.isAdmin" @click="emit('openAdmin')" :title="$t('toolbar.adminSettings')">
      ⚙
    </button>
    <button class="toolbar-btn" @click="logout" :title="$t('toolbar.logout')">
      ⏻
    </button>
  </div>
</template>

<script setup>
import { computed } from 'vue'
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
  ui.selectPerson(newPerson.id)
  emit('personAdded', newPerson.id)
}

// Unsaved admin changes stay in this browser's draft and are offered back at
// the next login — but confirm first so nobody logs out by accident.
function logout() {
  if (changes.isDirty) ui.showConfirm('unsavedLogout', () => auth.logout())
  else auth.logout()
}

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
.user-badge {
  font-size: 12px;
  color: var(--text-muted);
  white-space: nowrap;
  max-width: 120px;
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
