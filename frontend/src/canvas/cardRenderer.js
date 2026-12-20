// Card renderer — new portrait-style design with large circle photo

import { photoSrc } from '@/services/photoAccess'
import { shortYear } from '@/utils/dates'
import { noName } from '@/utils/noName'

export const CARD_W = 120
export const CARD_H = 165
export const CARD_RADIUS = 10
export const PHOTO_R = 44
export const PHOTO_CX = CARD_W / 2   // 60
export const PHOTO_CY = PHOTO_R + 8  // 52

const imageCache = new Map()
let onImageLoaded = null

// Allow the engine to register a callback so that images appearing in the
// cache trigger a re-render (the loop only renders when dirty).
export function setImageLoadCallback(cb) { onImageLoaded = cb }

// Cached by the stored URL (without the photo pass), so a renewed pass
// doesn't reload photos already on screen. A failed load is dropped from the
// cache and retried, with the current pass, the next time the card is drawn.
function loadImage(url) {
  if (imageCache.has(url)) return imageCache.get(url)
  const img = new Image()
  img.onload = () => { if (onImageLoaded) onImageLoaded() }
  img.onerror = () => { imageCache.delete(url) }
  img.src = photoSrc(url)
  imageCache.set(url, img)
  return img
}

export function clearImageCache() {
  imageCache.clear()
}

/**
 * Draw a single person card.
 * @param {CanvasRenderingContext2D} ctx
 * @param {Object} person
 * @param {{x: number, y: number}} pos  World coordinates
 * @param {Object} colors
 * @param {number} scale
 * @param {boolean} isSelected
 */
export function drawCard(ctx, person, pos, colors, scale, isSelected) {
  const { x, y } = pos
  const w = CARD_W
  const h = CARD_H

  ctx.save()

  if (person.deceased) ctx.globalAlpha = 0.7

  // Drop shadow for selected card
  if (isSelected) {
    ctx.shadowColor = colors.accent
    ctx.shadowBlur = 14 / scale
  }

  // Card background by gender
  let fill = colors.cardDefault
  if (person.gender === 'male') fill = colors.cardMale
  else if (person.gender === 'female') fill = colors.cardFemale

  roundedRect(ctx, x, y, w, h, CARD_RADIUS)
  ctx.fillStyle = fill
  ctx.fill()

  ctx.strokeStyle = isSelected ? colors.accent : colors.cardBorder
  ctx.lineWidth = isSelected ? 2 / scale : 1 / scale
  ctx.stroke()
  ctx.shadowBlur = 0

  // --- Circle photo ---
  const photoX = x + PHOTO_CX
  const photoY = y + PHOTO_CY

  ctx.save()
  ctx.beginPath()
  ctx.arc(photoX, photoY, PHOTO_R, 0, Math.PI * 2)
  ctx.clip()

  if (person.photoUrl) {
    const img = loadImage(person.photoUrl)
    if (img.complete && img.naturalWidth > 0) {
      const d = PHOTO_R * 2
      // object-fit: cover — scale to fill, crop excess from center
      const scale = Math.max(d / img.naturalWidth, d / img.naturalHeight)
      const sw = d / scale
      const sh = d / scale
      const sx = (img.naturalWidth - sw) / 2
      const sy = (img.naturalHeight - sh) / 2
      ctx.drawImage(img, sx, sy, sw, sh, photoX - PHOTO_R, photoY - PHOTO_R, d, d)
    } else {
      drawSilhouette(ctx, photoX, photoY, PHOTO_R, colors)
    }
  } else {
    drawSilhouette(ctx, photoX, photoY, PHOTO_R, colors)
  }
  ctx.restore()

  // Photo ring
  ctx.beginPath()
  ctx.arc(photoX, photoY, PHOTO_R, 0, Math.PI * 2)
  ctx.strokeStyle = isSelected ? colors.accent : colors.photoBorder
  ctx.lineWidth = 2 / scale
  ctx.stroke()

  // --- Name ---
  const displayName = [person.firstName, person.thirdName].filter(Boolean).join(' ') ||
    person.displayName || noName()

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = colors.cardText
  ctx.font = `bold 12px sans-serif`
  ctx.fillText(truncate(ctx, displayName, w - 10), x + w / 2, y + 112)

  // --- Years ---
  const born = shortYear(person.dob) || '?'
  const died = person.deceased ? (shortYear(person.dod) || '†') : ''
  const yearStr = died ? `${born} – ${died}` : `* ${born}`
  ctx.font = `10px sans-serif`
  ctx.fillStyle = colors.cardSubtext
  ctx.fillText(yearStr, x + w / 2, y + 130)

  ctx.textAlign = 'left'
  ctx.restore()
}

