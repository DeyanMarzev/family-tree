import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { api } from '@/services/api'
import { useLayoutStore } from '@/stores/layout'
import { useAuthStore } from '@/stores/auth'
import { useChangesStore, newId } from '@/stores/changes'

// ---- Field mapping --------------------------------------------------------
// Frontend uses: firstName, middleName, lastName, displayName, placeOfResidence
// Backend uses:  firstName, secondName, thirdName,             currentResidence

// The backend returns relative URLs like /api/photos/... which need to be
// resolved against the API server origin (not the Vite dev server origin).
const _apiBase = import.meta.env.VITE_API_URL ?? ''
const _serverOrigin = _apiBase
  ? _apiBase.replace(/\/api\/?$/, '').replace(/\/$/, '')
  : ''

function resolvePhotoUrl(url) {
  if (!url) return url
  if (/^(https?:|\/\/|blob:|data:)/.test(url)) return url
  return _serverOrigin + url
}

function personFromApi(p) {
  return {
    id: p.id,
    firstName: p.firstName || '',
    middleName: p.secondName || '',
    lastName: p.thirdName || '',
    displayName: p.displayName || '',
    gender: p.gender || 'unknown',
    dob: p.dob || null,
    dod: p.dod || null,
    placeOfBirth: p.placeOfBirth || '',
    placeOfResidence: p.currentResidence || '',
    coordinates: p.coordinates || null,
    deceased: p.deceased || false,
    photoUrl: resolvePhotoUrl(p.photoUrl || '') || '',
    photos: (p.photos || []).map(ph => {
      if (typeof ph === 'string') {
        // Old API format: bare URL string — extract photo_id from the filename
        // URL shape: /api/photos/{person_id}/{photo_id}.jpg
        const filename = ph.split('/').pop()
        const id = filename.replace(/\.\w+$/, '') || null
        const url = resolvePhotoUrl(ph)
        return { id, url, thumbUrl: url }
      }
      return { id: ph.id, url: resolvePhotoUrl(ph.url), thumbUrl: resolvePhotoUrl(ph.thumb_url || ph.url) }
    }),
    notes: p.notes || '',
    modifiedHistory: p.modifiedHistory || [],
    addedBy: p.addedBy,
    dateAdded: p.dateAdded,
  }
}

function personToApi(p) {
  return {
    firstName: p.firstName || '',
    secondName: p.middleName || null,
    thirdName: p.lastName || null,
    dob: p.dob || null,
    dod: p.dod || null,
    placeOfBirth: p.placeOfBirth || null,
    currentResidence: p.placeOfResidence || null,
    coordinatesLat: p.coordinates?.lat ?? null,
    coordinatesLng: p.coordinates?.lng ?? null,
    // photoUrl is not sent: the profile photo is only set through the upload
    // endpoint, and the in-memory value is resolved to an absolute URL.
    displayName: p.displayName || null,
    gender: p.gender || 'unknown',
    notes: p.notes || null,
    deceased: p.deceased || false,
  }
}

// Rebuild the API person shape from a personToApi() payload, so staged
// (not yet saved) people go through the same personFromApi mapping.
function apiPersonFromPayload(id, payload, extra = {}) {
  const { coordinatesLat, coordinatesLng, ...rest } = payload
  return {
    ...rest,
    id,
    coordinates: coordinatesLat != null ? { lat: coordinatesLat, lng: coordinatesLng } : null,
    photos: [],
    modifiedHistory: [],
    ...extra,
  }
}

// The frontend fields a personToApi() payload controls (everything except
// photos, history and audit info).
const EDITABLE_FIELDS = [
  'firstName', 'middleName', 'lastName', 'displayName', 'gender', 'dob', 'dod',
  'placeOfBirth', 'placeOfResidence', 'coordinates', 'deceased', 'notes',
]

function relFromApi(r) {
  return {
    id: r.id,
    type: r.type,
    personA: r.personA,
    personB: r.personB,
    status: r.status || null,
    startDate: r.marriageDate || null,
    endDate: r.divorceDate || null,
  }
}

// ---------------------------------------------------------------------------

