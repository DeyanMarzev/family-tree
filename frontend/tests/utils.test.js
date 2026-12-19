import { describe, it, expect } from 'vitest'
import {
  parseDate, buildDate, isValidDate, dateYear, shortYear, formatDate, compareDates, endsBeforeStart,
} from '@/utils/dates'
import { renderMarkdown } from '@/utils/markdown'
import { parseCoordinates, formatCoordinates, mapUrl } from '@/utils/coordinates'

describe('dates', () => {
  it('reads the allowed forms', () => {
    expect(parseDate('ABT 1952-03')).toEqual({ qual: 'ABT', year: 1952, month: 3, day: null })
    expect(parseDate('1952-03-14')).toEqual({ qual: '', year: 1952, month: 3, day: 14 })
    expect(parseDate('')).toBeNull()
  })

  it.each(['1952-02-30', '1900-02-29', '1952-13', 'around 1950', '52', '1952-3', 'abt 1952'])(
    'rejects %s', value => {
      expect(parseDate(value)).toBeNull()
      expect(isValidDate(value)).toBe(false)
    })

  it('builds dates from the input fields', () => {
    expect(buildDate({ qual: 'BEF', year: '1952', month: '3', day: '4' })).toBe('BEF 1952-03-04')
    expect(buildDate({ year: '2000', month: '2', day: '29' })).toBe('2000-02-29')
    expect(buildDate({ year: '', month: '', day: '' })).toBe('')
    expect(buildDate({ year: '', month: '3' })).toBeNull()      // month without a year
    expect(buildDate({ year: '1952', day: '4' })).toBeNull()    // day without a month
    expect(buildDate({ year: '195' })).toBeNull()
  })

  it('gives years for cards and the timeline', () => {
    expect(dateYear('1952-03-14')).toBe(1952)
    expect(dateYear('nonsense')).toBeNull()
    expect(shortYear('ABT 1952')).toBe('~1952')
    expect(shortYear('BEF 1952')).toBe('<1952')
    expect(shortYear('AFT 1952-01')).toBe('>1952')
  })

  it('formats readable dates', () => {
    const t = (key, p) => ({ 'dates.qual.ABT': `about ${p?.date}` }[key] ?? key)
    expect(formatDate('ABT 1952-03', t, 'en-GB')).toBe('about March 1952')
    expect(formatDate('1952-03-14', t, 'en-GB')).toBe('14 March 1952')
    expect(formatDate('1952', t, 'en-GB')).toBe('1952')
    expect(formatDate('not a date', t, 'en-GB')).toBe('not a date')
  })

  it('sorts chronologically with missing dates last', () => {
    const values = ['1952-03-14', null, 'AFT 1952', '1951', 'BEF 1952', '1952', '1952-03']
    expect(values.sort(compareDates)).toEqual(
      ['1951', 'BEF 1952', '1952', 'AFT 1952', '1952-03', '1952-03-14', null])
  })

  it('spots an end before a start, but not for approximate or same-period dates', () => {
    expect(endsBeforeStart('1950-05-01', '1949')).toBe(true)
    expect(endsBeforeStart('1950-05-01', '1950')).toBe(false)
    expect(endsBeforeStart('1950-05-01', 'ABT 1949')).toBe(false)
    expect(endsBeforeStart('1950', '1951')).toBe(false)
    expect(endsBeforeStart(null, '1951')).toBe(false)
  })
})

describe('markdown notes', () => {
  it('formats the supported subset', () => {
    const html = renderMarkdown('# Life\n**bold** and *italic*\n\n- one\n- two')
    expect(html).toContain('<strong>bold</strong>')
    expect(html).toContain('<em>italic</em>')
    expect(html).toMatch(/<h\d>Life<\/h\d>/)
    expect(html).toContain('<li>one</li>')
  })

  it('escapes HTML and refuses unsafe links', () => {
    const html = renderMarkdown('<script>alert(1)</script> [bad](javascript:alert(1)) [ok](https://example.org)')
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;')
    expect(html).not.toContain('href="javascript:')
    expect(html).toContain('href="https://example.org"')
    expect(html).toContain('rel="noopener noreferrer nofollow"')
  })

  it('does not treat * inside links or code as emphasis', () => {
    const html = renderMarkdown('`a*b*c` [x*y*](https://example.org/a*b*)')
    expect(html).not.toContain('<em>')
  })
})

describe('coordinates', () => {
  it('reads "lat, lng" text as map sites copy it', () => {
    expect(parseCoordinates('42.6977, 23.3219')).toEqual({ lat: 42.6977, lng: 23.3219 })
    expect(parseCoordinates('42.6977 23.3219')).toEqual({ lat: 42.6977, lng: 23.3219 })
    expect(parseCoordinates('')).toBeNull()
    expect(parseCoordinates('91, 0')).toBeUndefined()
    expect(parseCoordinates('Sofia')).toBeUndefined()
  })

  it('formats and links', () => {
    expect(formatCoordinates({ lat: 1.5, lng: -2 })).toBe('1.5, -2')
    expect(formatCoordinates(null)).toBe('')
    expect(mapUrl({ lat: 1, lng: 2 })).toContain('mlat=1&mlon=2')
  })
})
