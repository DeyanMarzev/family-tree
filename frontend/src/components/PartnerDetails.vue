<template>
  <div class="partner-details">
    <template v-if="!editing">
      <span v-if="summary" class="partner-summary">{{ summary }}</span>
      <button
        v-if="canEdit"
        class="partner-edit-btn"
        :title="$t('partner.editHint')"
        @click="startEdit"
      >✎ {{ summary ? '' : $t('partner.addDetails') }}</button>
    </template>

    <div v-else class="partner-form">
      <label>
        {{ $t('partner.status') }}
        <select v-model="form.status">
          <option value="">{{ $t('partner.statusNotSet') }}</option>
          <option value="current">{{ $t('partner.statusCurrent') }}</option>
          <option value="past">{{ $t('partner.statusPast') }}</option>
          <option value="unknown">{{ $t('partner.statusUnknown') }}</option>
        </select>
      </label>
      <label>
        {{ $t('partner.marriageDate') }}
        <input type="date" v-model="form.startDate" />
      </label>
      <label>
        {{ $t('partner.endDate') }}
        <input type="date" v-model="form.endDate" />
      </label>
      <div v-if="error" class="partner-error">{{ error }}</div>
      <div class="partner-form-buttons">
        <button class="btn btn-primary btn-sm" :disabled="busy" @click="apply">
          {{ auth.isAdmin ? $t('panel.apply') : $t('panel.save') }}
        </button>
        <button class="btn btn-ghost btn-sm" :disabled="busy" @click="editing = false">
          {{ $t('admin.cancel') }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAuthStore } from '@/stores/auth'
import { useFamilyStore } from '@/stores/family'
import { useChangesStore } from '@/stores/changes'

const props = defineProps({
  rel: { type: Object, required: true },   // partner relationship from the family store
  canEdit: Boolean,
})

const { t } = useI18n()
const auth = useAuthStore()
const family = useFamilyStore()

const editing = ref(false)
const busy = ref(false)
const error = ref('')
const form = ref({ status: '', startDate: '', endDate: '' })
// The link as it was when the form opened (see family.updateRelationship)
let baseline = null

// Switching to another person's panel closes the form
watch(() => props.rel.id, () => { editing.value = false })

const STATUS_KEYS = { current: 'partner.statusCurrent', past: 'partner.statusPast', unknown: 'partner.statusUnknown' }

const summary = computed(() => {
  const parts = []
  if (props.rel.status && STATUS_KEYS[props.rel.status]) parts.push(t(STATUS_KEYS[props.rel.status]))
  if (props.rel.startDate) parts.push(t('partner.marriedOn', { date: props.rel.startDate }))
  if (props.rel.endDate) parts.push(t('partner.endedOn', { date: props.rel.endDate }))
  return parts.join(' · ')
})

function startEdit() {
  baseline = { ...props.rel }
  form.value = {
    status: props.rel.status || '',
    startDate: props.rel.startDate || '',
    endDate: props.rel.endDate || '',
  }
  error.value = ''
  editing.value = true
}

async function apply() {
  error.value = ''
  if (form.value.startDate && form.value.endDate && form.value.endDate < form.value.startDate) {
    error.value = t('partner.endBeforeStart')
    return
  }
  busy.value = true
  try {
    await family.updateRelationship(props.rel.id, { ...form.value }, baseline)
    editing.value = false
  } catch (err) {
    if (err.status === 412) {
      // Someone else changed this link: show their version; applying again
      // replaces it with this form's values
      try { await useChangesStore().refreshFromServer() } catch { /* message below still helps */ }
      const fresh = family.relationships.find(r => r.id === props.rel.id)
      if (fresh) baseline = { ...fresh }
      error.value = t('conflicts.linkChanged', { summary: summary.value || '—' })
      return
    }
    error.value = err.message
  } finally {
    busy.value = false
  }
}
</script>

<style scoped>
.partner-details {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin: 0 0 4px 10px;
  font-size: 12px;
  color: var(--text-secondary);
}

.partner-edit-btn {
  border: none;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  font-size: 12px;
  padding: 2px 4px;
  border-radius: 4px;
}

.partner-edit-btn:hover {
  background: var(--bg-tertiary);
  color: var(--text-primary);
}

.partner-form {
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 100%;
  padding: 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
}

.partner-form label {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 11px;
  color: var(--text-muted);
}

.partner-form-buttons {
  display: flex;
  gap: 6px;
}

.partner-error {
  color: var(--danger, #ef4444);
}

.btn-sm {
  padding: 3px 8px;
  font-size: 12px;
}
</style>
