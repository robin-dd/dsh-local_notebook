/**
 * Host half of the local_notebook bundle.
 *
 * Owns durable storage for notes, folders and pasted images, and exposes it to
 * the Client half over two same-origin routes:
 *
 *   POST /local_notebook/api/call   — one JSON envelope, one method per call
 *   GET  /local_notebook/media/<f>  — stored images referenced from note content
 *
 * The same store is also reachable by the agent through one tool, so key
 * information can be filed without a browser in the loop.
 *
 * Everything lives under `$DSH_HOME/local_notebook` (default `~/.dsh/local_notebook`), so
 * notes survive restarts and are never tied to a Session.
 *
 * @module dsh-local_notebook
 */

import { createReadStream } from 'node:fs'
import { mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { extname, join, resolve } from 'node:path'

/** Services the routes depend on: the web server plus the browser-admission fence. */
export const inject = ['webServer', 'connection']

/** Largest accepted JSON request body (base64 images ride inside it). */
const MAX_BODY_BYTES = 24 * 1024 * 1024
/** Largest decoded image accepted by `image.upload`. */
const MAX_IMAGE_BYTES = 12 * 1024 * 1024
/** Longest accepted note title. */
const MAX_TITLE_CHARS = 300
/** Longest accepted note body. */
const MAX_CONTENT_CHARS = 2 * 1024 * 1024
/** Longest accepted folder name. */
const MAX_FOLDER_CHARS = 120

/** Accepted image media types and the extension each one stores as. */
const IMAGE_TYPES = new Map([
  ['image/png', '.png'],
  ['image/jpeg', '.jpg'],
  ['image/gif', '.gif'],
  ['image/webp', '.webp'],
  ['image/avif', '.avif'],
  ['image/svg+xml', '.svg'],
  ['image/bmp', '.bmp'],
])

/** Extension to media type for the media route. */
const MEDIA_TYPES = new Map([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.gif', 'image/gif'],
  ['.webp', 'image/webp'],
  ['.avif', 'image/avif'],
  ['.svg', 'image/svg+xml'],
  ['.bmp', 'image/bmp'],
])

/** Expand a leading `~` so `DSH_HOME` may be written the way a user writes it. */
function expandTilde(value) {
  if (value === '~') return homedir()
  if (value.startsWith('~/') || value.startsWith('~\\')) return join(homedir(), value.slice(2))
  return value
}

/** The harness home: `$DSH_HOME`, else `~/.dsh`. */
function dshHome() {
  const configured = typeof process.env.DSH_HOME === 'string' ? process.env.DSH_HOME.trim() : ''
  return configured === '' ? join(homedir(), '.dsh') : resolve(expandTilde(configured))
}

/** One random, extension-carrying media file name. */
function mediaName(extension) {
  return `${Date.now().toString(36)}-${randomBytes(6).toString('hex')}${extension}`
}

/** Answer one request with a JSON envelope. */
function writeJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(Buffer.byteLength(body)),
    'cache-control': 'no-store',
  })
  res.end(body)
}

/** Answer one request with a uniform failure envelope. */
function writeError(res, status, code, message) {
  writeJson(res, status, { ok: false, error: { code, message } })
}

/** Read a request body as UTF-8 text, refusing anything over the cap. */
async function readJsonBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) throw new LocalNotebookError('too-large', 'request body is too large', 413)
    chunks.push(chunk)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  if (text.trim() === '') return {}
  try {
    return JSON.parse(text)
  } catch {
    throw new LocalNotebookError('bad-json', 'request body is not valid JSON', 400)
  }
}

/** A failure with a stable code, carried to the client as `{ ok: false }`. */
class LocalNotebookError extends Error {
  constructor(code, message, status = 400) {
    super(message)
    this.name = 'LocalNotebookError'
    this.code = code
    this.status = status
  }
}

/** Coerce an unknown value into a trimmed string no longer than `max`. */
function text(value, max, fallback = '') {
  if (typeof value !== 'string') return fallback
  const trimmed = value.length > max ? value.slice(0, max) : value
  return trimmed
}

/** Treat an absent, null or blank id as "no folder". */
function folderId(value) {
  return typeof value === 'string' && value !== '' ? value : null
}

