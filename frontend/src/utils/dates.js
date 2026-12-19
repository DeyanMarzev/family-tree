// Family-tree dates, the same forms the server accepts (services/dates.py):
//   1952 · 1952-03 · 1952-03-14, optionally prefixed with ABT, BEF or AFT.

const DATE_RE = /^(?:(ABT|BEF|AFT) )?(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/

// "ABT 1952-03" → { qual: 'ABT', year: 1952, month: 3, day: null }; null if empty or invalid
export function parseDate(value) {
  if (!value) return null
  const m = DATE_RE.exec(String(value).trim())
  if (!m) return null
  const [, qual, y, mo, d] = m
  const parts = { qual: qual || '', year: +y, month: mo ? +mo : null, day: d ? +d : null }
  return isValidParts(parts) ? parts : null
}

function isValidParts({ year, month, day }) {
  if (year < 1) return false
  if (month != null && (month < 1 || month > 12)) return false
  if (day != null) {
    if (month == null) return false
    const last = new Date(Date.UTC(year, month, 0)).getUTCDate()
    if (day < 1 || day > last) return false
  }
  return true
}

// The reverse of parseDate. Returns '' for no date, null if the parts are invalid.
export function buildDate({ qual = '', year, month, day }) {
  if (year == null || year === '') return month || day ? null : ''
  const parts = { year: +year, month: month ? +month : null, day: day ? +day : null }
  if (!Number.isInteger(parts.year) || String(year).length !== 4) return null
  if (parts.day != null && parts.month == null) return null
  if (!isValidParts(parts)) return null
  let text = String(parts.year).padStart(4, '0')
  if (parts.month != null) text += '-' + String(parts.month).padStart(2, '0')
  if (parts.day != null) text += '-' + String(parts.day).padStart(2, '0')
  return qual ? `${qual} ${text}` : text
}

export function isValidDate(value) {
  return !value || parseDate(value) !== null
}

// The year as a number (for the timeline and cards), or null
export function dateYear(value) {
  return parseDate(value)?.year ?? null
}

// Short year for cards: "1952", "~1952", "<1952", ">1952"
export function shortYear(value) {
  const p = parseDate(value)
  if (!p) return ''
  return ({ ABT: '~', BEF: '<', AFT: '>' }[p.qual] || '') + p.year
}

// Readable date, e.g. "about March 1952" / "около март 1952 г."
export function formatDate(value, t, locale) {
  const p = parseDate(value)
  if (!p) return value || ''
  let text
  if (p.month == null) {
    text = String(p.year)
  } else {
    const d = new Date(Date.UTC(p.year, p.month - 1, p.day || 1))
    const opts = p.day == null
      ? { year: 'numeric', month: 'long', timeZone: 'UTC' }
      : { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }
    text = d.toLocaleDateString(locale, opts)
  }
  return p.qual ? t(`dates.qual.${p.qual}`, { date: text }) : text
}

// Chronological sort; missing dates last
export function compareDates(a, b) {
  const key = v => {
    const p = parseDate(v)
    if (!p) return [1, 0, 0, 0, 0]
    return [0, p.year, p.month || 0, p.day || 0, { BEF: -1, AFT: 1 }[p.qual] || 0]
  }
  const ka = key(a), kb = key(b)
  for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] - kb[i]
  return 0
}

// True when end is clearly before start (approximate dates are never flagged,
// nor a less precise date in the same period, e.g. 1952 vs 1952-03-14).
export function endsBeforeStart(start, end) {
  const s = parseDate(start), e = parseDate(end)
  if (!s || !e || s.qual || e.qual) return false
  if (compareDates(end, start) >= 0) return false
  return !(String(end).length < String(start).length && String(start).startsWith(String(end)))
}
