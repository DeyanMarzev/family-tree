// Shared test setup: fresh stores and an empty stand-in server per test.
import { setActivePinia, createPinia } from 'pinia'
import { resetServer } from './mocks/api.js'
import { useAuthStore } from '@/stores/auth'

export function freshStores(role = 'editor') {
  resetServer()
  setActivePinia(createPinia())
  const auth = useAuthStore()
  auth.currentUser = role ? { id: 'user1', username: role, displayName: role, role } : null
  return auth
}

// Two partners and their child, in API shape
export function sampleFamily(server) {
  server.persons = [
    apiPerson('a'.repeat(32), { firstName: 'Alpha', thirdName: 'Sample', gender: 'male', dob: '1940-03-02' }),
    apiPerson('b'.repeat(32), { firstName: 'Beta', thirdName: 'Sample', gender: 'female', dob: '1945' }),
    apiPerson('c'.repeat(32), { firstName: 'Gamma', thirdName: 'Sample', gender: 'male', dob: 'ABT 1970' }),
  ]
  server.relationships = [
    { id: 'r1'.padEnd(32, '0'), type: 'partner', personA: 'a'.repeat(32), personB: 'b'.repeat(32), status: 'current' },
    { id: 'r2'.padEnd(32, '0'), type: 'parent-child', personA: 'a'.repeat(32), personB: 'c'.repeat(32), parentType: 'birth' },
    { id: 'r3'.padEnd(32, '0'), type: 'parent-child', personA: 'b'.repeat(32), personB: 'c'.repeat(32), parentType: 'birth' },
  ]
  return { alpha: 'a'.repeat(32), beta: 'b'.repeat(32), gamma: 'c'.repeat(32) }
}

export function apiPerson(id, fields = {}) {
  return {
    id, firstName: '', secondName: null, thirdName: null, displayName: null, gender: 'unknown',
    dob: null, dod: null, placeOfBirth: null, currentResidence: null, coordinates: null,
    photoUrl: null, notes: null, deceased: false, placeOfDeath: null, birthSource: null,
    deathSource: null, photos: [], events: [], ...fields,
  }
}
