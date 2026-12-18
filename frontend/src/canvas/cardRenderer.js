// Card renderer — new portrait-style design with large circle photo

import { photoSrc } from '@/services/photoAccess'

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
  const displayName = [person.firstName, person.lastName].filter(Boolean).join(' ') ||
    person.displayName || 'Unknown'

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = colors.cardText
  ctx.font = `bold 12px sans-serif`
  ctx.fillText(truncate(ctx, displayName, w - 10), x + w / 2, y + 112)

  // --- Years ---
  const born = person.dob ? new Date(person.dob).getFullYear() : '?'
  const died = person.deceased && person.dod ? new Date(person.dod).getFullYear() : (person.deceased ? '†' : '')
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
