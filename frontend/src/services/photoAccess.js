/**
 * Photo pass: photos are only served to logged-in users, but <img> tags and
 * canvas images can't send the Authorization header. The server hands out a
 * photo-only pass at login/refresh, and photoSrc() adds it to photo links
 * (?t=...) at the moment they are shown, so a renewed pass applies at once.
 *
 * Stored photo URLs stay pass-free; only call photoSrc() where a URL is used.
 */
import { ref } from 'vue'

const KEY = 'photo_token'

export const photoToken = ref(localStorage.getItem(KEY))

export function setPhotoToken(token) {
  photoToken.value = token || null
  if (token) localStorage.setItem(KEY, token)
  else localStorage.removeItem(KEY)
}

/** Add the photo pass to one of our photo links; other URLs (blob:, data:,
 *  external) are returned unchanged. */
export function photoSrc(url) {
  if (typeof url !== 'string' || !url || !photoToken.value) return url
  if (!url.includes('/api/photos/')) return url
  const sep = url.includes('?') ? '&' : '?'
  return `${url}${sep}t=${encodeURIComponent(photoToken.value)}`
}
