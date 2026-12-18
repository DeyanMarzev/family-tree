/**
 * Keeps an admin's unsaved draft in IndexedDB so it survives a closed tab.
 * IndexedDB (not localStorage) because the draft can hold photo files (Blobs).
 * Every call fails soft: storage may be unavailable (private mode, quota),
 * and the app must keep working without it.
 */

const DB_NAME = 'family-tree'
const STORE = 'drafts'

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function withStore(mode, fn) {
  const db = await openDb()
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode)
      const req = fn(tx.objectStore(STORE))
      tx.oncomplete = () => resolve(req?.result)
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}

export async function saveDraft(userId, draft) {
  try {
    await withStore('readwrite', s => s.put(draft, userId))
  } catch (err) {
    console.warn('Could not store draft:', err?.message)
  }
}

export async function loadDraft(userId) {
  try {
    return (await withStore('readonly', s => s.get(userId))) || null
  } catch (err) {
    console.warn('Could not read draft:', err?.message)
    return null
  }
}

export async function deleteDraft(userId) {
  try {
    await withStore('readwrite', s => s.delete(userId))
  } catch (err) {
    console.warn('Could not delete draft:', err?.message)
  }
}
