// Project store: plain files, no DSH dependencies, so it can be unit-tested.
//
// Layout
//   <DSH_HOME>/projects/index.json            registered projects: [{ id, path }]
//   <project dir>/.dsh-project/project.json   name, description, instructions, flags
//   <project dir>/.dsh-project/knowledge/*    knowledge files
//
// The project's own data lives inside its folder, so it moves and backs up with
// the folder and survives uninstalling the plugin.

import { randomUUID } from 'node:crypto'
import fsSync, { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'


/**
 * Resolve symlinks so the same folder compares equal however it was named
 * (macOS: /tmp is /private/tmp; DSH workspaces store the resolved path).
 * For a path that does not exist, the nearest existing ancestor is resolved
 * and the rest is kept as written.
 */
export function canonicalPath(p) {
  let head = path.resolve(p)
  const tail = []
  for (;;) {
    try {
      return path.join(fsSync.realpathSync.native(head), ...tail)
    } catch {
      const parent = path.dirname(head)
      if (parent === head) return path.resolve(p)
      tail.unshift(path.basename(head))
      head = parent
    }
  }
}

/** True when `target` is `root` or lies inside it. Both must be canonical. */
export function isInside(root, target) {
  return target === root || target.startsWith(root.endsWith(path.sep) ? root : root + path.sep)
}

export const META_DIR = '.dsh-project'
export const META_FILE = 'project.json'
export const KNOWLEDGE_DIR = 'knowledge'
export const MEMORY_FILE = 'memory.md'
export const MAX_MEMORY_LENGTH = 20000
export const MAX_FILE_BYTES = 10 * 1024 * 1024
export const MAX_NAME_LENGTH = 120
export const MAX_DESCRIPTION_LENGTH = 2000
export const MAX_INSTRUCTIONS_LENGTH = 100000

export class ProjectError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'ProjectError'
    this.code = code
  }
}

export function dshHome() {
  return process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
}

export function defaultParentDir() {
  return path.join(os.homedir(), 'Documents', 'DSH Projects')
}

/** Expand a leading `~` and make the path absolute. */
export function expandHome(p) {
  if (p === '~') return os.homedir()
  if (p.startsWith('~/') || p.startsWith('~\\')) return path.join(os.homedir(), p.slice(2))
  return path.resolve(p)
}

/** Rough token estimate: ASCII ~4 chars per token, everything else ~1.5. */
export function estimateTokens(text) {
  let ascii = 0
  let other = 0
  for (const ch of text) {
    if (ch.charCodeAt(0) < 128) ascii++
    else other++
  }
  return Math.ceil(ascii / 4 + other / 1.5)
}

/** A buffer counts as text when it has no NUL byte and decodes as UTF-8. */
export function decodeText(buffer) {
  const head = buffer.subarray(0, 8192)
  if (head.includes(0)) return undefined
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer)
  } catch {
    return undefined
  }
}

export function safeFileName(name) {
  if (typeof name !== 'string') throw new ProjectError('bad-request', 'file name must be a string')
  const base = path.basename(name.replace(/\\/g, '/')).trim()
  if (base === '' || base === '.' || base === '..' || base.startsWith('.')) {
    throw new ProjectError('bad-request', `invalid file name: ${name}`)
  }
  if (base.length > 200) throw new ProjectError('bad-request', 'file name is too long')
  return base
}

function folderName(name) {
  const cleaned = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '')
  return cleaned.slice(0, 80) || 'Project'
}

function cleanString(value, max, field) {
  if (typeof value !== 'string') throw new ProjectError('bad-request', `${field} must be a string`)
  if (value.length > max) throw new ProjectError('bad-request', `${field} is too long (max ${max} characters)`)
  return value
}

async function exists(p) {
  try {
    await fs.access(p)
    return true
  } catch {
    return false
  }
}

async function isDirectory(p) {
  try {
    return (await fs.stat(p)).isDirectory()
  } catch {
    return false
  }
}