function drawSilhouette(ctx, cx, cy, r, colors) {
  ctx.fillStyle = colors.silhouetteBg
  ctx.fillRect(cx - r, cy - r, r * 2, r * 2)
  ctx.fillStyle = colors.silhouette
  // Head
  ctx.beginPath()
  ctx.arc(cx, cy - r * 0.26, r * 0.30, 0, Math.PI * 2)
  ctx.fill()
  // Shoulders
  ctx.beginPath()
  ctx.arc(cx, cy + r * 0.65, r * 0.52, Math.PI, 0)
  ctx.fill()
}

function roundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + w - r, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + r)
  ctx.lineTo(x + w, y + h - r)
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
  ctx.lineTo(x + r, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - r)
  ctx.lineTo(x, y + r)
  ctx.quadraticCurveTo(x, y, x + r, y)
  ctx.closePath()
}

function truncate(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text
  while (text.length > 1 && ctx.measureText(text + '…').width > maxWidth) {
    text = text.slice(0, -1)
  }
  return text + '…'
}

export { imageCache }

// ---- Compact card (row layout) ----
//
// A wide, short card: a colour stripe for gender, the photo or initials, the
// name, and the years with the birthplace. Zoomed out it shows only the name,
// and further out only the coloured block, so the overview stays readable.

const AVATAR_R = 30
const STRIPE_W = 5
export const LOD_NAME_ONLY = 0.6   // below this zoom: name only
export const LOD_BLOCK = 0.16      // below this zoom: no text

export function displayName(person) {
  return [person.firstName, person.thirdName].filter(Boolean).join(' ') ||
    person.displayName || noName()
}

function shortName(person) {
  if (person.firstName && person.thirdName) return `${person.firstName} ${person.thirdName[0]}.`
  return displayName(person)
}

export function initials(person) {
  const letters = [person.firstName, person.thirdName]
    .filter(Boolean)
    .map(s => s.trim()[0])
    .filter(Boolean)
  if (letters.length) return letters.join('').toUpperCase()
  return (person.displayName || '?').trim()[0]?.toUpperCase() || '?'
}

