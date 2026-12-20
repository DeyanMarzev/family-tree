<template>
  <div class="detail-panel" :class="{ hidden: !ui.panelOpen || !person }">
    <div class="panel-header">
      <h2>{{ $t('panel.title') }}</h2>
      <button
        v-if="person && ui.focusPersonId !== person.id"
        class="btn btn-ghost btn-sm panel-focus-btn"
        :title="$t('focus.showOnlyHint')"
        @click="ui.setFocus(person.id)"
      >👪 {{ $t('focus.button') }}</button>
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
            class="first-name-field"
            :label="$t('panel.firstName')"
            v-model="draft.firstName"
            :can-edit="auth.canEdit"
            @update:modelValue="dirty = true"
          />
          <DetailField
            :label="$t('panel.middleName')"
            v-model="draft.secondName"
            :can-edit="auth.canEdit"
            @update:modelValue="dirty = true"
          />
          <DetailField
            :label="$t('panel.lastName')"
            v-model="draft.thirdName"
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

        <!-- Birth -->
        <div class="panel-section">
          <div class="panel-section-title">{{ $t('panel.birth') }}</div>
          <div class="detail-field">
            <label>{{ $t('panel.dob') }}</label>
            <DateInput
              v-if="auth.canEdit"
              :model-value="draft.dob || ''"
              @update:modelValue="v => { draft.dob = v; dirty = true }"
              @invalid="v => (dateInvalid.dob = v)"
            />
            <div v-else class="field-value">{{ formatDate(draft.dob, t, locale) || $t('panel.noValue') }}</div>
          </div>
          <DetailField
            :label="$t('panel.placeOfBirth')"
            v-model="draft.placeOfBirth"
            :can-edit="auth.canEdit"
            @update:modelValue="dirty = true"
          />
          <DetailField
            v-if="auth.canEdit || draft.birthSource"
            :label="$t('panel.birthSource')"
            v-model="draft.birthSource"
            :can-edit="auth.canEdit"
            @update:modelValue="dirty = true"
          />
        </div>

        <!-- Death -->
        <div class="panel-section">
          <div class="panel-section-title">{{ $t('panel.death') }}</div>
          <DetailField
            :label="$t('panel.deceased')"
            v-model="draft.deceased"
            type="checkbox"
            :checkbox-label="$t('panel.deceased')"
            :can-edit="auth.canEdit"
            @update:modelValue="onDeceasedChange"
          />
          <template v-if="draft.deceased">
            <div class="detail-field">
              <label>{{ $t('panel.dod') }}</label>
              <DateInput
                v-if="auth.canEdit"
                :model-value="draft.dod || ''"
                @update:modelValue="v => { draft.dod = v; dirty = true }"
                @invalid="v => (dateInvalid.dod = v)"
              />
              <div v-else class="field-value">{{ formatDate(draft.dod, t, locale) || $t('panel.noValue') }}</div>
            </div>
            <div v-if="deathBeforeBirth" class="field-error">{{ $t('dates.deathBeforeBirth') }}</div>
            <DetailField
              :label="$t('panel.placeOfDeath')"
              v-model="draft.placeOfDeath"
              :can-edit="auth.canEdit"
              @update:modelValue="dirty = true"
            />
            <DetailField
              v-if="auth.canEdit || draft.deathSource"
              :label="$t('panel.deathSource')"
              v-model="draft.deathSource"
              :can-edit="auth.canEdit"
              @update:modelValue="dirty = true"
            />
          </template>
        </div>

        <!-- Residence -->
        <div class="panel-section">
          <div class="panel-section-title">{{ $t('panel.placeOfResidence') }}</div>
          <DetailField
            :label="$t('panel.placeOfResidence')"
            v-model="draft.currentResidence"
            :can-edit="auth.canEdit"
            @update:modelValue="dirty = true"
          />
          <div v-if="SHOW_COORDINATES" class="detail-field">
            <label>{{ $t('panel.coordinates') }}</label>
            <template v-if="auth.canEdit">
              <input
                v-model="coordsText"
                :placeholder="$t('panel.coordinatesPlaceholder')"
                @input="dirty = true"
              />
              <div v-if="coordsInvalid" class="field-error">{{ $t('panel.coordinatesInvalid') }}</div>
            </template>
            <div v-else class="field-value">{{ coordsText || $t('panel.noValue') }}</div>
            <a
              v-if="coordsMapUrl"
              :href="coordsMapUrl"
              target="_blank"
              rel="noopener noreferrer"
              class="map-link"
            >🗺 {{ $t('panel.openMap') }}</a>
          </div>
        </div>

        <!-- Relationships -->
        <div class="panel-section">
          <div class="panel-section-title">{{ $t('panel.father') }}</div>

          <div class="panel-rel-row">
            <span class="panel-rel-label">{{ $t('panel.father') }}</span>
            <div class="person-links-list">
              <span v-for="rel in fatherLinks" :key="rel.id" class="person-link-wrap">
                <PersonLink :person-id="rel.personA" @navigate="emit('navigate', $event)" />
                <ParentTypeTag :rel="rel" :can-edit="auth.canEdit" @error="saveError = $event" />
                <button v-if="auth.isAdmin" class="unlink-btn" :title="$t('panel.removeLink')" @click="unlinkPerson(rel.personA, 'parent')">×</button>
              </span>
              <button v-if="auth.canEdit" class="btn btn-ghost btn-sm" @click="linkPerson('father')">+ {{ $t('panel.linkPerson') }}</button>
            </div>
          </div>

          <div class="panel-rel-row">
            <span class="panel-rel-label">{{ $t('panel.mother') }}</span>
            <div class="person-links-list">
              <span v-for="rel in motherLinks" :key="rel.id" class="person-link-wrap">
                <PersonLink :person-id="rel.personA" @navigate="emit('navigate', $event)" />
                <ParentTypeTag :rel="rel" :can-edit="auth.canEdit" @error="saveError = $event" />
                <button v-if="auth.isAdmin" class="unlink-btn" :title="$t('panel.removeLink')" @click="unlinkPerson(rel.personA, 'parent')">×</button>
              </span>
              <button v-if="auth.canEdit" class="btn btn-ghost btn-sm" @click="linkPerson('mother')">+ {{ $t('panel.linkPerson') }}</button>
            </div>
          </div>

          <div class="panel-rel-row">
            <span class="panel-rel-label">{{ $t('panel.partners') }}</span>
            <div class="partner-list">
              <div v-for="rel in partnerRels" :key="rel.id" class="partner-item">
                <span class="person-link-wrap">
                  <PersonLink :person-id="partnerOf(rel)" @navigate="emit('navigate', $event)" />
                  <button v-if="auth.isAdmin" class="unlink-btn" :title="$t('panel.removeLink')" @click="unlinkPerson(partnerOf(rel), 'partner')">×</button>
                </span>
                <PartnerDetails :rel="rel" :can-edit="auth.canEdit" />
              </div>
              <div>
                <button v-if="auth.canEdit" class="btn btn-ghost btn-sm" @click="linkPerson('partner')">+ {{ $t('panel.linkPerson') }}</button>
              </div>
            </div>
          </div>

          <div class="panel-rel-row">
            <span class="panel-rel-label">{{ $t('panel.children') }}</span>
            <div class="person-links-list">
              <span v-for="id in childIds" :key="id" class="person-link-wrap">
                <PersonLink :person-id="id" @navigate="emit('navigate', $event)" />
                <span v-if="childType(id)" class="link-type">({{ $t(`parentTypes.child.${childType(id)}`) }})</span>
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

        <!-- Events -->
        <div class="panel-section">
          <div class="panel-section-title">{{ $t('events.title') }}</div>
          <EventList :person="person" :can-edit="auth.canEdit" />
        </div>

        <!-- Notes -->
        <div class="panel-section">
          <div class="panel-section-title notes-title">
            {{ $t('panel.notes') }}
            <button
              v-if="auth.canEdit && !editingNotes"
              class="notes-edit-btn"
              @click="editingNotes = true"
            >✎ {{ $t('panel.editNotes') }}</button>
          </div>
          <template v-if="editingNotes">
            <textarea
              v-model="draft.notes"
              class="notes-textarea"
              rows="6"
              @input="dirty = true"
            />
            <div class="notes-hint">{{ $t('panel.notesHint') }}</div>
          </template>
          <!-- Safe: renderMarkdown escapes all HTML and only adds its own tags -->
          <div v-if="draft.notes" class="notes-rendered" v-html="notesHtml" />
          <div v-else-if="!editingNotes" class="notes-empty">{{ $t('panel.noValue') }}</div>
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
          <AuditHistory :person="person" />
        </div>
      </div>

      <div class="panel-conflict" v-if="panelConflict">{{ panelConflict }}</div>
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
import PartnerDetails from './PartnerDetails.vue'
import ParentTypeTag from './ParentTypeTag.vue'
import EventList from './EventList.vue'
import DateInput from './DateInput.vue'
import { formatDate, endsBeforeStart } from '@/utils/dates'
import PhotoGallery from './PhotoGallery.vue'
import AuditHistory from './AuditHistory.vue'
import { photoSrc } from '@/services/photoAccess'
import { parseCoordinates, formatCoordinates, mapUrl } from '@/utils/coordinates'
import { renderMarkdown } from '@/utils/markdown'
import { noName } from '@/utils/noName'
import { apiFieldLabel, apiValueLabel } from '@/utils/fieldLabels'
import { useChangesStore } from '@/stores/changes'

