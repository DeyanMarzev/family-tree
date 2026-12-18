// Coordinates are typed as one "lat, lng" text, the way map sites copy them
// (e.g. "42.6977, 23.3219").

const PAIR = /^\s*(-?\d{1,3}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/

// Returns null for empty text, { lat, lng } for valid text, undefined if invalid.
export function parseCoordinates(text) {
  if (!text || !text.trim()) return null
  const m = PAIR.exec(text)
  if (!m) return undefined
  const lat = Number(m[1])
  const lng = Number(m[2])
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return undefined
  return { lat, lng }
}

export function formatCoordinates(c) {
  if (!c || c.lat == null || c.lng == null) return ''
  return `${c.lat}, ${c.lng}`
}

export function mapUrl(c) {
  if (!c) return ''
  return `https://www.openstreetmap.org/?mlat=${c.lat}&mlon=${c.lng}#map=13/${c.lat}/${c.lng}`
}