/**
 * The durable note store: one JSON document, loaded once and rewritten after
 * every mutation through a single serialized chain so concurrent saves cannot
 * interleave.
 */
class LocalNotebookStore {
  constructor(directory) {
    this.directory = directory
    this.file = join(directory, 'local_notebook.json')
    this.mediaDirectory = join(directory, 'media')
    this.document = null
    this.queue = Promise.resolve()
    this.loading = null
  }

  /** Load (or return) the in-memory document, creating directories on demand. */
  async load() {
    if (this.document !== null) return this.document
    if (this.loading !== null) return this.loading
    this.loading = (async () => {
      await mkdir(this.mediaDirectory, { recursive: true })
      let parsed = null
      try {
        parsed = JSON.parse(await readFile(this.file, 'utf8'))
      } catch {
        parsed = null
      }
      this.document = normalizeDocument(parsed)
      return this.document
    })()
    try {
      return await this.loading
    } finally {
      this.loading = null
    }
  }

  /** Run `mutator` against the document and persist the result durably. */
  async mutate(mutator) {
    const run = this.queue.then(async () => {
      const document = await this.load()
      const outcome = await mutator(document)
      document.updatedAt = new Date().toISOString()
      await this.persist(document)
      return outcome
    })
    this.queue = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  /** Write the document atomically: a sibling temp file, then a rename. */
  async persist(document) {
    const body = `${JSON.stringify(document, null, 2)}\n`
    const temporary = `${this.file}.${process.pid}.tmp`
    await mkdir(this.directory, { recursive: true })
    await writeFile(temporary, body, 'utf8')
    await rename(temporary, this.file)
  }

  /** Store one decoded image and answer its served path. */
  async putImage(bytes, mediaType) {
    const extension = IMAGE_TYPES.get(mediaType)
    if (extension === undefined) throw new LocalNotebookError('unsupported-image', `unsupported image type: ${mediaType}`, 415)
    await mkdir(this.mediaDirectory, { recursive: true })
    const name = mediaName(extension)
    await writeFile(join(this.mediaDirectory, name), bytes)
    return `/local_notebook/media/${name}`
  }

  /** Resolve one stored media file, rejecting anything that escapes the directory. */
  async findImage(name) {
    if (typeof name !== 'string' || name === '' || name.includes('/') || name.includes('\\') || name.includes('..')) return null
    const path = join(this.mediaDirectory, name)
    try {
      const stats = await stat(path)
      if (!stats.isFile()) return null
      return { path, size: stats.size, type: MEDIA_TYPES.get(extname(name).toLowerCase()) ?? 'application/octet-stream' }
    } catch {
      return null
    }
  }

  /** Delete one stored media file, ignoring files that are already gone. */
  async dropImage(name) {
    await unlink(join(this.mediaDirectory, name)).catch(() => undefined)
  }
}

/** Coerce a stored or corrupt document into the current shape. */
function normalizeDocument(value) {
  const source = value !== null && typeof value === 'object' ? value : {}
  const folders = []
  const notes = []
  if (Array.isArray(source.folders)) {
    for (const entry of source.folders) {
      if (entry === null || typeof entry !== 'object' || typeof entry.id !== 'string') continue
      folders.push({
        id: entry.id,
        name: text(entry.name, MAX_FOLDER_CHARS, 'folder'),
        parentId: folderId(entry.parentId),
        createdAt: typeof entry.createdAt === 'string' ? entry.createdAt : new Date().toISOString(),
      })
    }
  }
  const known = new Set(folders.map((folder) => folder.id))
  if (Array.isArray(source.notes)) {
    for (const entry of source.notes) {
      if (entry === null || typeof entry !== 'object' || typeof entry.id !== 'string') continue
      const parent = folderId(entry.folderId)
      notes.push({
        id: entry.id,
        title: text(entry.title, MAX_TITLE_CHARS),
        content: text(entry.content, MAX_CONTENT_CHARS),
        folderId: parent !== null && known.has(parent) ? parent : null,
        createdAt: typeof entry.createdAt === 'string' ? entry.createdAt : new Date().toISOString(),
        updatedAt: typeof entry.updatedAt === 'string' ? entry.updatedAt : new Date().toISOString(),
      })
    }
  }
  return { version: 1, folders, notes, updatedAt: typeof source.updatedAt === 'string' ? source.updatedAt : new Date().toISOString() }
}

/** Answer the full snapshot the client hydrates from. */
function snapshot(document) {
  return {
    notes: document.notes.map((note) => ({ ...note })),
    folders: document.folders.map((folder) => ({ ...folder })),
    updatedAt: document.updatedAt,
  }
}

/** True when `candidate` is `ancestor` or sits somewhere beneath it. */
function isWithin(folders, candidate, ancestor) {
  let current = candidate
  const seen = new Set()
  while (current !== null && !seen.has(current)) {
    if (current === ancestor) return true
    seen.add(current)
    const parent = folders.find((folder) => folder.id === current)
    current = parent === undefined ? null : parent.parentId
  }
  return false
}

/**
 * Mount the local_notebook routes for one plugin instance.
 * @param ctx - the host plugin context.
 */
export function apply(ctx) {
  const store = new LocalNotebookStore(join(dshHome(), 'local_notebook'))

  // The agent tool rides on the optional `tools` service: in a profile without
  // it the panel keeps working and only the tool is absent.
  ctx.inject(['tools'], (sctx) => {
    sctx.effect(
      () => {
        const dispose = sctx.tools.register(notebookTool(store))
        return () => dispose()
      },
      'local_notebook: tool',
    )
  })

  /**
   * Browser-trust fence mirroring the routes other bundles expose.
   *
   * Fail closed: a request is admitted only when the connection service
   * explicitly admits it. An unavailable or malfunctioning connection therefore
   * denies instead of exposing note contents to anything that can reach the port.
   */
  const fence = (req) => {
    let connection
    try {
      connection = ctx.connection
    } catch {
      return false
    }
    if (connection === null || connection === undefined) return false
    try {
      if (typeof connection.admit === 'function') {
        const admission = connection.admit(req)
        return typeof admission === 'object' && admission !== null && !('rejection' in admission)
      }
      if (typeof connection.requestRejection === 'function') {
        return connection.requestRejection(req) === undefined
      }
    } catch {
      return false
    }
    return false
  }

  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'prefix',
        path: '/local_notebook/api',
        handler: async (req, res) => {
          if (!fence(req)) {
            writeError(res, 403, 'forbidden', 'forbidden')
            return
          }
          if (req.method !== 'POST') {
            writeError(res, 405, 'method-error', 'method not allowed')
            return
          }
          const pathname = new URL(req.url ?? '/', 'http://dsh.internal').pathname
          if (pathname !== '/local_notebook/api/call') {
            writeError(res, 404, 'not-found', 'unknown local_notebook method')
            return
          }
          try {
            const body = await readJsonBody(req)
            const result = await dispatch(store, body)
            writeJson(res, 200, { ok: true, result })
          } catch (error) {
            if (error instanceof LocalNotebookError) {
              writeError(res, error.status, error.code, error.message)
              return
            }
            ctx.logger?.warn?.(`local_notebook: ${error?.message ?? error}`)
            writeError(res, 500, 'internal', 'internal error')
          }
        },
      }),
    'local_notebook: api route',
  )

  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'prefix',
        path: '/local_notebook/media',
        handler: async (req, res) => {
          if (!fence(req)) {
            writeError(res, 403, 'forbidden', 'forbidden')
            return
          }
          if (req.method !== 'GET' && req.method !== 'HEAD') {
            writeError(res, 405, 'method-error', 'method not allowed')
            return
          }
          const pathname = new URL(req.url ?? '/', 'http://dsh.internal').pathname
          const name = decodeURIComponent(pathname.slice('/local_notebook/media'.length).replace(/^\/+/, ''))
          const found = await store.findImage(name)
          if (found === null) {
            writeError(res, 404, 'not-found', 'image not found')
            return
          }
          res.writeHead(200, {
            'content-type': found.type,
            'content-length': String(found.size),
            'cache-control': 'private, max-age=31536000, immutable',
            'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
          })
          if (req.method === 'HEAD') {
            res.end()
            return
          }
          const stream = createReadStream(found.path)
          stream.on('error', () => res.destroy())
          stream.pipe(res)
        },
      }),
    'local_notebook: media route',
  )
}