const emit = defineEmits(['navigate'])

const ui = useUiStore()
const auth = useAuthStore()
const family = useFamilyStore()
const { t, locale } = useI18n()

const person = computed(() => {
  if (!ui.selectedPersonId) return null
  return family.persons.get(ui.selectedPersonId) || null
})

const displayName = computed(() => {
  if (!person.value) return ''
  return person.value.displayName ||
    [person.value.firstName, person.value.secondName, person.value.thirdName].filter(Boolean).join(' ') ||
    noName()
})

// Draft — editable copy
const draft = ref({})
const dirty = ref(false)

// Pending profile photo — holds { file, previewUrl } until Save is pressed
const profilePhotoDraft = ref(null)

// Coordinates are edited as one "lat, lng" text and parsed on save.
// Hidden for now (Dec 2026): the field isn't shown, but stored coordinates are
// still loaded and saved back unchanged. Set to true to show it again.
const SHOW_COORDINATES = false
const coordsText = ref('')
const coordsParsed = computed(() => parseCoordinates(coordsText.value))
const coordsInvalid = computed(() => coordsParsed.value === undefined)
const coordsMapUrl = computed(() => (coordsParsed.value ? mapUrl(coordsParsed.value) : ''))

// Notes show formatted; editors open the text box with ✎ and see a live preview
const editingNotes = ref(false)
const notesHtml = computed(() => renderMarkdown(draft.value.notes || ''))

