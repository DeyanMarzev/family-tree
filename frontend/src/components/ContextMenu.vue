<template>
  <Teleport to="body">
    <div
      v-if="ui.contextMenu.visible"
      class="context-menu"
      :style="{ left: shown.x + 'px', top: shown.y + 'px' }"
      ref="menuRef"
    >
      <template v-if="personId">
        <!-- Card context menu -->
        <button class="ctx-item" @click="action('edit')">
          ✏️ {{ $t('contextMenu.editPerson') }}
        </button>
        <button class="ctx-item" @click="action('focus')">
          👪 {{ $t('focus.showOnly') }}
        </button>
        <button class="ctx-item" @click="action('relate')">
          🔗 {{ pairSelected ? $t('relation.menuPair') : $t('relation.menu') }}
        </button>
        <template v-if="auth.canEdit">
          <button class="ctx-item" @click="action('addFather')">
            👨 {{ $t('contextMenu.addFather') }}
          </button>
          <button class="ctx-item" @click="action('addMother')">
            👩 {{ $t('contextMenu.addMother') }}
          </button>
          <button class="ctx-item" @click="action('addChild')">
            🧒 {{ $t('contextMenu.addChild') }}
          </button>
          <button class="ctx-item" @click="action('addPartner')">
            💑 {{ $t('contextMenu.addPartner') }}
          </button>
          <div class="ctx-divider"></div>
          <button class="ctx-item" @click="action('linkAsParent')">
            🔗 {{ $t('contextMenu.linkAsParent') }}
          </button>
          <button class="ctx-item" @click="action('linkAsChild')">
            🔗 {{ $t('contextMenu.linkAsChild') }}
          </button>
          <button class="ctx-item" @click="action('linkAsPartner')">
            🔗 {{ $t('contextMenu.linkAsPartner') }}
          </button>
          <div class="ctx-divider"></div>
          <button class="ctx-item" @click="action('toggleCollapse')">
            {{ isCollapsed ? '▶' : '▼' }}
            {{ isCollapsed ? $t('contextMenu.expand') : $t('contextMenu.collapse') }}
          </button>
          <div class="ctx-divider"></div>
          <button class="ctx-item" @click="action('resetPosition')">
            ↺ {{ $t('contextMenu.resetPosition') }}
          </button>
          <button class="ctx-item" @click="action('resetBranch')">
            ↺ {{ $t('contextMenu.resetBranch') }}
          </button>
          <template v-if="auth.isAdmin">
            <div class="ctx-divider"></div>
            <button class="ctx-item ctx-danger" @click="action('delete')">
              🗑️ {{ $t('contextMenu.deletePerson') }}
            </button>
          </template>
        </template>
        <template v-else>
          <button class="ctx-item" @click="action('toggleCollapse')">
            {{ isCollapsed ? '▶' : '▼' }}
            {{ isCollapsed ? $t('contextMenu.expand') : $t('contextMenu.collapse') }}
          </button>
        </template>
      </template>
      <template v-else>
        <!-- Empty canvas context menu -->
        <template v-if="auth.canEdit">
          <button class="ctx-item" @click="action('addPersonHere')">
            ➕ {{ $t('contextMenu.addPersonHere') }}
          </button>
        </template>
      </template>
    </div>
  </Teleport>
</template>

<script setup>
import { computed, ref, watch, nextTick, onMounted, onUnmounted } from 'vue'
import { useUiStore } from '@/stores/ui'
import { useAuthStore } from '@/stores/auth'
import { useLayoutStore } from '@/stores/layout'

const emit = defineEmits(['action'])

const ui = useUiStore()
const auth = useAuthStore()
const layout = useLayoutStore()
const menuRef = ref(null)

const personId = computed(() => ui.contextMenu.personId)

// Where the menu is drawn: at the click, but moved up or left when it would
// run off the screen. (The click point itself is still what actions get.)
const shown = ref({ x: 0, y: 0 })
watch(() => [ui.contextMenu.visible, ui.contextMenu.x, ui.contextMenu.y], async () => {
  shown.value = { x: ui.contextMenu.x, y: ui.contextMenu.y }
  if (!ui.contextMenu.visible) return
  await nextTick()
  const el = menuRef.value
  if (!el) return
  const margin = 8
  shown.value = {
    x: Math.max(margin, Math.min(ui.contextMenu.x, window.innerWidth - el.offsetWidth - margin)),
    y: Math.max(margin, Math.min(ui.contextMenu.y, window.innerHeight - el.offsetHeight - margin)),
  }
}, { immediate: true })

// Two cards selected and one of them right-clicked: ask about those two
const pairSelected = computed(() =>
  ui.selectedPersonIds.size === 2 && ui.selectedPersonIds.has(personId.value))

const isCollapsed = computed(() => {
  if (!personId.value) return false
  return layout.isCollapsed(ui.currentUserId, personId.value)
})

function action(type) {
  emit('action', { type, personId: personId.value, x: ui.contextMenu.x, y: ui.contextMenu.y })
  ui.hideContextMenu()
}

function onDocClick(e) {
  if (menuRef.value && !menuRef.value.contains(e.target)) {
    ui.hideContextMenu()
  }
}

// pointerdown (not mousedown) so a tap elsewhere closes it on touch screens,
// and lifting the finger after a long-press doesn't.
onMounted(() => document.addEventListener('pointerdown', onDocClick, true))
onUnmounted(() => document.removeEventListener('pointerdown', onDocClick, true))
</script>

<style scoped>
.context-menu {
  position: fixed;
  background: var(--context-menu-bg);
  border: 1px solid var(--border);
  border-radius: 10px;
  box-shadow: var(--context-menu-shadow);
  z-index: 500;
  min-width: 180px;
  /* Its own width, not squeezed against the screen edge (it is moved back
     on screen after measuring) */
  width: max-content;
  max-width: calc(100vw - 16px);
  max-height: calc(100vh - 16px);
  overflow-y: auto;
  padding: 4px;
}

.ctx-item {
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
  transition: background 0.1s;
}

.ctx-item:hover {
  background: var(--bg-tertiary);
}

.ctx-item.ctx-danger {
  color: var(--danger);
}

.ctx-item.ctx-danger:hover {
  background: rgba(239,68,68,0.08);
}

.ctx-divider {
  height: 1px;
  background: var(--border);
  margin: 4px 0;
}

/* Finger-sized rows on touch screens */
@media (pointer: coarse) {
  .ctx-item {
    padding: 11px 14px;
    font-size: 15px;
  }
}
</style>
