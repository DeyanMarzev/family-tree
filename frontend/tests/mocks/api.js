// Stand-in for src/services/api.js: an in-memory server that records every
// request, so store tests can check exactly what would be sent.

export const server = {
  revision: 1,
  persons: [],        // API shape (secondName, thirdName, ...)
  relationships: [],  // API shape (marriageDate, divorceDate, ...)
  calls: [],          // [{ method, path, body }]
  fail: null,         // (method, path, body) => error to throw, or null
  nextId: 1,
}

export function resetServer() {
  server.revision = 1
  server.persons = []
  server.relationships = []
  server.calls = []
  server.fail = null
  server.nextId = 1
}

function httpError(status, message) {
  const err = new Error(message)
  err.status = status
  return err
}

const id = () => `srv${String(server.nextId++).padStart(29, '0')}`

async function request(method, path, body) {
  server.calls.push({ method, path, body: body === undefined ? undefined : structuredClone(body) })
  const failure = server.fail?.(method, path, body)
  if (failure) throw failure
  const [, kind, key] = path.split('/')
  if (method === 'GET' && path === '/revision') return { revision: server.revision }
  if (method === 'GET' && path === '/persons') return structuredClone(server.persons)
  if (method === 'GET' && path === '/relationships') return structuredClone(server.relationships)
  if (method === 'GET' && path === '/layouts') return { positions: {}, collapsed: {}, manuallyPositioned: {} }
  if (kind === 'persons' && method === 'POST') {
    const p = { ...body, id: id(), photos: [], events: [] }
    server.persons.push(p)
    return structuredClone(p)
  }
  if (kind === 'persons' && method === 'PUT') {
    const p = server.persons.find(x => x.id === key)
    if (!p) throw httpError(404, 'Person not found')
    const { base: _base, ...fields } = body
    Object.assign(p, fields)
    return structuredClone(p)
  }
  if (kind === 'relationships' && method === 'POST') {
    const r = { ...body, id: id() }
    server.relationships.push(r)
    return structuredClone(r)
  }
  if (kind === 'relationships' && method === 'PUT') {
    const r = server.relationships.find(x => x.id === key)
    const { base: _base, ...fields } = body
    Object.assign(r, fields)
    return structuredClone(r)
  }
  if (kind === 'events' && method === 'POST') return { ...body, id: id() }
  if (kind === 'events' && method === 'PUT') return { id: key, type: 'other', ...body }
  if (method === 'DELETE') return null
  if (kind === 'changes' && method === 'POST') return { ok: true, applied: body.operations.length }
  throw httpError(404, `No stand-in for ${method} ${path}`)
}

export const api = {
  get: path => request('GET', path),
  post: (path, body) => request('POST', path, body),
  put: (path, body) => request('PUT', path, body),
  delete: path => request('DELETE', path),
  upload: (path, file) => request('UPLOAD', path, { name: file?.name }),
}

export const getAccessToken = () => null
export const getRefreshToken = () => null
export const setTokens = () => {}
export const clearTokens = () => {}
export const endSession = () => {}
