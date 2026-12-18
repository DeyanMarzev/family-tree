import { defineStore } from 'pinia'
import { ref, computed, watch, toRaw } from 'vue'
import { api } from '@/services/api'
import { saveDraft, loadDraft, deleteDraft } from '@/services/draftStorage'
import { i18n } from '@/i18n'
import { useAuthStore } from '@/stores/auth'
import { useLayoutStore } from '@/stores/layout'
import { useFamilyStore } from '@/stores/family'
import { useUiStore } from '@/stores/ui'

// 32-hex IDs, the same format the server generates. New persons/relationships
// get their final ID in the browser so later staged changes can refer to them.
export function newId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID().replace(/-/g, '')
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
}

// ---------------------------------------------------------------------------
// Admin draft: every change an admin makes is applied to the local stores and
// recorded here until they press Save, which sends it all to POST /changes in
// one transaction. Editors never stage — their changes save immediately.
// ---------------------------------------------------------------------------

export const useChangesStore = defineStore('changes', () => {
  const auth = useAuthStore()
  const layout = useLayoutStore()
  const t = (...args) => i18n.global.t(...args)

  const operations = ref([])     // [{ op, id, data? }] in the order they were made
  const photoUploads = ref([])   // [{ kind: 'profile' | 'gallery', id, personId, file, previewUrl }]
  const photoDeletes = ref([])   // [{ personId, photoId }] — photos already on the server
  const saving = ref(false)

  const staging = computed(() => auth.isAdmin)
  const count = computed(() =>
    operations.value.length + photoUploads.value.length + photoDeletes.value.length + layout.pendingCount
  )
  const isDirty = computed(() => count.value > 0)

  // ---- Recording (with coalescing so the batch and the count stay small) ----

  function findOp(op, id) {
    return operations.value.find(o => o.op === op && o.id === id)
  }

  function recordCreatePerson(id, data) {
    operations.value.push({ op: 'createPerson', id, data: { ...data } })
  }

  function recordUpdatePerson(id, fields) {
    const target = findOp('createPerson', id) || findOp('updatePerson', id)
    if (target) Object.assign(target.data, fields)
    else operations.value.push({ op: 'updatePerson', id, data: { ...fields } })
  }

  function recordDeletePerson(id) {
    const createdInDraft = !!findOp('createPerson', id)
    operations.value = operations.value.filter(o =>
      !((o.op === 'createPerson' || o.op === 'updatePerson') && o.id === id) &&
      !(o.op === 'createRelationship' && (o.data.personA === id || o.data.personB === id))
    )
    // The server removes a deleted person's photos itself
    dropPhotosFor(id)
    if (!createdInDraft) operations.value.push({ op: 'deletePerson', id })
  }

  function recordCreateRelationship(id, data) {
    operations.value.push({ op: 'createRelationship', id, data: { ...data } })
  }

  function recordUpdateRelationship(id, fields) {
    const target = findOp('createRelationship', id) || findOp('updateRelationship', id)
    if (target) Object.assign(target.data, fields)
    else operations.value.push({ op: 'updateRelationship', id, data: { ...fields } })
  }

  function recordDeleteRelationship(id) {
    operations.value = operations.value.filter(o => !(o.op === 'updateRelationship' && o.id === id))
    if (findOp('createRelationship', id)) {
      operations.value = operations.value.filter(o => !(o.op === 'createRelationship' && o.id === id))
    } else {
      operations.value.push({ op: 'deleteRelationship', id })
    }
  }

  // ---- Photos ----

  function stageProfilePhoto(personId, file) {
    const existing = photoUploads.value.find(u => u.kind === 'profile' && u.personId === personId)
    if (existing) removeUpload(existing)
    const upload = { kind: 'profile', id: newId(), personId, file, previewUrl: URL.createObjectURL(file) }
    photoUploads.value.push(upload)
    return upload
  }

  function stageGalleryPhoto(personId, file) {
    const upload = { kind: 'gallery', id: `staged-${newId()}`, personId, file, previewUrl: URL.createObjectURL(file) }
    photoUploads.value.push(upload)
    return upload
  }

  function stagePhotoDelete(personId, photoId) {
    const staged = photoUploads.value.find(u => u.id === photoId)
    if (staged) removeUpload(staged)
    else photoDeletes.value.push({ personId, photoId })
  }

  function removeUpload(upload) {
    URL.revokeObjectURL(upload.previewUrl)
    photoUploads.value = photoUploads.value.filter(u => u !== upload)
  }

  function dropPhotosFor(personId) {
    for (const u of photoUploads.value.filter(u => u.personId === personId)) removeUpload(u)
    photoDeletes.value = photoDeletes.value.filter(d => d.personId !== personId)
  }

  // ---- Save / discard ----

  async function reloadFromServer() {
    const family = useFamilyStore()
    await Promise.all([family.loadFromApi(), layout.loadFromStorage()])
    // Photos that failed to upload are still staged — show them again
    family.applyStagedPhotos(photoUploads.value, photoDeletes.value)
  }

  async function save() {
    if (saving.value || !isDirty.value) return false
    const ui = useUiStore()
    saving.value = true
    ui.saveError = ''
    try {
      if (operations.value.length > 0 || layout.pendingCount > 0) {
        await api.post('/changes', {
          operations: toRaw(operations.value),
          positions: layout.getPendingPositions(),
        })
        operations.value = []
        layout.clearPendingPositions()
      }

      // Photos go after the batch: the people they belong to now exist
      const failures = []
      for (const d of [...photoDeletes.value]) {
        try {
          await api.delete(`/persons/${d.personId}/photos/${d.photoId}`)
          photoDeletes.value = photoDeletes.value.filter(x => x !== d)
        } catch (err) {
          failures.push(err.message)
        }
      }
      for (const u of [...photoUploads.value]) {
        try {
          const path = u.kind === 'profile'
            ? `/persons/${u.personId}/profile-photo`
            : `/persons/${u.personId}/photos`
          await api.upload(path, u.file)
          removeUpload(u)
        } catch (err) {
          failures.push(err.message)
        }
      }
      if (failures.length > 0) {
        ui.saveError = t('changes.photosFailed', { count: failures.length, error: failures[0] })
      }
    } catch (err) {
      // Nothing from the batch was applied — the draft is kept as it was
      ui.saveError = t('changes.saveFailed', { error: err.message })
      return false
    } finally {
      saving.value = false
    }

    await reloadFromServer()
    return true
  }

  function discard() {
    const ui = useUiStore()
    ui.showConfirm('discardChanges', async () => {
      clearMemory()
      ui.saveError = ''
      if (auth.currentUser) await deleteDraft(auth.currentUser.id)
      await reloadFromServer()
    })
  }

  function clearMemory() {
    for (const u of photoUploads.value) URL.revokeObjectURL(u.previewUrl)
    operations.value = []
    photoUploads.value = []
    photoDeletes.value = []
    layout.clearPendingPositions()
  }

  // ---- Local draft (IndexedDB) so a closed tab doesn't lose work ----

  let persistTimer = null
  watch(
    [operations, photoUploads, photoDeletes, () => layout.pendingCount],
    () => {
      if (!staging.value) return
      clearTimeout(persistTimer)
      persistTimer = setTimeout(persistDraft, 400)
    },
    { deep: true }
  )

  async function persistDraft() {
    // After logout the memory is cleared — keep the stored draft for next time
    const userId = auth.currentUser?.id
    if (!userId) return
    if (!isDirty.value) {
      await deleteDraft(userId)
      return
    }
    await saveDraft(userId, {
      savedAt: new Date().toISOString(),
      operations: JSON.parse(JSON.stringify(operations.value)),
      positions: layout.getPendingPositions(),
      photoUploads: photoUploads.value.map(({ kind, id, personId, file }) => ({ kind, id, personId, file: toRaw(file) })),
      photoDeletes: JSON.parse(JSON.stringify(photoDeletes.value)),
    })
  }

  // Called after login once the tree is loaded: offer back an unsaved draft
  async function offerRestore() {
    if (!staging.value || !auth.currentUser) return
    const userId = auth.currentUser.id
    const draft = await loadDraft(userId)
    const hasContent = draft && (
      draft.operations?.length || Object.keys(draft.positions || {}).length ||
      draft.photoUploads?.length || draft.photoDeletes?.length
    )
    if (!hasContent) return
    const ui = useUiStore()
    const time = new Date(draft.savedAt).toLocaleString()
    ui.showConfirm(
      t('confirm.restoreDraftMessage', { time }),
      () => restoreDraft(draft),
      () => deleteDraft(userId)
    )
  }

  // Replay a stored draft onto freshly loaded server data. Changes that no longer
  // apply (e.g. their person was deleted meanwhile) are skipped and reported.
  function restoreDraft(draft) {
    const family = useFamilyStore()
    let skipped = 0
    for (const op of draft.operations || []) {
      if (family.applyOperationLocally(op)) operations.value.push(op)
      else skipped++
    }
    for (const [id, pos] of Object.entries(draft.positions || {})) {
      if (family.persons.has(id)) layout.setPosition(id, pos.x, pos.y, pos.dy)
      else skipped++
    }
    for (const u of draft.photoUploads || []) {
      if (family.persons.has(u.personId)) photoUploads.value.push({ ...u, previewUrl: URL.createObjectURL(u.file) })
      else skipped++
    }
    for (const d of draft.photoDeletes || []) {
      if (family.persons.has(d.personId)) photoDeletes.value.push(d)
      else skipped++
    }
    family.applyStagedPhotos(photoUploads.value, photoDeletes.value)
    if (skipped > 0) useUiStore().saveError = t('changes.restoreSkipped', { count: skipped })
  }

  // Logout / user switch: forget the in-memory draft (the stored copy stays)
  watch(() => auth.currentUser?.id, (id, prev) => {
    if (id !== prev) clearMemory()
  })

  return {
    operations,
    photoUploads,
    photoDeletes,
    saving,
    staging,
    count,
    isDirty,
    recordCreatePerson,
    recordUpdatePerson,
    recordDeletePerson,
    recordCreateRelationship,
    recordUpdateRelationship,
    recordDeleteRelationship,
    stageProfilePhoto,
    stageGalleryPhoto,
    stagePhotoDelete,
    save,
    discard,
    clearMemory,
    offerRestore,
  }
})
