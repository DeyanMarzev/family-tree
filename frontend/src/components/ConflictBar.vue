<template>
  <div v-if="changes.conflicts.length" class="conflict-bar" role="alert">
    <div class="conflict-intro">{{ $t('conflicts.intro') }}</div>
    <div v-for="c in changes.conflicts" :key="c.kind + c.id" class="conflict-item">
      <div class="conflict-text">
        <strong>{{ subject(c) }}</strong>
        <span v-for="f in c.fields" :key="f.field" class="conflict-field">
          {{ apiFieldLabel(t, f.field) }}:
          {{ $t('conflicts.theirs') }} <em>{{ apiValueLabel(t, f.field, f.theirs) }}</em>,
          {{ $t('conflicts.mine') }} <em>{{ apiValueLabel(t, f.field, f.mine) }}</em>
        </span>
      </div>
      <div class="conflict-buttons">
        <button class="btn btn-primary btn-sm" @click="changes.resolveConflict(c, 'mine')">{{ $t('conflicts.keepMine') }}</button>
        <button class="btn btn-ghost btn-sm" @click="changes.resolveConflict(c, 'theirs')">{{ $t('conflicts.useTheirs') }}</button>
      </div>
    </div>
  </div>
</template>

<script setup>
import { useI18n } from 'vue-i18n'
import { useChangesStore } from '@/stores/changes'
import { useFamilyStore } from '@/stores/family'
import { apiFieldLabel, apiValueLabel } from '@/utils/fieldLabels'

const { t } = useI18n()
const changes = useChangesStore()
const family = useFamilyStore()

function personName(id) {
  const p = family.persons.get(id)
  if (!p) return t('conflicts.unknownPerson')
  return p.displayName || [p.firstName, p.thirdName].filter(Boolean).join(' ') || t('conflicts.unknownPerson')
}

function subject(c) {
  if (c.kind === 'person') return personName(c.id)
  if (c.kind === 'event') {
    const found = family.findEvent(c.id)
    return found
      ? t('conflicts.event', { type: t(`events.types.${found.event.type}`), name: personName(found.person.id) })
      : t('conflicts.unknownPerson')
  }
  const rel = family.relationships.find(r => r.id === c.id)
  return rel ? t('conflicts.link', { a: personName(rel.personA), b: personName(rel.personB) }) : t('conflicts.unknownPerson')
}
</script>

<style scoped>
.conflict-bar {
  padding: 10px 16px;
  background: rgba(245, 158, 11, 0.12);
  border-bottom: 1px solid rgba(245, 158, 11, 0.4);
  font-size: 13px;
  color: var(--text-primary);
  max-height: 40vh;
  overflow-y: auto;
}

.conflict-intro {
  font-weight: 600;
  margin-bottom: 6px;
}

.conflict-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 6px 0;
  border-top: 1px solid rgba(245, 158, 11, 0.25);
}

.conflict-text {
  flex: 1;
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  overflow-wrap: anywhere;
}

.conflict-buttons {
  display: flex;
  gap: 6px;
  flex-shrink: 0;
}

.btn-sm {
  padding: 3px 8px;
  font-size: 12px;
}
</style>
