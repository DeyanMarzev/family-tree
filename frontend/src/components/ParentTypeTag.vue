<template>
  <select
    v-if="canEdit"
    class="parent-type"
    :class="{ 'is-birth': current === 'birth' }"
    :value="current"
    :title="$t('parentTypes.hint')"
    @change="change($event.target.value, $event.target)"
  >
    <option v-for="type in TYPES" :key="type" :value="type">{{ $t(`parentTypes.parent.${type}`) }}</option>
  </select>
  <span v-else-if="current !== 'birth'" class="parent-type-label">({{ $t(`parentTypes.parent.${current}`) }})</span>
</template>

<script setup>
// How a parent is related to the child: birth, adoptive, step or foster.
import { computed } from 'vue'
import { useFamilyStore } from '@/stores/family'

const props = defineProps({
  rel: { type: Object, required: true },   // parent-child link
  canEdit: Boolean,
})
const emit = defineEmits(['error'])
const family = useFamilyStore()

const TYPES = ['birth', 'adoptive', 'step', 'foster']
const current = computed(() => props.rel.parentType || 'birth')

async function change(value, select) {
  try {
    await family.updateRelationship(props.rel.id, { parentType: value })
  } catch (err) {
    select.value = current.value
    emit('error', err.message)
  }
}
</script>

<style scoped>
.parent-type {
  width: auto;
  padding: 1px 4px;
  font-size: 11px;
  border-radius: 4px;
  color: var(--text-secondary);
}

.parent-type.is-birth {
  color: var(--text-muted);
}

.parent-type-label {
  font-size: 11px;
  color: var(--text-muted);
}
</style>
