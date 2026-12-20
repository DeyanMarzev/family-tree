<template>
  <div class="admin-overlay" @click.self="$emit('close')">
    <div class="admin-dialog">
      <div class="admin-header">
        <h2>{{ $t('admin.title') }}</h2>
        <button class="toolbar-btn" @click="$emit('close')" :title="$t('panel.close')">✕</button>
      </div>

      <div class="admin-error" v-if="error">{{ error }}</div>

      <!-- User list -->
      <div class="admin-users">
        <div v-if="loading" class="admin-empty">{{ $t('admin.loading') }}</div>
        <div v-else-if="users.length === 0" class="admin-empty">{{ $t('admin.noUsers') }}</div>

        <div
          v-for="user in users"
          :key="user.id"
          class="admin-user-row"
          :class="{ 'is-editing': editingId === user.id }"
        >
          <!-- User summary line -->
          <div class="admin-user-summary">
            <span class="admin-user-name">{{ user.display_name }}</span>
            <span class="admin-user-login">@{{ user.username }}</span>
            <span class="admin-role-badge" :class="'role-' + user.role">{{ $t('admin.roles.' + user.role) }}</span>
            <div class="admin-user-actions">
              <button
                class="btn btn-secondary btn-sm"
                @click="toggleEdit(user)"
              >{{ editingId === user.id ? $t('admin.cancel') : $t('admin.edit') }}</button>
              <button
                class="btn btn-danger btn-sm"
                @click="deleteUser(user)"
                :disabled="user.id === currentUserId"
                :title="user.id === currentUserId ? $t('admin.cannotDeleteSelf') : ''"
              >{{ $t('admin.delete') }}</button>
            </div>
          </div>

          <!-- Inline edit form -->
          <div class="admin-edit-form" v-if="editingId === user.id">
            <div class="admin-form-row">
              <label>{{ $t('admin.displayName') }}</label>
              <input v-model="editForm.display_name" type="text" class="admin-input" />
            </div>
            <div class="admin-form-row">
              <label>{{ $t('admin.role') }}</label>
              <select v-model="editForm.role" class="admin-input">
                <option value="viewer">{{ $t('admin.roles.viewer') }}</option>
                <option value="editor">{{ $t('admin.roles.editor') }}</option>
                <option value="admin">{{ $t('admin.roles.admin') }}</option>
              </select>
            </div>
            <div class="admin-form-row">
              <label>{{ $t('admin.newPassword') }}</label>
              <input v-model="editForm.password" type="password" class="admin-input" :placeholder="$t('admin.passwordPlaceholder')" autocomplete="new-password" />
            </div>
            <div class="admin-form-actions">
              <button class="btn btn-primary btn-sm" @click="saveEdit(user.id)" :disabled="saving">
                {{ saving ? $t('admin.saving') : $t('admin.save') }}
              </button>
              <button class="btn btn-secondary btn-sm" @click="cancelEdit">{{ $t('admin.cancel') }}</button>
            </div>
          </div>
        </div>
      </div>

      <!-- Add user section -->
      <div class="admin-add-section">
        <button
          class="btn btn-primary"
          v-if="!showAddForm"
          @click="showAddForm = true"
        >＋ {{ $t('admin.addUser') }}</button>

        <div class="admin-add-form" v-else>
          <h3>{{ $t('admin.addUser') }}</h3>
          <div class="admin-form-row">
            <label>{{ $t('admin.username') }}</label>
            <input v-model="addForm.username" type="text" class="admin-input" :placeholder="$t('admin.usernamePlaceholder')" autocomplete="off" />
          </div>
          <div class="admin-form-row">
            <label>{{ $t('admin.displayName') }}</label>
            <input v-model="addForm.display_name" type="text" class="admin-input" />
          </div>
          <div class="admin-form-row">
            <label>{{ $t('admin.role') }}</label>
            <select v-model="addForm.role" class="admin-input">
              <option value="viewer">{{ $t('admin.roles.viewer') }}</option>
              <option value="editor">{{ $t('admin.roles.editor') }}</option>
              <option value="admin">{{ $t('admin.roles.admin') }}</option>
            </select>
          </div>
          <div class="admin-form-row">
            <label>{{ $t('admin.password') }}</label>
            <input v-model="addForm.password" type="password" class="admin-input" autocomplete="new-password" />
          </div>
          <div class="admin-form-actions">
            <button class="btn btn-primary btn-sm" @click="createUser" :disabled="saving">
              {{ saving ? $t('admin.saving') : $t('admin.addUser') }}
            </button>
            <button class="btn btn-secondary btn-sm" @click="cancelAdd">{{ $t('admin.cancel') }}</button>
          </div>
        </div>
      </div>

      <!-- Full backup -->
      <div class="admin-backup-section">
        <div class="admin-backup-text">
          <h3>{{ $t('admin.backup.title') }}</h3>
          <p>{{ $t('admin.backup.hint') }}</p>
        </div>
        <button class="btn btn-secondary" @click="downloadBackup" :disabled="backingUp">
          {{ backingUp ? $t('admin.backup.working') : $t('admin.backup.download') }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAuthStore } from '@/stores/auth'
