/**
 * HTTP client for the Family Tree API.
 * Handles JWT auth headers and transparent token refresh.
 * No store imports — avoids circular dependencies.
 */

import { setPhotoToken } from './photoAccess'

const BASE = import.meta.env.VITE_API_URL ?? '/api'

// ---- Token storage ----

export function getAccessToken()  { return localStorage.getItem('access_token') }
export function getRefreshToken() { return localStorage.getItem('refresh_token') }
export function setTokens(access, refresh, photo) {
  localStorage.setItem('access_token', access)
  localStorage.setItem('refresh_token', refresh)
  if (photo) setPhotoToken(photo)
}
export function clearTokens() {
  localStorage.removeItem('access_token')
  localStorage.removeItem('refresh_token')
  setPhotoToken(null)
}

// Tell the server to end this browser's session, then forget the tokens.
// Best effort: the tokens are cleared even if the server can't be reached.
export function endSession() {
  const refresh = getRefreshToken()
  const access = getAccessToken()
  clearTokens()
  if (!refresh && !access) return
  fetch(`${BASE}/auth/logout`, {
    method: 'POST',
    keepalive: true,   // still sent if the page is closing
    headers: {
      'Content-Type': 'application/json',
      ...(access ? { Authorization: `Bearer ${access}` } : {}),
    },
    body: JSON.stringify({ refresh_token: refresh }),
  }).catch(() => { /* offline: the session runs out on its own */ })
}

// ---- Token refresh ----

let _refreshPromise = null  // deduplicate concurrent refresh attempts

async function doRefresh() {
  const rt = getRefreshToken()
  if (!rt) return false
  try {
    const res = await fetch(`${BASE}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: rt }),
    })
    if (!res.ok) return false
    const data = await res.json()
    setTokens(data.access_token, data.refresh_token, data.photo_token)
    return true
  } catch {
    return false
  }
}

function refreshTokens() {
  if (!_refreshPromise) {
    _refreshPromise = doRefresh().finally(() => { _refreshPromise = null })
  }
  return _refreshPromise
}

// When refresh fails, broadcast so the auth store can react
function signalSessionExpired() {
  clearTokens()
  window.dispatchEvent(new CustomEvent('auth:session-expired'))
}

// FastAPI validation errors (422) return detail as a list of
// { loc, msg, ... } objects — turn them into readable text.
function formatDetail(detail) {
  if (!Array.isArray(detail)) return String(detail)
  return detail
    .map(d => {
      const field = Array.isArray(d?.loc) ? d.loc.filter(p => p !== 'body').join('.') : ''
      return field ? `${field}: ${d?.msg}` : (d?.msg ?? JSON.stringify(d))
    })
    .join('; ')
}

// ---- Core fetch ----

const DEFAULT_TIMEOUT_MS = 30_000

async function apiFetch(path, options = {}) {
  const { signal: callerSignal, timeoutMs = DEFAULT_TIMEOUT_MS, asBlob = false, ...rest } = options
  const headers = { ...rest.headers }
  const token = getAccessToken()
  if (token) headers['Authorization'] = `Bearer ${token}`
  if (rest.body && typeof rest.body === 'string') {
    headers['Content-Type'] = 'application/json'
  }

  // Build a combined AbortSignal: caller's signal OR our timeout, whichever fires first.
  const ac = new AbortController()
  const timeoutId = timeoutMs > 0 ? setTimeout(() => ac.abort(new DOMException('Timeout', 'TimeoutError')), timeoutMs) : null
  const onCallerAbort = () => ac.abort(callerSignal?.reason)
  if (callerSignal) {
    if (callerSignal.aborted) ac.abort(callerSignal.reason)
    else callerSignal.addEventListener('abort', onCallerAbort, { once: true })
  }

  try {
    let res = await fetch(`${BASE}${path}`, { ...rest, headers, signal: ac.signal })

    // Only attempt token refresh if we actually sent a token.
    // If there was no token (e.g. the /auth/login call itself returned 401),
    // treat it as a normal error rather than a session expiry.
    if (res.status === 401 && token) {
      const refreshed = await refreshTokens()
      if (refreshed) {
        headers['Authorization'] = `Bearer ${getAccessToken()}`
        res = await fetch(`${BASE}${path}`, { ...rest, headers, signal: ac.signal })
      } else {
        signalSessionExpired()
        throw new Error('Session expired. Please log in again.')
      }
    }

    if (!res.ok) {
      let detail = res.statusText
      try { detail = (await res.json()).detail ?? detail } catch { /* ignore */ }
      const err = new Error(formatDetail(detail))
      err.status = res.status
      err.retryAfter = Number(res.headers.get('Retry-After')) || 0
      throw err
    }

    if (res.status === 204) return null
    if (asBlob) {
      const disposition = res.headers.get('Content-Disposition') || ''
      const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition)
      return { blob: await res.blob(), filename: match ? decodeURIComponent(match[1]) : null }
    }
    return res.json()
  } finally {
    if (timeoutId) clearTimeout(timeoutId)
    if (callerSignal) callerSignal.removeEventListener('abort', onCallerAbort)
  }
}

// ---- Typed helpers ----
//
// Each helper accepts an optional { signal, timeoutMs } so callers can cancel a
// request (e.g. on rapid re-clicks) or set a custom timeout for slow uploads.

export const api = {
  get:    (path, opts)        => apiFetch(path, opts),
  post:   (path, body, opts)  => apiFetch(path, { ...opts, method: 'POST',   body: JSON.stringify(body) }),
  put:    (path, body, opts)  => apiFetch(path, { ...opts, method: 'PUT',    body: JSON.stringify(body) }),
  delete: (path, opts)        => apiFetch(path, { ...opts, method: 'DELETE' }),

  /** Download a file. Resolves to { blob, filename } (filename from the server, or null). */
  download: (path, opts) => apiFetch(path, { timeoutMs: 10 * 60_000, ...opts, asBlob: true }),

  /** Upload a file (multipart/form-data). */
  upload: (path, file, opts) => {
    const form = new FormData()
    form.append('file', file)
    // Uploads can be large — give them a much longer default timeout.
    return apiFetch(path, { timeoutMs: 5 * 60_000, ...opts, method: 'POST', body: form })
  },
}
