<template>
  <div class="detail-panel" :class="{ hidden: !ui.panelOpen }">
    <div class="panel-header">
      <h2>{{ $t('panel.title') }}</h2>
      <button class="panel-close-btn btn" @click="ui.closePanel()">✕</button>
    </div>

    <template v-if="person">
      <div class="panel-body">
        <!-- Photo -->
        <div class="panel-photo-section">
          <div class="main-photo-wrapper">
            <img
              v-if="profilePhotoDraft || person.photoUrl"
              :src="profilePhotoDraft?.previewUrl || photoSrc(person.photoUrl)"
              class="main-photo"
              :alt="displayName"
            />
            <div v-else class="main-photo-placeholder">
              <img src="@/assets/default-avatar.svg" class="main-photo" :alt="displayName" />
            </div>
            <label v-if="auth.canEdit" class="photo-change-btn" :title="$t('panel.addPhoto')">
              📷
              <input type="file" accept="image/*" style="display:none" @change="onMainPhotoChange" />
            </label>
          </div>
        </div>

        <!-- Basic Info -->
        <div class="panel-section">
          <div class="panel-section-title">{{ $t('panel.firstName') }}</div>
          <DetailField
            :label="$t('panel.firstName')"
            v-model="draft.firstName"
            :can-edit="auth.canEdit"
            @update:modelValue="dirty = true"
          />
          <DetailField
            :label="$t('panel.middleName')"
            v-model="draft.middleName"
            :can-edit="auth.canEdit"
            @update:modelValue="dirty = true"
          />
          <DetailField
            :label="$t('panel.lastName')"
            v-model="draft.lastName"
            :can-edit="auth.canEdit"
            @update:modelValue="dirty = true"
          />
          <DetailField
            :label="$t('panel.displayName')"
            v-model="draft.displayName"
            :can-edit="auth.canEdit"
            @update:modelValue="dirty = true"
          />
          <DetailField
            :label="$t('panel.gender')"
            v-model="draft.gender"
            type="select"
            :options="genderOptions"
            :can-edit="auth.canEdit"
            @update:modelValue="dirty = true"
          />
        </div>

        <!-- Dates -->
        <div class="panel-section">
          <div class="panel-section-title">{{ $t('panel.dob') }}</div>
          <DetailField
            :label="$t('panel.dob')"
            v-model="draft.dob"
            type="date"
            :can-edit="auth.canEdit"
            @update:modelValue="dirty = true"
          />
          <DetailField
            :label="$t('panel.deceased')"
            v-model="draft.deceased"
            type="checkbox"
            :checkbox-label="$t('panel.deceased')"
            :can-edit="auth.canEdit"
            @update:modelValue="onDeceasedChange"
          />
          <DetailField
            v-if="draft.deceased"
            :label="$t('panel.dod')"
            v-model="draft.dod"
            type="date"
            :can-edit="auth.canEdit"
            @update:modelValue="dirty = true"
          />
        </div>

        <!-- Location -->
        <div class="panel-section">
          <div class="panel-section-title">{{ $t('panel.placeOfBirth') }}</div>
          <DetailField
            :label="$t('panel.placeOfBirth')"
            v-model="draft.placeOfBirth"
            :can-edit="auth.canEdit"
            @update:modelValue="dirty = true"
          />
          <DetailField
            :label="$t('panel.placeOfResidence')"
            v-model="draft.placeOfResidence"
            :can-edit="auth.canEdit"
            @update:modelValue="dirty = true"
          />
        </div>

        <!-- Relationships -->
        <div class="panel-section">
          <div class="panel-section-title">{{ $t('panel.father') }}</div>

          <div class="panel-rel-row">
            <span class="panel-rel-label">{{ $t('panel.father') }}</span>
            <div class="person-links-list">
              <span v-for="id in fatherIds" :key="id" class="person-link-wrap">
                <PersonLink :person-id="id" @navigate="emit('navigate', $event)" />
                <button v-if="auth.isAdmin" class="unlink-btn" :title="$t('panel.removeLink')" @click="unlinkPerson(id, 'parent')">×</button>
              </span>
              <button v-if="auth.canEdit" class="btn btn-ghost btn-sm" @click="linkPerson('father')">+ {{ $t('panel.linkPerson') }}</button>
            </div>
          </div>

          <div class="panel-rel-row">
            <span class="panel-rel-label">{{ $t('panel.mother') }}</span>
            <div class="person-links-list">
              <span v-for="id in motherIds" :key="id" class="person-link-wrap">
                <PersonLink :person-id="id" @navigate="emit('navigate', $event)" />
                <button v-if="auth.isAdmin" class="unlink-btn" :title="$t('panel.removeLink')" @click="unlinkPerson(id, 'parent')">×</button>
              </span>
              <button v-if="auth.canEdit" class="btn btn-ghost btn-sm" @click="linkPerson('mother')">+ {{ $t('panel.linkPerson') }}</button>
            </div>
          </div>

          <div class="panel-rel-row">
            <span class="panel-rel-label">{{ $t('panel.partners') }}</span>
            <div class="person-links-list">
              <span v-for="id in partnerIds" :key="id" class="person-link-wrap">
                <PersonLink :person-id="id" @navigate="emit('navigate', $event)" />
                <button v-if="auth.isAdmin" class="unlink-btn" :title="$t('panel.removeLink')" @click="unlinkPerson(id, 'partner')">×</button>
              </span>
              <button v-if="auth.canEdit" class="btn btn-ghost btn-sm" @click="linkPerson('partner')">+ {{ $t('panel.linkPerson') }}</button>
            </div>
          </div>

          <div class="panel-rel-row">
            <span class="panel-rel-label">{{ $t('panel.children') }}</span>
            <div class="person-links-list">
              <span v-for="id in childIds" :key="id" class="person-link-wrap">
                <PersonLink :person-id="id" @navigate="emit('navigate', $event)" />
                <button v-if="auth.isAdmin" class="unlink-btn" :title="$t('panel.removeLink')" @click="unlinkPerson(id, 'child')">×</button>
              </span>
              <button v-if="auth.canEdit" class="btn btn-ghost btn-sm" @click="linkPerson('child')">+ {{ $t('panel.linkPerson') }}</button>
            </div>
          </div>

          <div class="panel-rel-row">
            <span class="panel-rel-label">{{ $t('panel.siblings') }}</span>
            <div class="person-links-list">
              <PersonLink
                v-for="id in siblingIds"
                :key="id"
                :person-id="id"
                @navigate="emit('navigate', $event)"
              />
            </div>
          </div>
        </div>

        <!-- Notes -->
        <div class="panel-section">
          <div class="panel-section-title">{{ $t('panel.notes') }}</div>
          <DetailField
            :label="$t('panel.notes')"
            v-model="draft.notes"
            type="textarea"
            :rows="4"
            :can-edit="auth.canEdit"
            @update:modelValue="dirty = true"
          />
        </div>

        <!-- Photos -->
        <div class="panel-section">
          <div class="panel-section-title">{{ $t('panel.photos') }}</div>
          <PhotoGallery
            :photos="person.photos"
            :can-edit="auth.canEdit"
            @add-photo="onAddPhoto"
            @remove-photo="onRemovePhoto"
          />
        </div>

        <!-- Audit -->
        <div class="panel-section">
          <AuditHistory :entries="person.modifiedHistory || []" />
        </div>
      </div>

      <div class="panel-error" v-if="saveError">{{ saveError }}</div>

      <div class="panel-footer" v-if="auth.canEdit">
        <button
          class="btn btn-primary"
          :disabled="!canSave"
          @click="save"
        >
          {{ auth.isAdmin ? $t('panel.apply') : $t('panel.save') }}
        </button>
        <button v-if="auth.isAdmin" class="btn btn-danger" @click="deletePerson">
          {{ $t('panel.delete') }}
        </button>
      </div>
    </template>

    <template v-else>
      <div class="panel-empty">
        <p>{{ $t('panel.noValue') }}</p>
      </div>
    </template>
  </div>
