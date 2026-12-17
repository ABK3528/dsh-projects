// dsh-projects, host half.
//
// 1. Project store + JSON routes under /api/dsh-projects/v1/* for the browser half.
// 2. One system-prompt section that adds the project's description, instructions,
//    knowledge and memory to every session whose working directory is inside a project.

import { createPromptSource, DEFAULT_INLINE_TOKENS } from './prompt.js'
import { createStore, ProjectError } from './store.js'

export const name = 'dsh-projects'
export const inject = ['systemPrompt']

const API = '/api/dsh-projects/v1'
const SECTION = 'dsh-projects:project'
const SECTION_ORDER = 8000
const STATUS = { 'bad-request': 400, 'not-found': 404, missing: 409, 'too-large': 413 }

function reply(status, body) {
  return Response.json(body, { status })
}

function fail(error) {
  if (error instanceof ProjectError) {
    return reply(STATUS[error.code] ?? 400, { ok: false, error: { code: error.code, message: error.message } })
  }
  const message = error instanceof Error ? error.message : String(error)
  return reply(500, { ok: false, error: { code: 'internal', message } })
}

/** Route table: operation name to handler(body, store) returning the `value`. */
export function createOperations(store, getInlineTokens = () => DEFAULT_INLINE_TOKENS, getMemory = () => true) {
  const need = (body, key) => {
    if (typeof body[key] !== 'string' || body[key] === '') throw new ProjectError('bad-request', `${key} is required`)
    return body[key]
  }
  return {
    health: async () => ({ version: 1, home: store.home, projectsDir: store.parentDir, inlineTokens: getInlineTokens(), memory: getMemory() }),
    list: async () => ({ projects: await store.list() }),
    get: async body => ({ project: await store.get(need(body, 'id')) }),
    create: async body => ({ project: await store.create(body) }),
    update: async body => {
      const { id, ...patch } = body
      return { project: await store.update(need({ id }, 'id'), patch) }
    },
    remove: async body => {
      await store.remove(need(body, 'id'), { removeData: body.removeData === true })
      return {}
    },
    'knowledge/add': async body => {
      const data = Buffer.from(need(body, 'data'), 'base64')
      return { project: await store.addKnowledge(need(body, 'id'), need(body, 'name'), data) }
    },
    'knowledge/add-text': async body => {
      if (typeof body.text !== 'string') throw new ProjectError('bad-request', 'text is required')
      return { project: await store.addKnowledge(need(body, 'id'), need(body, 'name'), Buffer.from(body.text, 'utf8')) }
    },
    'knowledge/remove': async body => ({ project: await store.removeKnowledge(need(body, 'id'), need(body, 'name')) }),
    'knowledge/read': async body => {
      const file = await store.readKnowledge(need(body, 'id'), need(body, 'name'))
      return { name: file.name, size: file.size, text: file.text === undefined ? null : file.text.slice(0, 200000) }
    },
  }
}

export function apply(ctx, config) {
  const projectsDir = () => {
    const raw = config?.projectsDir
    const value = typeof raw?.get === 'function' ? raw.get() : raw
    return typeof value === 'string' ? value : ''
  }
  const store = createStore({ parentDir: projectsDir })
  const inlineTokens = () => {
    const raw = config?.inlineTokens
    const value = typeof raw?.get === 'function' ? raw.get() : raw
    return Number.isFinite(value) && value >= 0 ? value : DEFAULT_INLINE_TOKENS
  }
  const memory = () => {
    const raw = config?.memory
    const value = typeof raw?.get === 'function' ? raw.get() : raw
    return value !== false
  }
  const source = createPromptSource({ home: store.home, inlineTokens, memory })

  ctx.systemPrompt.section({
    name: SECTION,
    order: SECTION_ORDER,
    interpolate: false,
    replacement: 'The project instructions, knowledge or memory for this session changed. The text below replaces the earlier version.',
    retirement: 'This session no longer belongs to a project; ignore the earlier project instructions.',
    text: context => {
      try {
        const session = context?.session
        if (session === undefined) return ''
        const cwd = ctx.get('workingDirectory')?.get(session) ?? session.header?.cwd
        return source.forCwd(cwd)
      } catch (error) {
        ctx.logger.warn(`[dsh-projects] could not resolve project context: ${error instanceof Error ? error.message : String(error)}`)
        return ''
      }
    },
  })

  const operations = createOperations(store, inlineTokens, memory)
  ctx.inject(['connection'], scope => {
    const connection = scope.connection
    if (connection === undefined) return
    for (const [op, handler] of Object.entries(operations)) {
      const get = op === 'health'
      try {
        scope.effect(() => connection.fetch.register({
          path: `${API}/${op}`,
          methods: get ? ['GET'] : ['POST'],
          requestBody: 'buffered',
          fetch: async request => {
            try {
              let body = {}
              if (!get) {
                try {
                  body = await request.json()
                } catch {
                  throw new ProjectError('bad-request', 'body must be JSON')
                }
                if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new ProjectError('bad-request', 'body must be an object')
              }
              return reply(200, { ok: true, value: await handler(body) })
            } catch (error) {
              return fail(error)
            }
          },
        }), `dsh-projects ${op} route`)
      } catch (error) {
        ctx.logger.error(`[dsh-projects] route registration failed for ${op}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  })
}
