<template>
  <div class="detail-field">
    <label>{{ label }}</label>
    <template v-if="canEdit && !readonly">
      <template v-if="type === 'textarea'">
        <textarea
          :value="modelValue"
          :rows="rows || 3"
          @input="$emit('update:modelValue', $event.target.value)"
        />
      </template>
      <template v-else-if="type === 'select'">
        <select
          :value="modelValue"
          @change="$emit('update:modelValue', $event.target.value)"
        >
          <option v-for="opt in options" :key="opt.value" :value="opt.value">
            {{ opt.label }}
          </option>
        </select>
      </template>
      <template v-else-if="type === 'checkbox'">
        <label class="checkbox-label">
          <input
            type="checkbox"
            :checked="modelValue"
            @change="$emit('update:modelValue', $event.target.checked)"
            style="width:auto"
          />
          {{ checkboxLabel }}
        </label>
      </template>
      <template v-else>
        <input
          :type="type || 'text'"
          :value="modelValue"
          @input="$emit('update:modelValue', $event.target.value)"
        />
      </template>
    </template>
    <template v-else>
      <div class="field-value">{{ displayValue }}</div>
    </template>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

const props = defineProps({
  label: String,
  modelValue: [String, Boolean, Number],
  type: { type: String, default: 'text' },
  canEdit: Boolean,
  readonly: Boolean,
  options: Array,
  rows: Number,
  checkboxLabel: String,
})

defineEmits(['update:modelValue'])

const { t } = useI18n()

const displayValue = computed(() => {
  if (props.modelValue === null || props.modelValue === undefined || props.modelValue === '') {
    return t('panel.noValue')
  }
  if (props.type === 'checkbox') {
    return props.modelValue ? '✓' : '✗'
  }
  return String(props.modelValue)
})
</script>

<style scoped>
.checkbox-label {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  font-size: 14px;
  color: var(--text-primary);
}
</style>
