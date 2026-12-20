<template>
  <button class="person-link" @click="navigate" :title="displayName">
    {{ displayName }}
  </button>
</template>

<script setup>
import { computed } from 'vue'
import { useFamilyStore } from '@/stores/family'
import { useUiStore } from '@/stores/ui'
import { noName } from '@/utils/noName'

const props = defineProps({
  personId: { type: String, required: true },
})

const emit = defineEmits(['navigate'])

const family = useFamilyStore()
const ui = useUiStore()

const person = computed(() => family.persons.get(props.personId))

const displayName = computed(() => {
  if (!person.value) return props.personId
  return person.value.displayName ||
    [person.value.firstName, person.value.secondName, person.value.thirdName].filter(Boolean).join(' ') ||
    noName()
})

function navigate() {
  ui.selectPerson(props.personId)
  emit('navigate', props.personId)
}
</script>
