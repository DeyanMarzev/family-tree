<template>
  <Teleport to="body">
    <div
      v-if="ui.contextMenu.visible"
      class="context-menu"
      :style="{ left: ui.contextMenu.x + 'px', top: ui.contextMenu.y + 'px' }"
      ref="menuRef"
    >
      <template v-if="personId">
        <!-- Card context menu -->
        <button class="ctx-item" @click="action('edit')">
          ✏️ {{ $t('contextMenu.editPerson') }}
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
          <template v-if="auth.isAdmin">
            <div class="ctx-divider"></div>
            <button class="ctx-item" @click="action('resetPosition')">
              ↺ {{ $t('contextMenu.resetPosition') }}
            </button>
            <button class="ctx-item" @click="action('resetBranch')">
              ↺ {{ $t('contextMenu.resetBranch') }}
            </button>
          </template>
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
import { computed, ref, onMounted, onUnmounted } from 'vue'
import { useUiStore } from '@/stores/ui'
import { useAuthStore } from '@/stores/auth'
import { useLayoutStore } from '@/stores/layout'
import { useFamilyStore } from '@/stores/family'

const emit = defineEmits(['action'])

const ui = useUiStore()
const auth = useAuthStore()
const layout = useLayoutStore()
const family = useFamilyStore()
const menuRef = ref(null)

const personId = computed(() => ui.contextMenu.personId)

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

onMounted(() => document.addEventListener('mousedown', onDocClick, true))
onUnmounted(() => document.removeEventListener('mousedown', onDocClick, true))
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
  padding: 4px;
  overflow: hidden;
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
</style>
