<template>
  <div class="date-input">
    <select v-model="qual" class="date-qual" :aria-label="$t('dates.precision')" @change="emitValue">
      <option value="">{{ $t('dates.exact') }}</option>
      <option value="ABT">{{ $t('dates.about') }}</option>
      <option value="BEF">{{ $t('dates.before') }}</option>
      <option value="AFT">{{ $t('dates.after') }}</option>
    </select>
    <input
      v-model="day"
      class="date-day"
      inputmode="numeric"
      maxlength="2"
      :placeholder="$t('dates.day')"
      :aria-label="$t('dates.day')"
      @input="emitValue"
    />
    <select v-model="month" class="date-month" :aria-label="$t('dates.month')" @change="emitValue">
      <option value="">{{ $t('dates.month') }}</option>
      <option v-for="m in 12" :key="m" :value="String(m)">{{ monthName(m) }}</option>
    </select>
    <input
      v-model="year"
      class="date-year"
      inputmode="numeric"
      maxlength="4"
      :placeholder="$t('dates.year')"
      :aria-label="$t('dates.year')"
      @input="emitValue"
    />
  </div>
  <div v-if="invalid" class="field-error">{{ $t('dates.invalid') }}</div>
</template>

<script setup>
// One family-tree date: about/before/after + optional day and month + year.
// v-model is the stored string ("ABT 1952-03"); while the fields don't make a
// valid date the component emits "invalid" = true and keeps the last value.
import { ref, computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { parseDate, buildDate } from '@/utils/dates'

const props = defineProps({ modelValue: { type: String, default: '' } })
const emit = defineEmits(['update:modelValue', 'invalid'])
const { locale } = useI18n()

const qual = ref('')
const day = ref('')
const month = ref('')
const year = ref('')

function load(value) {
  const p = parseDate(value)
  qual.value = p?.qual || ''
  year.value = p ? String(p.year).padStart(4, '0') : ''
  month.value = p?.month ? String(p.month) : ''
  day.value = p?.day ? String(p.day) : ''
}

const built = computed(() => buildDate({
  qual: qual.value, year: year.value.trim(), month: month.value, day: day.value.trim(),
}))
const invalid = computed(() => built.value === null)

// Load a value from outside (another person, a refresh), but not our own
// echo: the fields already show it, and reloading would reformat typing
watch(() => props.modelValue, v => {
  if (built.value !== null && (v || '') === built.value) return
  load(v)
}, { immediate: true })

watch(invalid, v => emit('invalid', v), { immediate: true })

function emitValue() {
  if (built.value === null) return
  emit('update:modelValue', built.value || null)
}

function monthName(m) {
  // "long" because some languages (Bulgarian) give "03" for the short form
  return new Date(Date.UTC(2000, m - 1, 1)).toLocaleDateString(locale.value, { month: 'long', timeZone: 'UTC' })
}
</script>

<style scoped>
.date-input {
  display: flex;
  gap: 4px;
}

.date-input select,
.date-input input {
  min-width: 0;
  padding-left: 6px;
  padding-right: 4px;
}

.date-qual { flex: 1.3; }
.date-day { flex: 0.7; text-align: center; }
.date-month { flex: 1.2; }
.date-year { flex: 1; text-align: center; }
</style>
