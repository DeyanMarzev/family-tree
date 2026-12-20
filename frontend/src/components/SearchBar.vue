<template>
  <div class="search-bar" ref="containerRef">
    <input
      ref="inputRef"
      type="text"
      class="search-input"
      :placeholder="$t('search.placeholder')"
      :value="queryDisplay"
      @input="onInput"
      @focus="dropdownOpen = true"
      @keydown.escape="close"
      @keydown.down.prevent="moveDown"
      @keydown.up.prevent="moveUp"
      @keydown.enter.prevent="selectHighlighted"
    />
    <div v-if="dropdownOpen && queryDisplay" class="search-dropdown">
      <div v-if="results.length === 0" class="search-no-results">
        {{ $t('search.noResults') }}
      </div>
      <button
        v-for="(person, i) in results"
        :key="person.id"
        class="search-result"
        :class="{ highlighted: i === highlighted }"
        @mousedown.prevent="selectPerson(person)"
      >
        <span class="result-name">{{ getDisplayName(person) }}</span>
        <span class="result-years">{{ getYears(person) }}</span>
      </button>
      <div v-if="hasMore" class="search-more-hint">
        {{ $t('search.moreResults') }}
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, onMounted, onUnmounted } from 'vue'
import { useSearch } from '@/composables/useSearch'
import { useUiStore } from '@/stores/ui'
import { shortYear } from '@/utils/dates'
import { noName } from '@/utils/noName'

const emit = defineEmits(['navigate'])

const { results, hasMore, setQuery } = useSearch()
const ui = useUiStore()

const queryDisplay = ref('')
const dropdownOpen = ref(false)
const highlighted = ref(-1)
const containerRef = ref(null)

function onInput(e) {
  queryDisplay.value = e.target.value
  setQuery(e.target.value)
  highlighted.value = -1
}

function selectPerson(person) {
  ui.selectPerson(person.id)
  emit('navigate', person.id)
  close()
}

function close() {
  dropdownOpen.value = false
  highlighted.value = -1
}

function moveDown() {
  if (highlighted.value < results.value.length - 1) highlighted.value++
  else highlighted.value = 0
}

function moveUp() {
  if (highlighted.value > 0) highlighted.value--
  else highlighted.value = results.value.length - 1
}

function selectHighlighted() {
  if (highlighted.value >= 0 && results.value[highlighted.value]) {
    selectPerson(results.value[highlighted.value])
  }
}

function getDisplayName(person) {
  return person.displayName || [person.firstName, person.secondName, person.thirdName].filter(Boolean).join(' ') || noName()
}

function getYears(person) {
  const born = shortYear(person.dob) || '?'
  const died = person.deceased ? shortYear(person.dod) : ''
  return died ? `${born}–${died}` : `*${born}`
}

// Close dropdown on outside click
function onDocClick(e) {
  if (containerRef.value && !containerRef.value.contains(e.target)) {
    close()
  }
}
onMounted(() => document.addEventListener('mousedown', onDocClick))
onUnmounted(() => document.removeEventListener('mousedown', onDocClick))
</script>

<style scoped>
.search-bar {
  position: relative;
  flex-shrink: 0;
}

.search-input {
  width: 200px;
  padding: 6px 10px;
  font-size: 13px;
  background: var(--bg-tertiary);
  border: 1px solid var(--input-border);
  border-radius: 7px;
  color: var(--text-primary);
  transition: border-color 0.15s, width 0.2s;
}

.search-input:focus {
  border-color: var(--accent);
  width: 260px;
}

.search-dropdown {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  min-width: 260px;
  background: var(--context-menu-bg);
  border: 1px solid var(--border);
  border-radius: 10px;
  box-shadow: var(--context-menu-shadow);
  z-index: 200;
  overflow: hidden;
  max-height: 300px;
  overflow-y: auto;
}

.search-no-results {
  padding: 12px 16px;
  color: var(--text-muted);
  font-size: 13px;
}

.search-result {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  padding: 9px 14px;
  text-align: left;
  font-size: 13px;
  color: var(--text-primary);
  border: none;
  background: transparent;
  cursor: pointer;
  transition: background 0.1s;
}

.search-result:hover,
.search-result.highlighted {
  background: var(--bg-tertiary);
}

.result-years {
  font-size: 12px;
  color: var(--text-muted);
}

.search-more-hint {
  padding: 6px 14px 8px;
  font-size: 11px;
  color: var(--text-muted);
  border-top: 1px solid var(--border);
}
</style>
