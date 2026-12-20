<template>
  <Teleport to="body">
    <div v-if="ui.linkPersonModal.visible" class="modal-overlay" @click.self="close">
      <div class="modal-card">
        <h3 class="modal-title">{{ $t('linkModal.title') }}</h3>

        <input
          type="text"
          class="link-search-input"
          :placeholder="$t('linkModal.searchPlaceholder')"
          v-model="rawQuery"
          @input="onInput"
          autofocus
        />

        <div class="link-results">
          <div v-if="results.length === 0 && rawQuery" class="link-no-results">
            {{ $t('linkModal.noResults') }}
          </div>
          <button
            v-for="person in results"
            :key="person.id"
            class="link-result"
            @click="select(person)"
          >
            <span class="result-name">{{ getDisplayName(person) }}</span>
            <span class="result-years">{{ getYears(person) }}</span>
          </button>
        </div>

        <div class="modal-actions">
          <button class="btn btn-secondary" @click="close">{{ $t('linkModal.cancel') }}</button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup>
import { ref } from 'vue'
import { useUiStore } from '@/stores/ui'
import { shortYear } from '@/utils/dates'
import { noName } from '@/utils/noName'
import { useSearch } from '@/composables/useSearch'

const emit = defineEmits(['select'])

const ui = useUiStore()
const { results, setQuery } = useSearch()
const rawQuery = ref('')

function onInput() {
  setQuery(rawQuery.value)
}

function select(person) {
  emit('select', person.id)
  close()
}

function close() {
  rawQuery.value = ''
  setQuery('')
  ui.closeLinkPersonModal()
}

function getDisplayName(person) {
  return person.displayName || [person.firstName, person.secondName, person.thirdName].filter(Boolean).join(' ') || noName()
}

function getYears(person) {
  const born = shortYear(person.dob) || '?'
  const died = person.deceased ? shortYear(person.dod) : ''
  return died ? `${born}–${died}` : `*${born}`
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
  padding: 24px;
  width: 400px;
  max-width: 90vw;
  box-shadow: var(--panel-shadow);
}

.modal-title {
  font-size: 16px;
  font-weight: 600;
  margin-bottom: 16px;
}

.link-search-input {
  margin-bottom: 12px;
}

.link-results {
  max-height: 240px;
  overflow-y: auto;
  margin-bottom: 16px;
  border: 1px solid var(--border);
  border-radius: 8px;
  overflow: hidden;
}

.link-no-results {
  padding: 12px 14px;
  color: var(--text-muted);
  font-size: 13px;
}

.link-result {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  padding: 9px 14px;
  font-size: 13px;
  text-align: left;
  background: transparent;
  color: var(--text-primary);
  border: none;
  border-bottom: 1px solid var(--border);
  cursor: pointer;
  transition: background 0.1s;
}

.link-result:last-child {
  border-bottom: none;
}

.link-result:hover {
  background: var(--bg-tertiary);
}

.result-years {
  font-size: 12px;
  color: var(--text-muted);
}

.modal-actions {
  display: flex;
  justify-content: flex-end;
}
</style>
