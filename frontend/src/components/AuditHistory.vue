<template>
  <div class="audit-history">
    <button class="audit-toggle" @click="open = !open">
      {{ $t('panel.auditHistory') }}
      <span class="audit-toggle-icon">{{ open ? '▲' : '▼' }}</span>
    </button>
    <div v-if="open" class="audit-body">
      <div v-if="state === 'loading'" class="audit-note">{{ $t('audit.loading') }}</div>
      <div v-else-if="state === 'unsaved'" class="audit-note">{{ $t('audit.notSaved') }}</div>
      <div v-else-if="state === 'error'" class="audit-note audit-error">{{ $t('audit.loadError') }}</div>
      <ul v-else class="audit-list">
        <li v-for="(entry, i) in entries" :key="i" class="audit-entry">
          <div class="audit-meta">
            {{ formatDate(entry.timestamp) }} · {{ entry.userName || $t('audit.unknownUser') }}
          </div>
          <div v-if="entry.action === 'created'" class="audit-change">{{ $t('audit.created') }}</div>
          <div v-else class="audit-change">
            <span class="audit-field">{{ fieldLabel(entry.field) }}</span>
            <span v-if="entry.field === 'notes'" :title="entry.newValue || ''">{{ $t('audit.notesEdited') }}</span>
            <span v-else-if="entry.field === 'photo_url'">{{ $t('audit.photoChanged') }}</span>
            <template v-else>
              <span class="audit-old" :title="entry.oldValue || ''">{{ valueLabel(entry.field, entry.oldValue) }}</span>
              →
              <span class="audit-new" :title="entry.newValue || ''">{{ valueLabel(entry.field, entry.newValue) }}</span>
            </template>
          </div>
        </li>
      </ul>
    </div>
  </div>
</template>

<script setup>
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { formatDate as formatFamilyDate, isValidDate } from '@/utils/dates'
import { api } from '@/services/api'

// person: the person object from the family store. The store replaces it
// after every save, which is what triggers a reload while the list is open.
const props = defineProps({
  person: { type: Object, default: null },
})

const { t, te, locale } = useI18n()
const open = ref(false)
const entries = ref([])
const state = ref('idle')     // idle | loading | ready | unsaved | error
let requestId = 0

async function load() {
  const id = props.person?.id
  if (!id) return
  const mine = ++requestId
  if (state.value !== 'ready') state.value = 'loading'
  try {
    const result = await api.get(`/persons/${id}/history`)
    if (mine !== requestId) return
    entries.value = result
    state.value = 'ready'
  } catch (err) {
    if (mine !== requestId) return
    // A person added in an admin's unsaved draft isn't on the server yet
    state.value = err.status === 404 ? 'unsaved' : 'error'
  }
}

watch(
  [open, () => props.person],
  ([isOpen, person], [, prevPerson]) => {
    if (person?.id !== prevPerson?.id) {
      entries.value = []
      state.value = 'idle'
    }
    if (isOpen) load()
  }
)

// Database column → the label the detail panel uses for that field
const FIELD_LABELS = {
  first_name: 'panel.firstName',
  second_name: 'panel.middleName',
  third_name: 'panel.lastName',
  display_name: 'panel.displayName',
  gender: 'panel.gender',
  dob: 'panel.dob',
  dod: 'panel.dod',
  deceased: 'panel.deceased',
  place_of_birth: 'panel.placeOfBirth',
  current_residence: 'panel.placeOfResidence',
  coordinates_lat: 'audit.latitude',
  coordinates_lng: 'audit.longitude',
  notes: 'panel.notes',
  photo_url: 'audit.profilePhoto',
  place_of_death: 'panel.placeOfDeath',
  birth_source: 'panel.birthSource',
  death_source: 'panel.deathSource',
  event: 'events.historyLabel',
}

function fieldLabel(field) {
  return FIELD_LABELS[field] ? t(FIELD_LABELS[field]) : field
}

function valueLabel(field, value) {
  if (value === null || value === undefined || value === '') return '—'
  if (field === 'gender') return t(`gender.${value}`)
  if (field === 'deceased') return value === '1' || value === 'True' ? t('audit.yes') : t('audit.no')
  if (field === 'event') {
    // "burial · ABT 1990 · Sofia": translate the type and the date
    const [type, ...rest] = value.split(' · ')
    const parts = rest.map(p => (isValidDate(p) && /\d{4}/.test(p) ? formatFamilyDate(p, t, locale.value) : p))
    return [te(`events.types.${type}`) ? t(`events.types.${type}`) : type, ...parts].join(' · ')
  }
  if ((field === 'dob' || field === 'dod') && isValidDate(value)) return formatFamilyDate(value, t, locale.value)
  return value
}

function formatDate(ts) {
  if (!ts) return ''
  // Old rows from SQLite's datetime('now') have no timezone: they are UTC
  const iso = /[zZ]|[+-]\d\d:\d\d$/.test(ts) ? ts : ts.replace(' ', 'T') + 'Z'
  const d = new Date(iso)
  return isNaN(d) ? ts : d.toLocaleString()
}
</script>

<style scoped>
.audit-history {
  margin-top: 8px;
}

.audit-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--text-muted);
  padding: 6px 0;
  border: none;
  background: transparent;
  cursor: pointer;
}

.audit-toggle:hover {
  color: var(--text-primary);
}

.audit-toggle-icon {
  font-size: 10px;
}

.audit-body {
  margin-top: 8px;
}

.audit-note {
  font-size: 12px;
  color: var(--text-muted);
}

.audit-error {
  color: var(--danger, #ef4444);
}

.audit-list {
  list-style: none;
  margin: 0;
  padding: 0;
}

.audit-entry {
  padding: 6px 0;
  border-bottom: 1px solid var(--border);
  font-size: 12px;
}

.audit-meta {
  color: var(--text-muted);
  font-size: 11px;
  margin-bottom: 2px;
}

.audit-change {
  color: var(--text-secondary);
  overflow-wrap: anywhere;
}

.audit-field {
  font-weight: 600;
  margin-right: 4px;
}

.audit-field::after {
  content: ':';
}

.audit-old {
  text-decoration: line-through;
  opacity: 0.7;
}
</style>