</template>

<script setup>
import { ref, computed, watch, toRaw, onBeforeUnmount } from 'vue'
import { useI18n } from 'vue-i18n'
import { useUiStore } from '@/stores/ui'
import { useAuthStore } from '@/stores/auth'
import { useFamilyStore } from '@/stores/family'
import DetailField from './DetailField.vue'
import PersonLink from './PersonLink.vue'
import PhotoGallery from './PhotoGallery.vue'
import AuditHistory from './AuditHistory.vue'
import { photoSrc } from '@/services/photoAccess'

const emit = defineEmits(['navigate'])

const ui = useUiStore()
const auth = useAuthStore()
const family = useFamilyStore()
const { t } = useI18n()

const person = computed(() => {
  if (!ui.selectedPersonId) return null
  return family.persons.get(ui.selectedPersonId) || null
})

const displayName = computed(() => {
  if (!person.value) return ''
  return person.value.displayName ||
    [person.value.firstName, person.value.middleName, person.value.lastName].filter(Boolean).join(' ') ||
    'Unknown'
})

// Draft — editable copy
const draft = ref({})
const dirty = ref(false)

// Pending profile photo — holds { file, previewUrl } until Save is pressed
const profilePhotoDraft = ref(null)

const canSave = computed(() => dirty.value || !!profilePhotoDraft.value)
const saveError = ref('')

