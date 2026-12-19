import { defineStore } from 'pinia'
import { ref, computed, watch, toRaw } from 'vue'
import { api } from '@/services/api'
import { saveDraft, loadDraft, deleteDraft } from '@/services/draftStorage'
import { i18n } from '@/i18n'
import { useAuthStore } from '@/stores/auth'
import { useLayoutStore } from '@/stores/layout'
import { useFamilyStore, personToApi, relToApi, eventToApi } from '@/stores/family'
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
  // Fields someone else changed on the server that this draft also changes:
  // [{ kind: 'person' | 'link', id, fields: [{ field, theirs, mine }] }].
  // Save waits until each is resolved (keep mine / use theirs).
  const conflicts = ref([])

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

  // base: each field's value when the edit started. The first one recorded is
  // kept, because that's what the server had; later edits change only data.
  function recordUpdate(createOp, updateOp, id, fields, base) {
    const created = findOp(createOp, id)
    if (created) {
      Object.assign(created.data, fields)
      return
    }
    const existing = findOp(updateOp, id)
    if (existing) {
      existing.base ||= {}
      for (const key of Object.keys(fields)) {
        if (!(key in existing.base)) existing.base[key] = base?.[key] ?? null
      }
      Object.assign(existing.data, fields)
    } else {
      operations.value.push({ op: updateOp, id, data: { ...fields }, base: { ...(base || {}) } })
    }
  }

  function recordUpdatePerson(id, fields, base) {
    recordUpdate('createPerson', 'updatePerson', id, fields, base)
  }

  function recordDeletePerson(id) {
    const createdInDraft = !!findOp('createPerson', id)
    // Events of a person who only exists in the draft go with them; the server
    // removes a saved person's events itself
    const draftEvents = new Set(
      operations.value.filter(o => o.op === 'createEvent' && o.data.personId === id).map(o => o.id)
    )
    operations.value = operations.value.filter(o =>
      !((o.op === 'createPerson' || o.op === 'updatePerson') && o.id === id) &&
      !(o.op === 'createRelationship' && (o.data.personA === id || o.data.personB === id)) &&
      !(createdInDraft && ['createEvent', 'updateEvent', 'deleteEvent'].includes(o.op) &&
        (draftEvents.has(o.id) || o.data?.personId === id))
    )
    // The server removes a deleted person's photos itself
    dropPhotosFor(id)
    if (!createdInDraft) operations.value.push({ op: 'deletePerson', id })
  }

  function recordCreateRelationship(id, data) {
    operations.value.push({ op: 'createRelationship', id, data: { ...data } })
  }

  function recordUpdateRelationship(id, fields, base) {
    recordUpdate('createRelationship', 'updateRelationship', id, fields, base)
  }

  function recordDeleteRelationship(id) {
    operations.value = operations.value.filter(o => !(o.op === 'updateRelationship' && o.id === id))
    if (findOp('createRelationship', id)) {
      operations.value = operations.value.filter(o => !(o.op === 'createRelationship' && o.id === id))
    } else {
      operations.value.push({ op: 'deleteRelationship', id })
    }
  }

  function recordCreateEvent(id, data) {
    operations.value.push({ op: 'createEvent', id, data: { ...data } })
  }

  function recordUpdateEvent(id, fields, base) {
    recordUpdate('createEvent', 'updateEvent', id, fields, base)
  }

  function recordDeleteEvent(id) {
    operations.value = operations.value.filter(o => !(o.op === 'updateEvent' && o.id === id))
    if (findOp('createEvent', id)) {
      operations.value = operations.value.filter(o => !(o.op === 'createEvent' && o.id === id))
    } else {
      operations.value.push({ op: 'deleteEvent', id })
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

  // ---- Other people's changes ----

  const norm = v => (v === '' || v === undefined ? null : v)
  const same = (a, b) => JSON.stringify(norm(a)) === JSON.stringify(norm(b))

  // Load the server's current data and replay this draft on top of it. Draft
  // changes that no longer apply are dropped (and reported); fields that
  // someone else changed while this draft also changes them become conflicts.
  async function refreshFromServer() {
    const family = useFamilyStore()
    const ui = useUiStore()
    const state = await family.fetchServerState()
    // From here on everything is synchronous: the tree never shows the
    // server data without the draft on top
    family.applyServerState(state)
    const found = []
    if (staging.value && operations.value.length) {
      const kept = []
      let skipped = 0
      for (const op of operations.value) {
        const clash = findClash(family, op)
        if (clash) found.push(clash)
        if (family.applyOperationLocally(op)) kept.push(op)
        else skipped++
      }
      operations.value = kept
      if (skipped > 0) ui.saveError = t('changes.restoreSkipped', { count: skipped })
    }
    conflicts.value = found
    family.applyStagedPhotos(photoUploads.value, photoDeletes.value)
    // The open person was deleted by someone else
    if (ui.selectedPersonId && !family.persons.has(ui.selectedPersonId)) ui.closePanel()
  }

  // Compare an update's starting values with the server's current ones
  function findClash(family, op) {
    if (!op.base) return null
    let kind, current
    if (op.op === 'updatePerson') {
      const p = family.persons.get(op.id)
      if (!p) return null
      kind = 'person'
      current = personToApi(p)
    } else if (op.op === 'updateRelationship') {
      const r = family.relationships.find(x => x.id === op.id)
      if (!r) return null
      kind = 'link'
      current = relToApi(r)
    } else if (op.op === 'updateEvent') {
      const found = family.findEvent(op.id)
      if (!found) return null
      kind = 'event'
      current = eventToApi(found.event)
    } else {
      return null
    }
    const fields = Object.keys(op.data)
      .filter(f => f in op.base && !same(current[f], op.base[f]) && !same(current[f], op.data[f]))
      .map(f => ({ field: f, theirs: current[f] ?? null, mine: op.data[f] }))
    return fields.length ? { kind, id: op.id, fields } : null
  }

  // choice 'mine': save my values over theirs; 'theirs': drop my change.
  function resolveConflict(conflict, choice) {
    const family = useFamilyStore()
    const opName = { person: 'updatePerson', link: 'updateRelationship', event: 'updateEvent' }[conflict.kind]
    const op = findOp(opName, conflict.id)
    if (op) {
      for (const { field, theirs } of conflict.fields) {
        if (choice === 'mine') {
          op.base[field] = theirs
        } else {
          delete op.data[field]
          delete op.base[field]
        }
      }
      if (choice === 'theirs') {
        const data = Object.fromEntries(conflict.fields.map(f => [f.field, f.theirs]))
        family.applyOperationLocally({ op: opName, id: conflict.id, data })
        if (Object.keys(op.data).length === 0) operations.value = operations.value.filter(o => o !== op)
      }
    }
    conflicts.value = conflicts.value.filter(c => c !== conflict)
  }

  // Called every few seconds: reload if the server's data changed. Skipped
  // while saving (the save reloads anyway).
  let checking = false
  let serverHasRevision = true
  async function checkServer() {
    if (checking || saving.value || !auth.currentUser || !serverHasRevision) return
    checking = true
    try {
      const family = useFamilyStore()
      const { revision } = await api.get('/revision')
      if (revision !== family.revision && !saving.value) await refreshFromServer()
    } catch (err) {
      // An older server without the change counter: stop asking
      if (err.status === 404) serverHasRevision = false
      else console.warn('Checking for changes failed:', err.message)
    } finally {
      checking = false
    }
  }

  async function save() {
    if (saving.value || !isDirty.value || conflicts.value.length > 0) return false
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
      if (err.status === 412) {
        // Someone else changed something this draft changes: show it as a conflict
        saving.value = false
        try { await refreshFromServer() } catch { /* shown below */ }
        ui.saveError = conflicts.value.length ? '' : t('changes.saveFailed', { error: err.message })
        return false
      }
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
    conflicts.value = []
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
    const found = []
    for (const op of draft.operations || []) {
      const clash = findClash(family, op)
      if (clash) found.push(clash)
      if (family.applyOperationLocally(op)) operations.value.push(op)
      else skipped++
    }
    conflicts.value = found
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
    conflicts,
    staging,
    count,
    isDirty,
    recordCreatePerson,
    recordUpdatePerson,
    recordDeletePerson,
    recordCreateRelationship,
    recordUpdateRelationship,
    recordDeleteRelationship,
    recordCreateEvent,
    recordUpdateEvent,
    recordDeleteEvent,
    stageProfilePhoto,
    stageGalleryPhoto,
    stagePhotoDelete,
    save,
    refreshFromServer,
    checkServer,
    resolveConflict,
    discard,
    clearMemory,
    offerRestore,
  }
})
