<template>
  <div class="event-list">
    <div v-if="!events.length && !form" class="events-empty">{{ $t('events.none') }}</div>

    <template v-for="ev in events" :key="ev.id">
      <div v-if="form?.id !== ev.id" class="event-item">
        <div class="event-main">
          <span class="event-type">{{ typeLabel(ev.type) }}</span>
          <span v-if="ev.date"> · {{ formatDate(ev.date, t, locale) }}</span>
          <span v-if="ev.place"> · {{ ev.place }}</span>
          <span v-if="canEdit" class="event-buttons">
            <button class="event-btn" :title="$t('events.edit')" @click="startEdit(ev)">✎</button>
            <button class="event-btn" :title="$t('events.delete')" @click="remove(ev)">×</button>
          </span>
        </div>
        <div v-if="ev.note" class="event-note">{{ ev.note }}</div>
        <div v-if="ev.source" class="event-source">{{ $t('sources.shortLabel', { source: ev.source }) }}</div>
      </div>
      <EventForm v-else />
    </template>

    <EventForm v-if="form && !form.id" />

    <button v-if="canEdit && !form" class="btn btn-ghost btn-sm" @click="startAdd">+ {{ $t('events.add') }}</button>
    <div v-if="error && !form" class="event-error">{{ error }}</div>
  </div>
</template>

<script setup>
import { ref, computed, watch, h } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAuthStore } from '@/stores/auth'
import { useFamilyStore } from '@/stores/family'
import { useChangesStore } from '@/stores/changes'
import { useUiStore } from '@/stores/ui'
import { formatDate } from '@/utils/dates'
import DateInput from './DateInput.vue'

const props = defineProps({
  person: { type: Object, required: true },
  canEdit: Boolean,
})

const { t, locale } = useI18n()
const auth = useAuthStore()
const family = useFamilyStore()
const ui = useUiStore()

const TYPES = ['moved', 'burial', 'baptism', 'adoption', 'military', 'education', 'work', 'other']

const events = computed(() => props.person.events || [])
const form = ref(null)          // { id?, type, date, place, note, source } while adding/editing
const dateInvalid = ref(false)
const busy = ref(false)
const error = ref('')
let baseline = null

// Another person's panel: close the form
watch(() => props.person.id, () => { form.value = null; error.value = '' })

function typeLabel(type) {
  return t(`events.types.${type}`)
}

function startAdd() {
  baseline = null
  form.value = { type: 'moved', date: null, place: '', note: '', source: '' }
  dateInvalid.value = false
  error.value = ''
}

function startEdit(ev) {
  baseline = { ...ev }
  form.value = { ...ev }
  dateInvalid.value = false
  error.value = ''
}

async function apply() {
  error.value = ''
  busy.value = true
  try {
    if (form.value.id) {
      await family.updateEvent(form.value.id, { ...form.value }, baseline)
    } else {
      await family.addEvent({ ...form.value, personId: props.person.id })
    }
    form.value = null
  } catch (err) {
    if (err.status === 412) {
      // Someone else changed this event: show theirs, applying again replaces it
      try { await useChangesStore().refreshFromServer() } catch { /* message below */ }
      const fresh = family.findEvent(form.value.id)?.event
      if (fresh) baseline = { ...fresh }
      error.value = t('events.changedMeanwhile')
      return
    }
    error.value = err.message
  } finally {
    busy.value = false
  }
}

function remove(ev) {
  ui.showConfirm(t('events.confirmDelete', { event: typeLabel(ev.type) }), async () => {
    try {
      await family.deleteEvent(ev.id)
    } catch (err) {
      error.value = err.message
    }
  })
}

// The add/edit form, rendered in place of the event being edited
function EventForm() {
  const f = form.value
  const field = (label, child) => h('label', { class: 'event-field' }, [label, child])
  return h('div', { class: 'event-form' }, [
    field(t('events.type'), h('select', {
      value: f.type,
      onChange: e => { f.type = e.target.value },
    }, TYPES.map(type => h('option', { value: type, selected: type === f.type }, typeLabel(type))))),
    h('div', { class: 'event-field' }, [
      t('events.date'),
      h(DateInput, {
        modelValue: f.date || '',
        'onUpdate:modelValue': v => { f.date = v },
        onInvalid: v => { dateInvalid.value = v },
      }),
    ]),
    field(t('events.place'), h('input', { value: f.place, onInput: e => { f.place = e.target.value } })),
    field(t('events.note'), h('input', { value: f.note, onInput: e => { f.note = e.target.value } })),
    field(t('sources.source'), h('input', {
      value: f.source,
      placeholder: t('sources.placeholder'),
      onInput: e => { f.source = e.target.value },
    })),
    error.value ? h('div', { class: 'event-error' }, error.value) : null,
    h('div', { class: 'event-form-buttons' }, [
      h('button', {
        class: 'btn btn-primary btn-sm',
        disabled: busy.value || dateInvalid.value,
        onClick: apply,
      }, auth.isAdmin ? t('panel.apply') : t('panel.save')),
      h('button', {
        class: 'btn btn-ghost btn-sm',
        disabled: busy.value,
        onClick: () => { form.value = null; error.value = '' },
      }, t('admin.cancel')),
    ]),
  ])
}
</script>

<style scoped>
.event-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 13px;
}

.events-empty {
  color: var(--text-muted);
  font-size: 12px;
}

.event-item {
  padding: 4px 0;
  border-bottom: 1px solid var(--border);
}

.event-type {
  font-weight: 600;
}

.event-buttons {
  float: right;
}

.event-btn {
  border: none;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  padding: 0 4px;
  font-size: 13px;
}

.event-btn:hover {
  color: var(--text-primary);
}

.event-note,
.event-source {
  font-size: 12px;
  color: var(--text-secondary);
  overflow-wrap: anywhere;
}

.event-source {
  font-style: italic;
}

.event-list :deep(.event-form) {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
}

.event-list :deep(.event-field) {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 11px;
  color: var(--text-muted);
}

.event-list :deep(.event-form-buttons) {
  display: flex;
  gap: 6px;
}

.event-list :deep(.event-error),
.event-error {
  color: var(--danger, #ef4444);
  font-size: 12px;
}

.btn-sm {
  padding: 3px 8px;
  font-size: 12px;
  align-self: flex-start;
}
</style>