// DateInput reports fields that don't make a date yet (e.g. a day without a month)
const dateInvalid = ref({ dob: false, dod: false })
const deathBeforeBirth = computed(() => draft.value.deceased && endsBeforeStart(draft.value.dob, draft.value.dod))

const canSave = computed(() =>
  (dirty.value || !!profilePhotoDraft.value) && !coordsInvalid.value &&
  !dateInvalid.value.dob && !(draft.value.deceased && dateInvalid.value.dod) && !deathBeforeBirth.value
)
const saveError = ref('')

// The person as they were when this edit started. Saving sends only the
// fields that differ from it (with its values, so the server can tell if
// someone else changed the same field meanwhile).
const baseline = ref(null)
// Warning when someone else changed a field this edit also changes
const panelConflict = ref('')

// Panel fields that can be edited, and how to compare them
const EDIT_KEYS = [
  'firstName', 'secondName', 'thirdName', 'displayName', 'gender', 'dob', 'dod',
  'deceased', 'placeOfBirth', 'currentResidence', 'notes',
  'placeOfDeath', 'birthSource', 'deathSource',
]
const sameValue = (a, b) => (a ?? '') === (b ?? '') || (a === false && !b) || (b === false && !a)

// Someone else's change arrived while this panel has unsaved edits: take
// their values for fields the user hasn't touched, and flag fields both
// changed (the user's value stays; Save then replaces theirs).
function rebaseDraft(fresh) {
  const old = baseline.value || fresh
  const clashes = []
  for (const key of EDIT_KEYS) {
    const mine = draft.value[key]
    if (sameValue(fresh[key], old[key])) continue
    if (sameValue(mine, old[key])) draft.value[key] = fresh[key]
    else if (!sameValue(mine, fresh[key])) clashes.push({ label: apiFieldLabel(t, key), value: apiValueLabel(t, key, fresh[key]) })
  }
  const wasText = formatCoordinates(old.coordinates)
  const nowText = formatCoordinates(fresh.coordinates)
  if (wasText !== nowText) {
    if (coordsText.value === wasText) coordsText.value = nowText
    else if (coordsText.value !== nowText) clashes.push({ label: t('panel.coordinates'), value: nowText || '—' })
  }
  baseline.value = fresh
  if (clashes.length) {
    panelConflict.value = t('conflicts.panel', {
      values: clashes.map(c => `${c.label}: ${c.value}`).join('; '),
    })
  }
}