export function drawCompactCard(ctx, person, pos, colors, scale, isSelected, faded, w, h) {
  const { x, y } = pos
  const stripe = person.gender === 'male' ? colors.stripeMale
    : person.gender === 'female' ? colors.stripeFemale : colors.stripeUnknown
  const tint = person.gender === 'male' ? colors.cardMale
    : person.gender === 'female' ? colors.cardFemale : colors.silhouetteBg

  ctx.save()
  if (faded) ctx.globalAlpha = colors.fadeCard ?? 0.25

  if (isSelected) {
    ctx.shadowColor = colors.accent
    ctx.shadowBlur = 14 / scale
  }
  roundedRect(ctx, x, y, w, h, 8)
  ctx.fillStyle = person.deceased ? colors.cardDeceased : colors.cardDefault
  ctx.fill()
  ctx.shadowBlur = 0
  ctx.strokeStyle = isSelected ? colors.accent : colors.cardBorder
  ctx.lineWidth = (isSelected ? 2 : 1) / scale
  ctx.stroke()

  // Gender stripe down the left edge
  ctx.save()
  roundedRect(ctx, x, y, w, h, 8)
  ctx.clip()
  ctx.fillStyle = stripe
  ctx.fillRect(x, y, STRIPE_W, h)
  ctx.restore()

  if (scale < LOD_BLOCK) { ctx.restore(); return }

  ctx.textBaseline = 'middle'
  ctx.fillStyle = colors.cardText

  if (scale < LOD_NAME_ONLY) {
    // Name only, sized to stay readable on screen
    const size = Math.min(13 / scale, h * 0.5)
    ctx.font = `600 ${size}px sans-serif`
    ctx.textAlign = 'center'
    const room = w - STRIPE_W - 12
    let name = displayName(person)
    if (ctx.measureText(name).width > room) name = shortName(person)
    ctx.fillText(truncate(ctx, name, room), x + STRIPE_W + (w - STRIPE_W) / 2, y + h / 2)
    ctx.restore()
    return
  }

  // Photo, or initials on a tinted circle
  const ax = x + STRIPE_W + 9 + AVATAR_R
  const ay = y + h / 2
  ctx.save()
  ctx.beginPath()
  ctx.arc(ax, ay, AVATAR_R, 0, Math.PI * 2)
  ctx.clip()
  const img = person.photoUrl ? loadImage(person.photoUrl) : null
  if (img && img.complete && img.naturalWidth > 0) {
    const d = AVATAR_R * 2
    const s = Math.max(d / img.naturalWidth, d / img.naturalHeight)
    const sw = d / s, sh = d / s
    ctx.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh,
      ax - AVATAR_R, ay - AVATAR_R, d, d)
  } else {
    ctx.fillStyle = tint
    ctx.fillRect(ax - AVATAR_R, ay - AVATAR_R, AVATAR_R * 2, AVATAR_R * 2)
    ctx.fillStyle = stripe
    ctx.font = '600 19px sans-serif'
    ctx.textAlign = 'center'
    ctx.fillText(initials(person), ax, ay + 1)
  }
  ctx.restore()

  // Name and details, up to three lines, centred on the card. A name that
  // doesn't fit on one line goes on two (first name, family name); the
  // years and birthplace then share the last line.
  const tx = ax + AVATAR_R + 9
  const room = x + w - 7 - tx
  ctx.textAlign = 'left'
  const NAME_FONT = '600 13px sans-serif'
  const DETAIL_FONT = '11px sans-serif'

  const born = shortYear(person.dob)
  const died = person.deceased ? (shortYear(person.dod) || '†') : ''
  const years = died ? `${born || '?'} – ${died}` : (born ? `* ${born}` : '')
  const place = person.placeOfBirth || ''

  ctx.font = NAME_FONT
  const name = displayName(person)
  const lines = []
  if (ctx.measureText(name).width <= room || !(person.firstName && person.thirdName)) {
    lines.push({ text: name, font: NAME_FONT })
    if (years) lines.push({ text: years, font: DETAIL_FONT })
    if (place) lines.push({ text: place, font: DETAIL_FONT })
  } else {
    lines.push({ text: person.firstName, font: NAME_FONT }, { text: person.thirdName, font: NAME_FONT })
    const details = [years, place].filter(Boolean).join(' · ')
    if (details) lines.push({ text: details, font: DETAIL_FONT })
  }

  const lineH = l => (l.font === NAME_FONT ? 17 : 15)
  const total = lines.reduce((s, l) => s + lineH(l), 0)
  let ly = y + (h - total) / 2
  for (const l of lines) {
    ctx.font = l.font
    ctx.fillStyle = l.font === NAME_FONT ? colors.cardText : colors.cardSubtext
    ctx.fillText(truncate(ctx, l.text, room), tx, ly + lineH(l) / 2)
    ly += lineH(l)
  }
  ctx.restore()
}