/** Route one `{ method, ... }` envelope to its handler. */
async function dispatch(store, body) {
  const method = typeof body.method === 'string' ? body.method : ''
  switch (method) {
    case 'state':
      return snapshot(await store.load())

    case 'note.create': {
      const note = await store.mutate((document) => {
        const parent = folderId(body.folderId)
        const exists = parent === null ? true : document.folders.some((folder) => folder.id === parent)
        const now = new Date().toISOString()
        const created = {
          id: `note-${randomBytes(8).toString('hex')}`,
          title: text(body.title, MAX_TITLE_CHARS, ''),
          content: text(body.content, MAX_CONTENT_CHARS, ''),
          folderId: exists ? parent : null,
          createdAt: now,
          updatedAt: now,
        }
        document.notes.unshift(created)
        return { ...created }
      })
      return { note }
    }

    case 'note.save': {
      const id = typeof body.id === 'string' ? body.id : ''
      if (id === '') throw new LocalNotebookError('missing-id', 'note id is required')
      const note = await store.mutate((document) => {
        const target = document.notes.find((entry) => entry.id === id)
        if (target === undefined) throw new LocalNotebookError('not-found', 'note not found', 404)
        if (typeof body.title === 'string') target.title = text(body.title, MAX_TITLE_CHARS)
        if (typeof body.content === 'string') target.content = text(body.content, MAX_CONTENT_CHARS)
        if ('folderId' in body) {
          const parent = folderId(body.folderId)
          const exists = parent === null ? true : document.folders.some((folder) => folder.id === parent)
          target.folderId = exists ? parent : null
        }
        target.updatedAt = new Date().toISOString()
        return { ...target }
      })
      return { note }
    }

    case 'note.delete': {
      const id = typeof body.id === 'string' ? body.id : ''
      if (id === '') throw new LocalNotebookError('missing-id', 'note id is required')
      await store.mutate((document) => {
        const index = document.notes.findIndex((entry) => entry.id === id)
        if (index === -1) throw new LocalNotebookError('not-found', 'note not found', 404)
        document.notes.splice(index, 1)
      })
      return { id }
    }

    case 'folder.create': {
      const folder = await store.mutate((document) => {
        const parent = folderId(body.parentId)
        const name = text(body.name, MAX_FOLDER_CHARS).trim()
        if (name === '') throw new LocalNotebookError('empty-name', 'folder name is required')
        const exists = parent === null ? true : document.folders.some((entry) => entry.id === parent)
        const created = {
          id: `dir-${randomBytes(8).toString('hex')}`,
          name,
          parentId: exists ? parent : null,
          createdAt: new Date().toISOString(),
        }
        document.folders.push(created)
        return { ...created }
      })
      return { folder }
    }

    case 'folder.rename': {
      const id = typeof body.id === 'string' ? body.id : ''
      if (id === '') throw new LocalNotebookError('missing-id', 'folder id is required')
      const folder = await store.mutate((document) => {
        const target = document.folders.find((entry) => entry.id === id)
        if (target === undefined) throw new LocalNotebookError('not-found', 'folder not found', 404)
        const name = text(body.name, MAX_FOLDER_CHARS).trim()
        if (name === '') throw new LocalNotebookError('empty-name', 'folder name is required')
        target.name = name
        return { ...target }
      })
      return { folder }
    }

    /**
     * Re-parent a folder. Dragging in the tree is the only caller, so the
     * checks are the ones a drop can get wrong: the target must exist, and a
     * folder must not land inside its own subtree.
     */
    case 'folder.move': {
      const id = typeof body.id === 'string' ? body.id : ''
      if (id === '') throw new LocalNotebookError('missing-id', 'folder id is required')
      const folder = await store.mutate((document) => {
        const target = document.folders.find((entry) => entry.id === id)
        if (target === undefined) throw new LocalNotebookError('not-found', 'folder not found', 404)
        const parent = folderId(body.parentId)
        if (parent !== null) {
          if (!document.folders.some((entry) => entry.id === parent)) {
            throw new LocalNotebookError('not-found', 'parent folder not found', 404)
          }
          // Walk up from the new parent; meeting the moved folder means it
          // would become its own ancestor.
          const seen = new Set()
          let cursor = parent
          while (cursor !== null && !seen.has(cursor)) {
            if (cursor === id) throw new LocalNotebookError('cycle', 'a folder cannot move into its own subtree', 400)
            seen.add(cursor)
            const ancestor = document.folders.find((entry) => entry.id === cursor)
            cursor = ancestor === undefined ? null : ancestor.parentId
          }
        }
        target.parentId = parent
        return { ...target }
      })
      return { folder }
    }

    case 'folder.delete': {
      const id = typeof body.id === 'string' ? body.id : ''
      if (id === '') throw new LocalNotebookError('missing-id', 'folder id is required')
      const removed = await store.mutate((document) => {
        const target = document.folders.find((entry) => entry.id === id)
        if (target === undefined) throw new LocalNotebookError('not-found', 'folder not found', 404)
        const doomed = document.folders.filter((entry) => isWithin(document.folders, entry.id, id))
        const doomedIds = new Set(doomed.map((entry) => entry.id))
        document.folders = document.folders.filter((entry) => !doomedIds.has(entry.id))
        const notes = document.notes.filter((entry) => entry.folderId === null || !doomedIds.has(entry.folderId))
        const notesRemoved = document.notes.length - notes.length
        document.notes = notes
        return { folderIds: [...doomedIds], notesRemoved }
      })
      return removed
    }

    case 'image.upload': {
      const data = typeof body.data === 'string' ? body.data : ''
      const mediaType = typeof body.mime === 'string' ? body.mime.toLowerCase() : ''
      if (data === '') throw new LocalNotebookError('bad-image', 'image data is required')
      if (!IMAGE_TYPES.has(mediaType)) throw new LocalNotebookError('unsupported-image', `unsupported image type: ${mediaType}`, 415)
      const bytes = Buffer.from(data, 'base64')
      if (bytes.length === 0) throw new LocalNotebookError('bad-image', 'image data is empty')
      if (bytes.length > MAX_IMAGE_BYTES) throw new LocalNotebookError('too-large', 'image is too large', 413)
      const url = await store.putImage(bytes, mediaType)
      return { url }
    }

    default:
      throw new LocalNotebookError('unknown-method', `unknown local_notebook method: ${method || '(none)'}`, 404)
  }
}