export const useFamilyStore = defineStore('family', () => {
  const persons       = ref(new Map())
  const relationships = ref([])
  const loading       = ref(false)

  // ---- Load from API ----

  async function loadFromApi() {
    loading.value = true
    try {
      const [rawPersons, rawRels] = await Promise.all([
        api.get('/persons'),
        api.get('/relationships'),
      ])
      persons.value = new Map(rawPersons.map(p => [p.id, personFromApi(p)]))
      relationships.value = rawRels.map(relFromApi)
    } finally {
      loading.value = false
    }
  }

  // Keep this name so App.vue doesn't need changing
  async function loadFromStorage() {
    return loadFromApi()
  }

  // ---- Staging (admins) ----
  //
  // Admins' changes are applied to these maps immediately and recorded in the
  // changes store; nothing reaches the server until they press Save. Editors
  // take the direct API path. The *Local functions below are shared by both
  // the staged path and restoring a stored draft.

  function isStaging() { return useAuthStore().isAdmin }

  function createPersonLocal(id, payload) {
    const auth = useAuthStore()
    const person = personFromApi(apiPersonFromPayload(id, payload, {
      addedBy: auth.currentUser?.id,
      dateAdded: new Date().toISOString(),
    }))
    persons.value.set(id, person)
    return person
  }

  function updatePersonLocal(id, fields) {
    const existing = persons.value.get(id)
    const payload = { ...personToApi(existing), ...fields }
    const mapped = personFromApi(apiPersonFromPayload(id, payload))
    const updated = { ...existing }
    for (const key of EDITABLE_FIELDS) updated[key] = mapped[key]
    persons.value.set(id, updated)
    return updated
  }

  function deletePersonLocal(id) {
    persons.value.delete(id)
    useLayoutStore().removePerson(id)
    relationships.value = relationships.value.filter(
      r => r.personA !== id && r.personB !== id
    )
  }

  function createRelationshipLocal(id, payload) {
    const rel = relFromApi({ ...payload, id })
    relationships.value.push(rel)
    return rel
  }

  // fields: API names (status, marriageDate, divorceDate); null/"" clears
  function updateRelationshipLocal(id, fields) {
    const idx = relationships.value.findIndex(r => r.id === id)
    if (idx === -1) return null
    const rel = { ...relationships.value[idx] }
    if ('status' in fields) rel.status = fields.status || null
    if ('marriageDate' in fields) rel.startDate = fields.marriageDate || null
    if ('divorceDate' in fields) rel.endDate = fields.divorceDate || null
    relationships.value[idx] = rel
    return rel
  }

  function deleteRelationshipLocal(id) {
    relationships.value = relationships.value.filter(r => r.id !== id)
  }

  // Replay one stored draft operation. Returns false if it no longer applies.
  function applyOperationLocally(op) {
    switch (op.op) {
      case 'createPerson':
        if (persons.value.has(op.id)) return false
        createPersonLocal(op.id, op.data)
        return true
      case 'updatePerson':
        if (!persons.value.has(op.id)) return false
        updatePersonLocal(op.id, op.data)
        return true
      case 'deletePerson':
        if (!persons.value.has(op.id)) return false
        deletePersonLocal(op.id)
        return true
      case 'createRelationship':
        if (relationships.value.some(r => r.id === op.id)) return false
        if (!persons.value.has(op.data.personA) || !persons.value.has(op.data.personB)) return false
        try { validateRelationship(op.data) } catch { return false }
        createRelationshipLocal(op.id, op.data)
        return true
      case 'updateRelationship':
        return updateRelationshipLocal(op.id, op.data) !== null
      case 'deleteRelationship':
        if (!relationships.value.some(r => r.id === op.id)) return false
        deleteRelationshipLocal(op.id)
        return true
      default:
        return false
    }
  }

  // Show staged photos (not yet uploaded) on the in-memory people.
  function applyStagedPhotos(uploads, deletes) {
    for (const u of uploads) {
      const person = persons.value.get(u.personId)
      if (!person) continue
      if (u.kind === 'profile') {
        persons.value.set(u.personId, { ...person, photoUrl: u.previewUrl })
      } else if (!(person.photos || []).some(ph => ph.id === u.id)) {
        persons.value.set(u.personId, {
          ...person,
          photos: [...(person.photos || []), { id: u.id, url: u.previewUrl, thumbUrl: u.previewUrl }],
        })
      }
    }
    for (const d of deletes) {
      const person = persons.value.get(d.personId)
      if (!person) continue
      persons.value.set(d.personId, {
        ...person,
        photos: (person.photos || []).filter(ph => String(ph.id) !== String(d.photoId)),
      })
    }
  }

  // The server's cheap relationship checks, run locally so a staged mistake
  // is reported straight away instead of failing the whole Save later.
  function validateRelationship({ type, personA, personB }) {
    if (personA === personB) throw new Error('personA and personB must be different')
    const same = r => r.type === type &&
      ((r.personA === personA && r.personB === personB) ||
       (type === 'partner' && r.personA === personB && r.personB === personA))
    if (relationships.value.some(same)) {
      throw new Error(type === 'partner'
        ? 'Partner relationship already exists'
        : 'Parent-child relationship already exists')
    }
    if (type === 'parent-child') {
      if (getParents(personB).length >= 2) throw new Error('Person already has 2 parents')
      if (getDescendants(personB).includes(personA)) throw new Error('This relationship would create a cycle')
    }
  }

  // ---- Person CRUD ----

  async function addPerson(personData) {
    const payload = personToApi(personData)
    if (isStaging()) {
      const id = newId()
      const person = createPersonLocal(id, payload)
      useChangesStore().recordCreatePerson(id, payload)
      return person
    }
    const created = await api.post('/persons', payload)
    const person = personFromApi(created)
    persons.value.set(person.id, person)
    return person
  }

  async function updatePerson(id, changes) {
    const existing = persons.value.get(id)
    if (!existing) return null
    const merged = { ...existing, ...changes, id }
    if (isStaging()) {
      // Record only the fields that changed, so a concurrent edit by someone
      // else to another field isn't overwritten on Save.
      const before = personToApi(existing)
      const after = personToApi(merged)
      const fields = {}
      for (const key of Object.keys(after)) {
        if (JSON.stringify(after[key]) !== JSON.stringify(before[key])) fields[key] = after[key]
      }
      if (Object.keys(fields).length === 0) return existing
      const updated = updatePersonLocal(id, fields)
      useChangesStore().recordUpdatePerson(id, fields)
      return updated
    }
    const updated = personFromApi(await api.put(`/persons/${id}`, personToApi(merged)))
    persons.value.set(id, updated)
    return updated
  }

  async function deletePerson(id) {
    if (isStaging()) {
      deletePersonLocal(id)
      useChangesStore().recordDeletePerson(id)
      return true
    }
    await api.delete(`/persons/${id}`)
    deletePersonLocal(id)
    return true
  }

  async function createPerson(partialData) {
    return addPerson({ firstName: '', gender: 'unknown', ...partialData })
  }

  async function createAndLink(existingPersonId, role) {
    let gender = 'unknown'
    if (role === 'father') gender = 'male'
    if (role === 'mother') gender = 'female'

    const newPerson = await createPerson({ gender })

    if (role === 'father' || role === 'mother') {
      await addRelationship({ type: 'parent-child', personA: newPerson.id, personB: existingPersonId })
    } else if (role === 'child') {
      await addRelationship({ type: 'parent-child', personA: existingPersonId, personB: newPerson.id })
    } else if (role === 'partner') {
      await addRelationship({ type: 'partner', personA: existingPersonId, personB: newPerson.id })
    }

    return newPerson
  }

  // ---- Relationship CRUD ----

  async function addRelationship(relData) {
    const payload = {
      type: relData.type,
      personA: relData.personA,
      personB: relData.personB,
      status: relData.status || null,
      marriageDate: relData.startDate || null,
      divorceDate: relData.endDate || null,
    }
    if (isStaging()) {
      validateRelationship(payload)
      const id = newId()
      const rel = createRelationshipLocal(id, payload)
      useChangesStore().recordCreateRelationship(id, payload)
      return rel
    }
    const created = await api.post('/relationships', payload)
    const rel = relFromApi(created)
    relationships.value.push(rel)
    return rel
  }

  // Partner status and dates. changes: { status?, startDate?, endDate? };
  // only the fields that differ are sent.
  async function updateRelationship(id, changes) {
    const existing = relationships.value.find(r => r.id === id)
    if (!existing) return null
    const fields = {}
    if ('status' in changes && (changes.status || null) !== existing.status) fields.status = changes.status || null
    if ('startDate' in changes && (changes.startDate || null) !== existing.startDate) fields.marriageDate = changes.startDate || null
    if ('endDate' in changes && (changes.endDate || null) !== existing.endDate) fields.divorceDate = changes.endDate || null
    if (Object.keys(fields).length === 0) return existing
    if (isStaging()) {
      const rel = updateRelationshipLocal(id, fields)
      useChangesStore().recordUpdateRelationship(id, fields)
      return rel
    }
    const rel = relFromApi(await api.put(`/relationships/${id}`, fields))
    const idx = relationships.value.findIndex(r => r.id === id)
    if (idx !== -1) relationships.value[idx] = rel
    return rel
  }

  async function deleteRelationship(id) {
    if (isStaging()) {
      deleteRelationshipLocal(id)
      useChangesStore().recordDeleteRelationship(id)
      return true
    }
    await api.delete(`/relationships/${id}`)
    deleteRelationshipLocal(id)
    return true
  }

  // ---- Photo upload / delete ----

  async function uploadProfilePhoto(personId, file) {
    if (isStaging()) {
      const upload = useChangesStore().stageProfilePhoto(personId, file)
      applyStagedPhotos([upload], [])
      return persons.value.get(personId)
    }
    const updated = personFromApi(await api.upload(`/persons/${personId}/profile-photo`, file))
    persons.value.set(personId, updated)
    return updated
  }

  async function uploadPersonPhoto(personId, file) {
    if (isStaging()) {
      const upload = useChangesStore().stageGalleryPhoto(personId, file)
      applyStagedPhotos([upload], [])
      return upload
    }
    const result = await api.upload(`/persons/${personId}/photos`, file)
    // Add the new photo to the gallery in the store (does not touch photoUrl)
    const person = persons.value.get(personId)
    if (person) {
      const newPhoto = { id: result.id, url: resolvePhotoUrl(result.photo_url), thumbUrl: resolvePhotoUrl(result.thumb_url) }
      persons.value.set(personId, {
        ...person,
        photos: [...(person.photos || []), newPhoto],
      })
    }
    return result
  }

  async function deletePersonPhoto(personId, photoId) {
    if (isStaging()) {
      useChangesStore().stagePhotoDelete(personId, String(photoId))
      applyStagedPhotos([], [{ personId, photoId }])
      return
    }
    await api.delete(`/persons/${personId}/photos/${photoId}`)
    applyStagedPhotos([], [{ personId, photoId }])
  }

  // ---- Getters ----

  function getPartners(personId) {
    return relationships.value
      .filter(r => r.type === 'partner' && (r.personA === personId || r.personB === personId))
      .map(r => r.personA === personId ? r.personB : r.personA)
  }

  function getChildren(personId) {
    return relationships.value
      .filter(r => r.type === 'parent-child' && r.personA === personId)
      .map(r => r.personB)
  }

  function getParents(personId) {
    return relationships.value
      .filter(r => r.type === 'parent-child' && r.personB === personId)
      .map(r => r.personA)
  }

  function getSiblings(personId) {
    const parents = getParents(personId)
    const siblingIds = new Set()
    for (const parentId of parents) {
      for (const childId of getChildren(parentId)) {
        if (childId !== personId) siblingIds.add(childId)
      }
    }
    return Array.from(siblingIds)
  }

  function getDescendants(personId) {
    const result = []
    const queue = getChildren(personId)
    while (queue.length > 0) {
      const id = queue.shift()
      result.push(id)
      queue.push(...getChildren(id))
    }
    return result
  }

  // A person with their partners, all descendants, and the descendants'
  // partners — the set that moves together in a branch drag / reset.
  function getBranch(personId) {
    const result = new Set()
    const stack = [personId]
    while (stack.length > 0) {
      const id = stack.pop()
      if (result.has(id)) continue
      result.add(id)
      stack.push(...getPartners(id), ...getChildren(id))
    }
    return Array.from(result)
  }

  function getAllPersons()      { return Array.from(persons.value.values()) }
  function getAllRelationships() { return [...relationships.value] }

  const isEmpty = computed(() => persons.value.size === 0)

  // loadFromExport is used by the import flow — still works locally.
  // Exported objects are in the backend (API) shape (secondName/thirdName/...),
  // so they MUST go through personFromApi/relFromApi for the rest of the app to
  // read them with the frontend keys (middleName/lastName/...).
  function loadFromExport(data) {
    persons.value = new Map(
      (data.persons || []).map(p => {
        const normalised = personFromApi(p)
        return [normalised.id, normalised]
      })
    )
    relationships.value = (data.relationships || []).map(relFromApi)
  }

  return {
    persons,
    relationships,
    loading,
    addPerson,
    updatePerson,
    deletePerson,
    createPerson,
    createAndLink,
    addRelationship,
    updateRelationship,
    deleteRelationship,
    uploadProfilePhoto,
    uploadPersonPhoto,
    deletePersonPhoto,
    applyOperationLocally,
    applyStagedPhotos,
    getPartners,
    getChildren,
    getParents,
    getSiblings,
    getDescendants,
    getBranch,
    getAllPersons,
    getAllRelationships,
    isEmpty,
    loadFromExport,
    loadFromStorage,
    loadFromApi,
  }
})