/**
 * Write via a uniquely named temp file and rename, so readers never see a
 * half-written file, concurrent writers never share a temp file, and an
 * existing symlink at `file` is replaced rather than written through.
 */
async function writeAtomic(file, data) {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${randomUUID()}.tmp`)
  try {
    await fs.writeFile(tmp, data)
    await fs.rename(tmp, file)
  } catch (error) {
    await fs.rm(tmp, { force: true }).catch(() => {})
    throw error
  }
}

function writeText(file, text) {
  return writeAtomic(file, Buffer.from(text, 'utf8'))
}

function writeJson(file, value) {
  return writeText(file, `${JSON.stringify(value, null, 2)}\n`)
}

/** Line count as an editor shows it: a trailing newline does not start a new line. */
export function countLines(text) {
  if (text === '') return 0
  let n = 1
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) n++
  return text.endsWith('\n') ? n - 1 : n
}

export function createStore(options = {}) {
  const home = options.home ?? dshHome()
  // Where "new folder" projects go when the caller names no parent folder.
  const parentDir = () => {
    const value = typeof options.parentDir === 'function' ? options.parentDir() : options.parentDir
    return typeof value === 'string' && value.trim() !== '' ? expandHome(value.trim()) : defaultParentDir()
  }
  const indexFile = path.join(home, 'projects', 'index.json')
  let queue = Promise.resolve()

  // Serialize every mutation so concurrent requests cannot interleave writes.
  function locked(task) {
    const run = queue.then(task, task)
    queue = run.then(() => undefined, () => undefined)
    return run
  }

  async function readIndex() {
    try {
      const parsed = JSON.parse(await fs.readFile(indexFile, 'utf8'))
      if (parsed && Array.isArray(parsed.projects)) {
        return parsed.projects.filter(p => p && typeof p.id === 'string' && typeof p.path === 'string')
      }
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }
    return []
  }

  async function writeIndex(projects) {
    await fs.mkdir(path.dirname(indexFile), { recursive: true })
    await writeJson(indexFile, { version: 1, projects })
  }

  const metaPath = dir => path.join(dir, META_DIR, META_FILE)
  const knowledgePath = dir => path.join(dir, META_DIR, KNOWLEDGE_DIR)
  const memoryPath = dir => path.join(dir, META_DIR, MEMORY_FILE)

  async function readMemory(dir) {
    try {
      const [text, stat] = await Promise.all([fs.readFile(memoryPath(dir), 'utf8'), fs.stat(memoryPath(dir))])
      return { text, updatedAt: stat.mtimeMs }
    } catch {
      return { text: '', updatedAt: 0 }
    }
  }

  async function readMeta(dir) {
    try {
      const parsed = JSON.parse(await fs.readFile(metaPath(dir), 'utf8'))
      return parsed && typeof parsed === 'object' ? parsed : undefined
    } catch {
      return undefined
    }
  }

  // Per-file stats keyed by path, reused while size and mtime are unchanged, so
  // listing projects does not re-read and re-decode every knowledge file.
  const knowledgeCache = new Map()

  async function describeKnowledge(full, name) {
    const stat = await fs.stat(full)
    const hit = knowledgeCache.get(full)
    if (hit !== undefined && hit.size === stat.size && hit.updatedAt === stat.mtimeMs) return hit
    let text
    if (stat.size <= MAX_FILE_BYTES) text = decodeText(await fs.readFile(full))
    const info = {
      name,
      size: stat.size,
      text: text !== undefined,
      tokens: text === undefined ? 0 : estimateTokens(text),
      lines: text === undefined ? 0 : countLines(text),
      updatedAt: stat.mtimeMs,
    }
    knowledgeCache.set(full, info)
    return info
  }

  async function listKnowledge(dir) {
    let entries
    try {
      entries = await fs.readdir(knowledgePath(dir), { withFileTypes: true })
    } catch {
      return []
    }
    const names = entries.filter(e => e.isFile() && !e.name.startsWith('.')).map(e => e.name)
    const files = await Promise.all(names.map(name => describeKnowledge(path.join(knowledgePath(dir), name), name).catch(() => undefined)))
    return files.filter(f => f !== undefined).map(f => ({ ...f })).sort((a, b) => a.name.localeCompare(b.name))
  }

  function summarize(entry, meta, files, memory) {
    return {
      id: entry.id,
      path: canonicalPath(entry.path),
      missing: meta === undefined,
      name: meta?.name ?? path.basename(entry.path),
      description: meta?.description ?? '',
      instructions: meta?.instructions ?? '',
      starred: meta?.starred === true,
      archived: meta?.archived === true,
      createdAt: meta?.createdAt ?? 0,
      updatedAt: meta?.updatedAt ?? 0,
      memory: memory.text,
      memoryUpdatedAt: memory.updatedAt,
      knowledge: files,
      knowledgeTokens: files.reduce((sum, f) => sum + f.tokens, 0),
      knowledgeBytes: files.reduce((sum, f) => sum + f.size, 0),
    }
  }

  async function load(entry) {
    const meta = await readMeta(entry.path)
    const files = meta === undefined ? [] : await listKnowledge(entry.path)
    const memory = meta === undefined ? { text: '', updatedAt: 0 } : await readMemory(entry.path)
    return summarize(entry, meta, files, memory)
  }

  async function entryOf(id) {
    const entry = (await readIndex()).find(p => p.id === id)
    if (entry === undefined) throw new ProjectError('not-found', `project ${id} not found`)
    return entry
  }

  async function saveMeta(entry, patch) {
    const meta = await readMeta(entry.path)
    if (meta === undefined) throw new ProjectError('missing', `project folder is missing or unreadable: ${entry.path}`)
    const next = { ...meta, ...patch, updatedAt: Date.now() }
    await writeJson(metaPath(entry.path), next)
    return next
  }

  return {
    home,
    get parentDir() {
      return parentDir()
    },

    async list() {
      const entries = await readIndex()
      return Promise.all(entries.map(load))
    },

    async get(id) {
      return load(await entryOf(id))
    },

    /**
     * Registered project whose folder contains `cwd` (the deepest one wins).
     * Archived projects still count: archiving only hides a project from the list.
     */
    async findByCwd(cwd) {
      if (typeof cwd !== 'string' || cwd === '') return undefined
      const target = canonicalPath(cwd)
      let best
      for (const entry of await readIndex()) {
        const root = canonicalPath(entry.path)
        if (isInside(root, target) && (best === undefined || root.length > best.root.length)) best = { root, entry }
      }
      if (best === undefined) return undefined
      const project = await load(best.entry)
      return project.missing ? undefined : project
    },

    create(input) {
      return locked(async () => {
        const name = cleanString(input.name ?? '', MAX_NAME_LENGTH, 'name').trim()
        if (name === '') throw new ProjectError('bad-request', 'name is required')
        const description = cleanString(input.description ?? '', MAX_DESCRIPTION_LENGTH, 'description')
        const instructions = cleanString(input.instructions ?? '', MAX_INSTRUCTIONS_LENGTH, 'instructions')

        let dir
        if (typeof input.path === 'string' && input.path !== '') {
          dir = expandHome(input.path)
          if (!(await isDirectory(dir))) throw new ProjectError('bad-request', `not a directory: ${dir}`)
          dir = canonicalPath(dir)
        } else {
          const parent = typeof input.parentDir === 'string' && input.parentDir.trim() !== '' ? expandHome(input.parentDir.trim()) : parentDir()
          const base = folderName(name)
          dir = path.join(parent, base)
          for (let n = 2; await exists(dir); n++) dir = path.join(parent, `${base} ${n}`)
          await fs.mkdir(dir, { recursive: true })
          dir = canonicalPath(dir)
        }

        const index = await readIndex()
        const known = index.find(p => canonicalPath(p.path) === dir)
        if (known !== undefined) return load(known)

        const now = Date.now()
        const existing = await readMeta(dir)
        await fs.mkdir(knowledgePath(dir), { recursive: true })
        // Adopting a folder that already holds project data keeps that data.
        if (existing === undefined) {
          await writeJson(metaPath(dir), { version: 1, name, description, instructions, starred: false, archived: false, createdAt: now, updatedAt: now })
        }
        const entry = { id: randomUUID(), path: dir }
        await writeIndex([...index, entry])
        return load(entry)
      })
    },

    update(id, patch) {
      return locked(async () => {
        const entry = await entryOf(id)
        const next = {}
        if (patch.name !== undefined) {
          const name = cleanString(patch.name, MAX_NAME_LENGTH, 'name').trim()
          if (name === '') throw new ProjectError('bad-request', 'name is required')
          next.name = name
        }
        if (patch.description !== undefined) next.description = cleanString(patch.description, MAX_DESCRIPTION_LENGTH, 'description')
        if (patch.instructions !== undefined) next.instructions = cleanString(patch.instructions, MAX_INSTRUCTIONS_LENGTH, 'instructions')
        if (patch.starred !== undefined) next.starred = patch.starred === true
        if (patch.archived !== undefined) next.archived = patch.archived === true
        if (patch.memory !== undefined) {
          const memory = cleanString(patch.memory, MAX_MEMORY_LENGTH, 'memory')
          if (await readMeta(entry.path) === undefined) throw new ProjectError('missing', `project folder is missing or unreadable: ${entry.path}`)
          if (memory.trim() === '') await fs.rm(memoryPath(entry.path), { force: true })
          else await writeText(memoryPath(entry.path), memory.endsWith('\n') ? memory : `${memory}\n`)
        }
        await saveMeta(entry, next)
        return load(entry)
      })
    },

    /** Forget the project. Files stay unless `removeData` asks to drop `.dsh-project`. */
    remove(id, { removeData = false } = {}) {
      return locked(async () => {
        const entry = await entryOf(id)
        await writeIndex((await readIndex()).filter(p => p.id !== id))
        if (removeData) await fs.rm(path.join(entry.path, META_DIR), { recursive: true, force: true })
      })
    },

    addKnowledge(id, name, data) {
      return locked(async () => {
        const entry = await entryOf(id)
        const file = safeFileName(name)
        if (!Buffer.isBuffer(data)) throw new ProjectError('bad-request', 'file content is required')
        if (data.length > MAX_FILE_BYTES) throw new ProjectError('too-large', `file is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB`)
        if (await readMeta(entry.path) === undefined) throw new ProjectError('missing', `project folder is missing or unreadable: ${entry.path}`)
        await fs.mkdir(knowledgePath(entry.path), { recursive: true })
        await writeAtomic(path.join(knowledgePath(entry.path), file), data)
        await saveMeta(entry, {})
        return load(entry)
      })
    },

    removeKnowledge(id, name) {
      return locked(async () => {
        const entry = await entryOf(id)
        await fs.rm(path.join(knowledgePath(entry.path), safeFileName(name)), { force: true })
        await saveMeta(entry, {})
        return load(entry)
      })
    },

    async readKnowledge(id, name) {
      const entry = await entryOf(id)
      const file = safeFileName(name)
      const full = path.join(knowledgePath(entry.path), file)
      let stat
      try {
        stat = await fs.lstat(full)
      } catch (error) {
        if (error?.code === 'ENOENT') throw new ProjectError('not-found', `knowledge file not found: ${file}`)
        throw error
      }
      // Only regular files: the listing hides symlinks, so reading must not follow them out of the project.
      if (!stat.isFile()) throw new ProjectError('not-found', `knowledge file not found: ${file}`)
      // Over the size limit there is no preview, so do not pull the file into memory.
      if (stat.size > MAX_FILE_BYTES) return { name: file, size: stat.size, text: undefined }
      const buffer = await fs.readFile(full)
      return { name: file, size: buffer.length, text: decodeText(buffer) }
    },

    knowledgeDir: knowledgePath,
    memoryFile: memoryPath,
  }
}
