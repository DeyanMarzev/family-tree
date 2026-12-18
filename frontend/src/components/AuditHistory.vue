<template>
  <div class="audit-history">
    <button class="audit-toggle" @click="open = !open">
      {{ $t('panel.auditHistory') }}
      <span class="audit-toggle-icon">{{ open ? '▲' : '▼' }}</span>
    </button>
    <div v-if="open" class="audit-table-wrapper">
      <table class="audit-table">
        <thead>
          <tr>
            <th>{{ $t('audit.action') }}</th>
            <th>{{ $t('audit.user') }}</th>
            <th>{{ $t('audit.timestamp') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(entry, i) in entries" :key="i">
            <td>{{ $t(`audit.${entry.action}`) }}</td>
            <td>{{ entry.userId }}</td>
            <td>{{ formatDate(entry.timestamp) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<script setup>
import { ref } from 'vue'

const props = defineProps({
  entries: { type: Array, default: () => [] },
})

const open = ref(false)

function formatDate(ts) {
  if (!ts) return ''
  try {
    return new Date(ts).toLocaleString()
  } catch {
    return ts
  }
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

.audit-table-wrapper {
  overflow-x: auto;
  margin-top: 8px;
}

.audit-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}

.audit-table th,
.audit-table td {
  padding: 6px 8px;
  text-align: left;
  border-bottom: 1px solid var(--border);
  white-space: nowrap;
}

.audit-table th {
  color: var(--text-muted);
  font-weight: 500;
}

.audit-table td {
  color: var(--text-secondary);
}
</style>
