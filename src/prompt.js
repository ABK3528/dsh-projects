// Turns a project into the system-prompt section the model sees.
//
// DSH evaluates a section's `text` callback synchronously on every prompt
// assembly, so this module reads synchronously and caches by file mtime.

import fs from 'node:fs'
import path from 'node:path'

import { KNOWLEDGE_DIR, MAX_FILE_BYTES, MEMORY_FILE, META_DIR, META_FILE, canonicalPath, decodeText, estimateTokens, isInside } from './store.js'

// Like Claude Projects, knowledge stays in context until it gets large; past
// this budget the agent gets the file list and reads files on demand.
export const DEFAULT_INLINE_TOKENS = 32000

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function fence(content) {
  let ticks = '```'
  while (content.includes(ticks)) ticks += '`'
  return ticks
}

/**
 * Render the section text. Pure: `files` is `[{ name, size, text? }]`, where
 * `text` is the decoded content of a text file, or undefined for binary files.
 * `memoryFile` enables project memory; `project.memory` is its current text.
 */
export function renderProjectPrompt(project, files, { inlineTokens = DEFAULT_INLINE_TOKENS, knowledgeDir, memoryFile } = {}) {
  const lines = [`# Project: ${project.name}`]
  lines.push(`This session belongs to the project "${project.name}". Everything below applies to every thread of the project.`)
  if (project.description.trim() !== '') lines.push('', '## Description', project.description.trim())
  if (project.instructions.trim() !== '') {
    lines.push('', '## Project instructions', 'Follow these instructions in every thread of this project:', '', project.instructions.trim())
  }
  if (files.length > 0) {
    const total = files.reduce((sum, f) => sum + (f.text === undefined ? 0 : estimateTokens(f.text)), 0)
    const inline = total <= inlineTokens
    lines.push('', '## Project knowledge')
    lines.push(`The project has ${files.length} knowledge file(s) in ${knowledgeDir}.`)
    if (inline) {
      lines.push('Their text content is included below.')
    } else {
      lines.push('They are too large to include. Read the relevant ones with the read, grep or glob tools before answering questions that may depend on them.')
    }
    lines.push('', 'Files:')
    for (const f of files) lines.push(`- ${f.name} (${formatSize(f.size)}${f.text === undefined ? ', binary' : ''})`)
    if (inline) {
      for (const f of files) {
        if (f.text === undefined) continue
        const ticks = fence(f.text)
        lines.push('', `### ${f.name}`, `${ticks}`, f.text.replace(/\s+$/, ''), ticks)
      }
    }
  }
  if (memoryFile !== undefined) {
    const memory = (project.memory ?? '').trim()
    lines.push('', '## Project memory')
    lines.push(memory === '' ? 'The project memory is empty so far.' : 'What earlier threads of this project established:', '')
    if (memory !== '') lines.push(memory, '')
    lines.push(
      `The project memory is shared by every thread of the project and lives in ${memoryFile}.`,
      'When this thread establishes something durable that later threads should know (a decision, a preference, the state of ongoing work, a key fact), update that file with your file tools.',
      'Keep it under about 300 words of short Markdown bullets, rewrite or remove outdated points instead of appending, and never store secrets.',
      'Update it quietly. Mention it only if the user asks about memory.',
    )
  }
  return lines.join('\n')
}

function statMtime(file) {
  try {
    return fs.statSync(file).mtimeMs
  } catch {
    return -1
  }
}

/** Sync, cached lookup used from the prompt-assembly callback. */
export function createPromptSource({ home, inlineTokens = () => DEFAULT_INLINE_TOKENS, memory = () => true }) {
  const indexFile = path.join(home, 'projects', 'index.json')
  const cache = new Map()

  function readIndex() {
    try {
      const parsed = JSON.parse(fs.readFileSync(indexFile, 'utf8'))
      return Array.isArray(parsed.projects) ? parsed.projects : []
    } catch {
      return []
    }
  }

  /** Knowledge files with their stats, without reading their content. */
  function statKnowledge(dir) {
    let names = []
    try {
      names = fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isFile() && !e.name.startsWith('.')).map(e => e.name).sort()
    } catch {}
    const files = []
    for (const name of names) {
      try {
        const stat = fs.statSync(path.join(dir, name))
        files.push({ name, size: stat.size, mtime: stat.mtimeMs })
      } catch {}
    }
    return files
  }

  function textFor(entry, root) {
    const metaFile = path.join(root, META_DIR, META_FILE)
    const dir = path.join(root, META_DIR, KNOWLEDGE_DIR)
    const memoryFile = path.join(root, META_DIR, MEMORY_FILE)
    const metaTime = statMtime(metaFile)
    if (metaTime < 0) return undefined
    const budget = inlineTokens()
    const withMemory = memory() !== false
    // Key on every knowledge file's size and mtime, so a file edited in place
    // (which leaves the directory mtime alone) still refreshes the prompt.
    const stats = statKnowledge(dir)
    const key = [metaTime, withMemory ? statMtime(memoryFile) : 'off', budget, ...stats.map(f => `${f.name}\0${f.size}\0${f.mtime}`)].join('\n')
    const hit = cache.get(root)
    if (hit !== undefined && hit.key === key) return hit.text
    let text
    try {
      const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'))
      const files = []
      for (const f of stats) {
        // Check the size before reading: a huge file must not be pulled into memory.
        let content
        if (f.size <= MAX_FILE_BYTES) {
          try {
            content = decodeText(fs.readFileSync(path.join(dir, f.name)))
          } catch {}
        }
        files.push({ name: f.name, size: f.size, text: content })
      }
      let memoryText = ''
      if (withMemory) {
        try {
          memoryText = fs.readFileSync(memoryFile, 'utf8')
        } catch {}
      }
      text = renderProjectPrompt(
        { name: meta.name ?? path.basename(root), description: meta.description ?? '', instructions: meta.instructions ?? '', memory: memoryText },
        files,
        { inlineTokens: budget, knowledgeDir: dir, memoryFile: withMemory ? memoryFile : undefined },
      )
    } catch {
      text = ''
    }
    cache.set(root, { key, text })
    return text
  }

  return {
    /** Prompt text for the project containing `cwd`, or '' when there is none. */
    forCwd(cwd) {
      if (typeof cwd !== 'string' || cwd === '') return ''
      const target = canonicalPath(cwd)
      let best
      for (const entry of readIndex()) {
        if (typeof entry?.path !== 'string') continue
        const root = canonicalPath(entry.path)
        if (isInside(root, target) && (best === undefined || root.length > best.root.length)) best = { root, entry }
      }
      return best === undefined ? '' : (textFor(best.entry, best.root) ?? '')
    },
  }
}