watch(person, (p, prev) => {
  if (!p) return
  // Only reset the draft when switching to a different person. Otherwise the
  // store replacing the same person (e.g. after a save round-trip) wipes any
  // edits the user typed while the request was in flight.
  const isDifferentPerson = p.id !== prev?.id
  if (isDifferentPerson) {
    if (profilePhotoDraft.value) {
      URL.revokeObjectURL(profilePhotoDraft.value.previewUrl)
      profilePhotoDraft.value = null
    }
    draft.value = { ...p }
    dirty.value = false
    saveError.value = ''
  } else if (!dirty.value) {
    // Same person, no local edits — pick up server-side changes (e.g. photos,
    // modifiedHistory) without trampling user typing.
    draft.value = { ...p }
  }
}, { immediate: true })

onBeforeUnmount(() => {
  if (profilePhotoDraft.value) {
    URL.revokeObjectURL(profilePhotoDraft.value.previewUrl)
  }
})

const genderOptions = computed(() => [
  { value: 'male', label: t('gender.male') },
  { value: 'female', label: t('gender.female') },
  { value: 'unknown', label: t('gender.unknown') },
])

// Relationship IDs
const fatherIds = computed(() =>
  family.getParents(ui.selectedPersonId).filter(id => {
    const p = family.persons.get(id)
    return p?.gender === 'male'
  })
)
const motherIds = computed(() =>
  family.getParents(ui.selectedPersonId).filter(id => {
    const p = family.persons.get(id)
    return p?.gender !== 'male'
  })
)
const partnerIds = computed(() => family.getPartners(ui.selectedPersonId))
const childIds = computed(() => family.getChildren(ui.selectedPersonId))
const siblingIds = computed(() => family.getSiblings(ui.selectedPersonId))

function onDeceasedChange(val) {
  draft.value.deceased = val
  if (!val) draft.value.dod = null
  dirty.value = true
}

function onMainPhotoChange(e) {
  const file = e.target.files[0]
  if (!file) return
  e.target.value = ''
  if (profilePhotoDraft.value) URL.revokeObjectURL(profilePhotoDraft.value.previewUrl)
  profilePhotoDraft.value = { file, previewUrl: URL.createObjectURL(file) }
}