/* ── agent tool ─────────────────────────────────────────────────────── */

/** What the agent may ask the tool to do. */
const TOOL_ACTIONS = ['list', 'read', 'write', 'update']

/** A folder id is a string, or null when the note sits at the root. */
const NULLABLE_ID = { oneOf: [{ type: 'string' }, { type: 'null' }] }

/**
 * The model-facing parameter schema.
 *
 * Written as plain JSON Schema because this bundle is linked into a profile
 * and cannot import the Harness's own tool helper; the registry forwards this
 * shape to the model as it is.
 */
const TOOL_PARAMETERS = {
  type: 'object',
  properties: {
    action: {
      type: 'string',
      enum: TOOL_ACTIONS,
      description: 'list 列出笔记和文件夹；read 读一篇；write 新建一篇；update 修改已有的一篇。',
    },
    id: { type: 'string', description: 'read 和 update 用的笔记 id，取自 list 的结果。' },
    title: { type: 'string', description: '笔记标题。write 必填；update 省略表示不改。' },
    content: { type: 'string', description: 'Markdown 正文。write 必填；update 省略表示不改。' },
    folderId: { type: 'string', description: '所属文件夹 id，取自 list；省略或空串表示不放入文件夹。' },
  },
  required: ['action'],
}

/** The shape every value the tool returns is held to. */
const TOOL_OUTPUT = {
  type: 'object',
  additionalProperties: false,
  properties: {
    folders: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          parentId: NULLABLE_ID,
        },
        required: ['id', 'name', 'parentId'],
      },
    },
    notes: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          folderId: NULLABLE_ID,
          updatedAt: { type: 'string' },
          characters: { type: 'integer' },
        },
        required: ['id', 'title', 'folderId', 'updatedAt', 'characters'],
      },
    },
    note: {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: 'string' },
        title: { type: 'string' },
        content: { type: 'string' },
        folderId: NULLABLE_ID,
        createdAt: { type: 'string' },
        updatedAt: { type: 'string' },
      },
      required: ['id', 'title', 'folderId', 'updatedAt'],
    },
  },
}