import { useUiStore } from '@/stores/ui'
import { api } from '@/services/api'

defineEmits(['close'])

const { t } = useI18n()
const auth = useAuthStore()
const ui = useUiStore()
const currentUserId = computed(() => auth.currentUser?.id)

const users = ref([])
const loading = ref(true)
const saving = ref(false)
const error = ref('')

const editingId = ref(null)
const editForm = ref({ display_name: '', role: 'viewer', password: '' })

const showAddForm = ref(false)
const addForm = ref({ username: '', display_name: '', role: 'viewer', password: '' })

// Full backup (database + photos + JSON) as one zip, downloaded with the
// admin's login. Kept in memory as a blob until the browser saves it.
const backingUp = ref(false)
async function downloadBackup() {
  backingUp.value = true
  error.value = ''
  try {
    const { blob, filename } = await api.download('/backup')
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename || `family-tree-backup-${new Date().toISOString().slice(0, 10)}.zip`
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
  } catch (err) {
    error.value = `${t('admin.backup.error')}: ${err.message}`
  } finally {
    backingUp.value = false
  }
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    users.value = await api.get('/users')
  } catch (e) {
    error.value = e.message
  } finally {
    loading.value = false
  }
}

function toggleEdit(user) {
  if (editingId.value === user.id) {
    cancelEdit()
    return
  }
  editingId.value = user.id
  editForm.value = { display_name: user.display_name, role: user.role, password: '' }
}

function cancelEdit() {
  editingId.value = null
  editForm.value = { display_name: '', role: 'viewer', password: '' }
}

async function saveEdit(userId) {
  error.value = ''
  const payload = {
    display_name: editForm.value.display_name || undefined,
    role: editForm.value.role || undefined,
  }
  if (editForm.value.password) {
    if (editForm.value.password.length < 6) { error.value = t('admin.validation.passwordTooShort'); return }
    payload.password = editForm.value.password
  }

  saving.value = true
  try {
    const updated = await api.put(`/users/${userId}`, payload)
    const idx = users.value.findIndex(u => u.id === userId)
    if (idx !== -1) users.value[idx] = updated
    cancelEdit()
  } catch (e) {
    error.value = e.message
  } finally {
    saving.value = false
  }
}

function deleteUser(user) {
  ui.showConfirm('deleteUser', async () => {
    error.value = ''
    try {
      await api.delete(`/users/${user.id}`)
      users.value = users.value.filter(u => u.id !== user.id)
    } catch (e) {
      error.value = e.message
    }
  })
}

function cancelAdd() {
  showAddForm.value = false
  addForm.value = { username: '', display_name: '', role: 'viewer', password: '' }
}

