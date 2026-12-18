<template>
  <Teleport to="body">
    <div v-if="ui.confirmDialog.visible" class="modal-overlay" @click.self="handleNo">
      <div class="modal-card">
        <h3 class="modal-title">{{ $t('confirm.title') }}</h3>
        <p class="modal-message">{{ confirmMessage }}</p>
        <div class="modal-actions">
          <button class="btn btn-secondary" @click="handleNo">{{ $t('confirm.no') }}</button>
          <button class="btn btn-primary" @click="handleYes">{{ $t('confirm.yes') }}</button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useUiStore } from '@/stores/ui'

const ui = useUiStore()
const { t } = useI18n()

const confirmMessage = computed(() => {
  const msg = ui.confirmDialog.message
  if (!msg) return ''
  // Allow passing a translation key or a raw message
  const key = `confirm.${msg}Message`
  const translated = t(key)
  return translated !== key ? translated : msg
})

async function handleYes() {
  const callback = ui.confirmDialog.onConfirm
  ui.hideConfirm()  // close immediately so it never gets stuck
  if (callback) {
    try {
      await callback()
    } catch (err) {
      console.error('Confirm action failed:', err.message)
    }
  }
}

function handleNo() {
  const onCancel = ui.confirmDialog.onCancel
  ui.hideConfirm()
  if (onCancel) {
    try { onCancel() } catch (err) { console.error('Cancel callback failed:', err.message) }
  }
}
</script>

<style scoped>
.modal-overlay {
  position: fixed;
  inset: 0;
  background: var(--modal-overlay);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1000;
}

.modal-card {
  background: var(--modal-bg);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 28px;
  width: 360px;
  max-width: 90vw;
  box-shadow: var(--panel-shadow);
}

.modal-title {
  font-size: 16px;
  font-weight: 600;
  margin-bottom: 12px;
}

.modal-message {
  color: var(--text-secondary);
  line-height: 1.5;
  margin-bottom: 24px;
}

.modal-actions {
  display: flex;
  gap: 10px;
  justify-content: flex-end;
}
</style>