/**
 * Check the model's arguments before they reach the store.
 *
 * The registry hands `execute` whatever the model produced, so the tool owns
 * this check the way a route owns its body validation.
 */
function toolArgs(args) {
  const source = args !== null && typeof args === 'object' ? args : {}
  if (!TOOL_ACTIONS.includes(source.action)) {
    throw new LocalNotebookError('bad-action', `action must be one of: ${TOOL_ACTIONS.join(', ')}`, 400)
  }
  const optional = (key) => {
    const value = source[key]
    if (value === undefined || value === null) return undefined
    if (typeof value !== 'string') throw new LocalNotebookError('bad-argument', `${key} must be a string`, 400)
    return value
  }
  return {
    action: source.action,
    id: optional('id'),
    title: optional('title'),
    content: optional('content'),
    folderId: optional('folderId'),
  }
}

/**
 * Run one agent tool call against the store.
 *
 * Writes go through `dispatch`, the path the HTTP route takes, so the two
 * callers cannot drift apart. Results stay bounded: a listing carries titles
 * and sizes, never bodies, and only `read` returns a note's content.
 */
async function runTool(store, args) {
  if (args.action === 'list') {
    const document = await store.load()
    return {
      folders: document.folders.map((folder) => ({ id: folder.id, name: folder.name, parentId: folder.parentId })),
      notes: document.notes.map((note) => ({
        id: note.id,
        title: note.title,
        folderId: note.folderId,
        updatedAt: note.updatedAt,
        characters: note.content.length,
      })),
    }
  }

  if (args.action === 'read') {
    const document = await store.load()
    const note = document.notes.find((entry) => entry.id === args.id)
    if (note === undefined) throw new LocalNotebookError('not-found', `no note with id ${args.id ?? '(none)'}`, 404)
    return {
      note: {
        id: note.id,
        title: note.title,
        content: note.content,
        folderId: note.folderId,
        createdAt: note.createdAt,
        updatedAt: note.updatedAt,
      },
    }
  }

  if (args.action === 'write') {
    const title = (args.title ?? '').trim()
    const content = args.content ?? ''
    if (title === '' || content.trim() === '') {
      throw new LocalNotebookError('missing-content', 'write needs a title and content', 400)
    }
    const { note } = await dispatch(store, {
      method: 'note.create',
      title,
      content,
      folderId: args.folderId,
    })
    return { note: { id: note.id, title: note.title, folderId: note.folderId, updatedAt: note.updatedAt } }
  }

  const changes = {}
  if (args.title !== undefined) changes.title = args.title
  if (args.content !== undefined) changes.content = args.content
  if (args.folderId !== undefined) changes.folderId = args.folderId
  if (Object.keys(changes).length === 0) {
    throw new LocalNotebookError('nothing-to-change', 'update needs title, content or folderId', 400)
  }
  const { note } = await dispatch(store, { method: 'note.save', id: args.id ?? '', ...changes })
  return { note: { id: note.id, title: note.title, folderId: note.folderId, updatedAt: note.updatedAt } }
}

/**
 * The agent-facing tool: one entry point over the same store the panel uses.
 *
 * One tool with an `action` keeps the definition small, because every tool
 * definition is sent to the model on every request.
 */
function notebookTool(store) {
  return {
    name: 'local_notebook',
    description:
      '本地记事本：把关键信息存成笔记（标题 + Markdown 正文），或查询、修改已有笔记。只在用户要求记录、查询或修改笔记时调用。',
    parameters: TOOL_PARAMETERS,
    output: {
      schema: TOOL_OUTPUT,
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args) {
      return runTool(store, toolArgs(args))
    },
  }
}