async function createUser() {
  error.value = ''
  if (!addForm.value.username.trim()) { error.value = t('admin.validation.usernameRequired'); return }
  if (!addForm.value.password) { error.value = t('admin.validation.passwordRequired'); return }
  if (addForm.value.password.length < 6) { error.value = t('admin.validation.passwordTooShort'); return }

  saving.value = true
  try {
    const created = await api.post('/users', {
      username: addForm.value.username.trim(),
      display_name: addForm.value.display_name.trim() || addForm.value.username.trim(),
      role: addForm.value.role,
      password: addForm.value.password,
    })
    users.value.push(created)
    cancelAdd()
  } catch (e) {
    error.value = e.message
  } finally {
    saving.value = false
  }
}

onMounted(load)
</script>

<style scoped>
.admin-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.5);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1000;
}

.admin-dialog {
  background: var(--bg-primary);
  border: 1px solid var(--border);
  border-radius: 16px;
  width: 600px;
  max-width: 95vw;
  max-height: 85vh;
  display: flex;
  flex-direction: column;
  box-shadow: var(--panel-shadow);
}

.admin-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 20px 24px 16px;
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
}

.admin-header h2 {
  font-size: 18px;
  font-weight: 700;
  margin: 0;
}

.admin-error {
  margin: 12px 24px 0;
  padding: 8px 12px;
  background: var(--error-bg);
  color: var(--error-text);
  border-radius: 8px;
  font-size: 13px;
  flex-shrink: 0;
}

.admin-users {
  overflow-y: auto;
  padding: 12px 24px;
  flex: 1;
}

.admin-empty {
  color: var(--text-secondary);
  font-size: 14px;
  padding: 16px 0;
  text-align: center;
}

.admin-user-row {
  border: 1px solid var(--border);
  border-radius: 10px;
  margin-bottom: 8px;
  overflow: hidden;
}

.admin-user-row.is-editing {
  border-color: var(--accent);
}

.admin-user-summary {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
}

.admin-user-name {
  font-weight: 600;
  font-size: 14px;
}

.admin-user-login {
  font-size: 13px;
  color: var(--text-secondary);
  flex: 1;
}

.admin-role-badge {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 20px;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.role-admin   { background: var(--role-admin-bg); color: var(--role-admin-text); }
.role-editor  { background: var(--role-editor-bg); color: var(--role-editor-text); }
.role-viewer  { background: var(--role-viewer-bg); color: var(--role-viewer-text); }

.admin-user-actions {
  display: flex;
  gap: 6px;
}

.admin-edit-form {
  border-top: 1px solid var(--border);
  padding: 14px;
  background: var(--bg-secondary);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.admin-form-row {
  display: flex;
  align-items: center;
  gap: 12px;
}

.admin-form-row label {
  font-size: 13px;
  color: var(--text-secondary);
  width: 110px;
  flex-shrink: 0;
}

.admin-input {
  flex: 1;
  padding: 6px 10px;
  border: 1px solid var(--input-border);
  border-radius: 6px;
  background: var(--bg-primary);
  color: var(--text-primary);
  font-size: 13px;
}

.admin-input:focus {
  outline: none;
  border-color: var(--accent);
}

.admin-form-actions {
  display: flex;
  gap: 8px;
  justify-content: flex-end;
}

.admin-add-section {
  padding: 16px 24px;
  border-top: 1px solid var(--border);
  flex-shrink: 0;
}

.admin-backup-section {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 16px 24px;
  border-top: 1px solid var(--border);
  flex-shrink: 0;
}

.admin-backup-text {
  flex: 1;
  min-width: 0;
}

.admin-backup-text h3 {
  font-size: 15px;
  font-weight: 600;
  margin: 0 0 4px;
}

.admin-backup-text p {
  margin: 0;
  font-size: 13px;
  color: var(--text-secondary);
}

.admin-add-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.admin-add-form h3 {
  font-size: 15px;
  font-weight: 600;
  margin: 0 0 4px;
}

.btn-sm {
  padding: 5px 12px;
  font-size: 13px;
}

.btn-danger {
  background: transparent;
  border: 1px solid var(--danger);
  color: var(--danger);
}

.btn-danger:hover:not(:disabled) {
  background: var(--danger-fill);
  border-color: var(--danger-fill);
  color: var(--on-fill);
}

.btn-danger:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}
</style>