// A card that was just added opens with its first-name field ready to type
// into. Runs after the DOM update, so the field shows the new person's draft.
watch([() => ui.nameFieldFor, person], ([id, p]) => {
  if (!id || !p || p.id !== id) return
  ui.nameFieldFor = null
  if (!auth.canEdit) return
  // After the click that added the person has finished: a "+" on the canvas
  // adds on pointerdown, and the browser's mousedown that follows would take
  // the focus straight back.
  setTimeout(() => {
    document.querySelector('.detail-panel .first-name-field input')?.focus({ preventScroll: true })
  }, 0)
}, { flush: 'post' })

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
    baseline.value = p
    coordsText.value = formatCoordinates(p.coordinates)
    editingNotes.value = false
    dirty.value = false
    saveError.value = ''
    panelConflict.value = ''
  } else if (!dirty.value) {
    // Same person, no local edits — pick up server-side changes (e.g. photos,
    // modifiedHistory) without trampling user typing.
    draft.value = { ...p }
    baseline.value = p
    coordsText.value = formatCoordinates(p.coordinates)
  } else {
    rebaseDraft(p)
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

// Parent links (with their type: birth, adoptive, step, foster)
const fatherLinks = computed(() =>
  family.getParentLinks(ui.selectedPersonId).filter(r => family.persons.get(r.personA)?.gender === 'male')
)
const motherLinks = computed(() =>
  family.getParentLinks(ui.selectedPersonId).filter(r => family.persons.get(r.personA)?.gender !== 'male')
)
// "adoptive" etc. for a child of this person; '' for a birth child
function childType(childId) {
  const rel = family.getParentLinks(childId).find(r => r.personA === ui.selectedPersonId)
  return rel && rel.parentType && rel.parentType !== 'birth' ? rel.parentType : ''
}
// Partner relationships (not just ids): each shows its status and dates
const partnerRels = computed(() => family.relationships.filter(r =>
  r.type === 'partner' && (r.personA === ui.selectedPersonId || r.personB === ui.selectedPersonId)
))
function partnerOf(rel) {
  return rel.personA === ui.selectedPersonId ? rel.personB : rel.personA
}
const childIds = computed(() => family.getChildren(ui.selectedPersonId))
const siblingIds = computed(() => family.getSiblings(ui.selectedPersonId))

function onDeceasedChange(val) {
  draft.value.deceased = val
  if (!val) {
    draft.value.dod = null
    draft.value.placeOfDeath = ''
    draft.value.deathSource = ''
  }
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
  if (coordsInvalid.value) return
  if (dirty.value) {
    try {
      await family.updatePerson(
        ui.selectedPersonId,
        { ...draft.value, coordinates: coordsParsed.value },
        baseline.value,
      )
    } catch (err) {
      if (err.status === 412) {
        // Someone else changed a field this edit changes: load their version
        // (the watcher above merges it and shows what clashed)
        try { await useChangesStore().refreshFromServer() } catch { saveError.value = err.message }
        return
      }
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
  editingNotes.value = false
  saveError.value = ''
  panelConflict.value = ''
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
  background: var(--accent-fill);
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

.partner-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 4px 0;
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
  background: var(--danger-fill);
  color: var(--on-fill);
}

.notes-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.notes-edit-btn {
  border: none;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  font-size: 12px;
  text-transform: none;
  letter-spacing: normal;
  font-weight: 500;
  padding: 2px 6px;
  border-radius: 4px;
}

.notes-edit-btn:hover {
  background: var(--bg-tertiary);
  color: var(--text-primary);
}

.notes-textarea {
  width: 100%;
  font-size: 14px;
  resize: vertical;
}

.notes-hint {
  font-size: 11px;
  color: var(--text-muted);
  margin: 4px 0 8px;
}

.notes-rendered {
  font-size: 14px;
  color: var(--text-primary);
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.notes-rendered :deep(p),
.notes-rendered :deep(ul),
.notes-rendered :deep(ol) {
  margin: 0 0 8px;
}

.notes-rendered :deep(ul),
.notes-rendered :deep(ol) {
  padding-left: 20px;
}

.notes-rendered :deep(h4),
.notes-rendered :deep(h5),
.notes-rendered :deep(h6) {
  margin: 8px 0 4px;
  font-size: 14px;
  font-weight: 600;
}

.notes-rendered :deep(code) {
  font-size: 13px;
  background: var(--bg-tertiary);
  padding: 0 4px;
  border-radius: 3px;
}

.notes-rendered :deep(a) {
  color: var(--accent);
}

.notes-empty {
  font-size: 14px;
  color: var(--text-muted);
}

.field-error {
  margin-top: 4px;
  font-size: 12px;
  color: var(--danger, #ef4444);
}

.map-link {
  display: inline-block;
  margin-top: 4px;
  font-size: 12px;
  color: var(--accent);
}

.link-type {
  font-size: 11px;
  color: var(--text-muted);
}

.panel-conflict {
  margin: 0 16px 8px;
  padding: 8px 12px;
  background: rgba(245, 158, 11, 0.12);
  border: 1px solid rgba(245, 158, 11, 0.4);
  border-radius: 6px;
  font-size: 13px;
  color: var(--text-primary);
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