async function onAddPhoto(file) {
  try {
    await family.uploadPersonPhoto(ui.selectedPersonId, file)
    // Store is updated inside uploadPersonPhoto; watcher refreshes draft automatically
  } catch (err) {
    console.error('Photo upload failed:', err.message)
  }
}

async function onRemovePhoto(photo) {
  const raw = toRaw(photo)
  if (!raw?.id) {
    console.warn('Photo has no id, cannot delete:', raw)
    return
  }
  try {
    await family.deletePersonPhoto(ui.selectedPersonId, raw.id)
  } catch (err) {
    console.error('Photo delete failed:', err.message)
    saveError.value = err.message
  }
}

async function save() {
  saveError.value = ''
  if (dirty.value) {
    try {
      await family.updatePerson(ui.selectedPersonId, { ...draft.value })
    } catch (err) {
      console.error('Save failed:', err.message)
      saveError.value = err.message
      return
    }
  }
  if (profilePhotoDraft.value) {
    try {
      await family.uploadProfilePhoto(ui.selectedPersonId, profilePhotoDraft.value.file)
      URL.revokeObjectURL(profilePhotoDraft.value.previewUrl)
      profilePhotoDraft.value = null
    } catch (err) {
      console.error('Profile photo upload failed:', err.message)
      saveError.value = err.message
      return
    }
  }
  dirty.value = false
  saveError.value = ''
}

function deletePerson() {
  ui.showConfirm('deletePerson', async () => {
    try {
      await family.deletePerson(ui.selectedPersonId)
      ui.closePanel()
    } catch (err) {
      console.error('Delete failed:', err.message)
      saveError.value = err.message
    }
  })
}

function linkPerson(role) {
  ui.openLinkPersonModal(ui.selectedPersonId, role)
}

async function unlinkPerson(relatedId, role) {
  const currentId = ui.selectedPersonId
  let rel = null

  if (role === 'parent') {
    rel = family.relationships.find(
      r => r.type === 'parent-child' && r.personA === relatedId && r.personB === currentId
    )
  } else if (role === 'child') {
    rel = family.relationships.find(
      r => r.type === 'parent-child' && r.personA === currentId && r.personB === relatedId
    )
  } else if (role === 'partner') {
    rel = family.relationships.find(
      r => r.type === 'partner' &&
        ((r.personA === currentId && r.personB === relatedId) ||
         (r.personA === relatedId && r.personB === currentId))
    )
  }

  if (!rel) return
  try {
    await family.deleteRelationship(rel.id)
  } catch (err) {
    console.error('Unlink failed:', err.message)
    saveError.value = err.message
  }
}
</script>

<style scoped>
.panel-photo-section {
  display: flex;
  justify-content: center;
  margin-bottom: 16px;
}

.main-photo-wrapper {
  position: relative;
  width: 96px;
  height: 96px;
}

.main-photo {
  width: 96px;
  height: 96px;
  border-radius: 50%;
  object-fit: cover;
  border: 2px solid var(--border);
}

.photo-change-btn {
  position: absolute;
  bottom: 0;
  right: 0;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  background: var(--accent);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 14px;
  cursor: pointer;
  border: 2px solid var(--panel-bg);
}

.panel-rel-row {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-bottom: 10px;
}

.panel-rel-label {
  font-size: 11px;
  color: var(--text-muted);
  font-weight: 500;
}

.btn-sm {
  padding: 3px 8px;
  font-size: 12px;
}

.person-link-wrap {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.unlink-btn {
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: transparent;
  color: var(--text-muted);
  font-size: 13px;
  line-height: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
  flex-shrink: 0;
}

.unlink-btn:hover {
  background: var(--danger);
  color: white;
}

.panel-error {
  margin: 0 16px 8px;
  padding: 8px 12px;
  background: rgba(239, 68, 68, 0.1);
  color: var(--danger, #ef4444);
  border-radius: 6px;
  font-size: 13px;
}

.panel-empty {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-muted);
}
</style>
