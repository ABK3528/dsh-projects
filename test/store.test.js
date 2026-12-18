import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

import { createOperations } from '../src/index.js'
import { createPromptSource, renderProjectPrompt } from '../src/prompt.js'
import { createStore, ProjectError, safeFileName } from '../src/store.js'

async function setup() {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-projects-')))
  const store = createStore({ home: path.join(root, 'home') })
  return { root, store }
}

test('create, update, list, remove', async () => {
  const { root, store } = await setup()
  const p = await store.create({ name: 'Alpha', description: 'd', instructions: 'be brief', parentDir: path.join(root, 'p') })
  assert.equal(p.name, 'Alpha')
  assert.equal(p.path, path.join(root, 'p', 'Alpha'))
  const again = await store.create({ name: 'Alpha', parentDir: path.join(root, 'p') })
  assert.equal(again.path, path.join(root, 'p', 'Alpha 2'))
  const up = await store.update(p.id, { instructions: 'be long', starred: true })
  assert.equal(up.instructions, 'be long')
  assert.equal(up.starred, true)
  assert.equal((await store.list()).length, 2)
  await store.remove(p.id, { removeData: true })
  assert.equal((await store.list()).length, 1)
  await assert.rejects(store.get(p.id), ProjectError)
})

test('adopting an existing folder keeps it and is idempotent', async () => {
  const { root, store } = await setup()
  const dir = path.join(root, 'repo')
  await fs.mkdir(dir)
  const a = await store.create({ name: 'Repo', path: dir })
  const b = await store.create({ name: 'Other name', path: dir })
  assert.equal(a.id, b.id)
  await assert.rejects(store.create({ name: 'x', path: path.join(root, 'nope') }), ProjectError)
})

test('knowledge files: add, token estimate, binary, remove, traversal', async () => {
  const { root, store } = await setup()
  const p = await store.create({ name: 'K', parentDir: root })
  let q = await store.addKnowledge(p.id, 'notes.md', Buffer.from('hello world, hello'))
  assert.equal(q.knowledge[0].lines, 1)
  q = await store.addKnowledge(p.id, 'three.txt', Buffer.from('a\nb\nc\n'))
  assert.equal(q.knowledge.find(f => f.name === 'three.txt').lines, 3)
  q = await store.removeKnowledge(p.id, 'three.txt')
  q = await store.addKnowledge(p.id, 'img.bin', Buffer.from([0, 1, 2, 3]))
  assert.equal(q.knowledge.length, 2)
  assert.equal(q.knowledge.find(f => f.name === 'notes.md').text, true)
  assert.equal(q.knowledge.find(f => f.name === 'img.bin').text, false)
  assert.ok(q.knowledgeTokens > 0)
  const read = await store.readKnowledge(p.id, 'notes.md')
  assert.equal(read.text, 'hello world, hello')
  q = await store.removeKnowledge(p.id, 'notes.md')
  assert.equal(q.knowledge.length, 1)
  assert.equal(safeFileName('../../etc/passwd'), 'passwd')
  assert.throws(() => safeFileName('..'), ProjectError)
  assert.throws(() => safeFileName('.hidden'), ProjectError)
})

test('findByCwd picks the deepest project and keeps archived ones', async () => {
  const { root, store } = await setup()
  const outer = await store.create({ name: 'Outer', parentDir: root })
  const inner = await store.create({ name: 'Inner', path: path.join(outer.path, 'sub') }).catch(() => undefined)
  assert.equal(inner, undefined) // sub does not exist yet
  await fs.mkdir(path.join(outer.path, 'sub'))
  const nested = await store.create({ name: 'Nested', path: path.join(outer.path, 'sub') })
  assert.equal((await store.findByCwd(path.join(outer.path, 'sub', 'deep'))).id, nested.id)
  assert.equal((await store.findByCwd(outer.path)).id, outer.id)
  assert.equal(await store.findByCwd(root), undefined)
  // Archiving only hides a project from the list, as in Claude.
  await store.update(outer.id, { archived: true })
  assert.equal((await store.findByCwd(outer.path)).id, outer.id)
})

test('prompt rendering inlines small knowledge and indexes large knowledge', () => {
  const project = { name: 'P', description: 'desc', instructions: 'rule one' }
  const files = [{ name: 'a.md', size: 10, text: 'AAA' }, { name: 'b.png', size: 5 }]
  const small = renderProjectPrompt(project, files, { inlineTokens: 100, knowledgeDir: '/k' })
  assert.match(small, /rule one/)
  assert.match(small, /### a\.md/)
  assert.match(small, /b\.png \(5 B, binary\)/)
  const big = renderProjectPrompt(project, files, { inlineTokens: 0, knowledgeDir: '/k' })
  assert.doesNotMatch(big, /### a\.md/)
  assert.match(big, /Read the relevant ones/)
  const fenced = renderProjectPrompt(project, [{ name: 'c.md', size: 8, text: '```js\nx\n```' }], { inlineTokens: 100, knowledgeDir: '/k' })
  assert.match(fenced, /````/)
})

test('prompt source follows edits and archive state', async () => {
  const { root, store } = await setup()
  const p = await store.create({ name: 'S', instructions: 'v1', parentDir: root })
  const source = createPromptSource({ home: store.home })
  assert.match(source.forCwd(path.join(p.path, 'x')), /v1/)
  await new Promise(r => setTimeout(r, 15))
  await store.update(p.id, { instructions: 'v2' })
  assert.match(source.forCwd(p.path), /v2/)
  await store.addKnowledge(p.id, 'k.txt', Buffer.from('knowledge body'))
  assert.match(source.forCwd(p.path), /knowledge body/)
  assert.equal(source.forCwd(root), '')
  await store.update(p.id, { archived: true })
  assert.match(source.forCwd(p.path), /knowledge body/)
})

test('operations validate input', async () => {
  const { root, store } = await setup()
  const ops = createOperations(store)
  await assert.rejects(ops.create({ name: '  ' }), ProjectError)
  const { project } = await ops.create({ name: 'Ops', parentDir: root })
  const { project: withFile } = await ops['knowledge/add']({ id: project.id, name: 'a.txt', data: Buffer.from('hi').toString('base64') })
  assert.equal(withFile.knowledge.length, 1)
  await assert.rejects(ops.update({}), ProjectError)
  await assert.rejects(ops.get({ id: 'missing' }), ProjectError)
})

test('symlinked folders match their real path', async () => {
  const { root, store } = await setup()
  await fs.mkdir(path.join(root, 'real', 'proj'), { recursive: true })
  await fs.symlink(path.join(root, 'real'), path.join(root, 'link'))
  // Adopted through the link, stored and reported by the real path.
  const p = await store.create({ name: 'Linked', instructions: 'via link', path: path.join(root, 'link', 'proj') })
  assert.equal(p.path, path.join(root, 'real', 'proj'))
  const same = await store.create({ name: 'Again', path: path.join(root, 'real', 'proj') })
  assert.equal(same.id, p.id)
  // A session cwd under either spelling finds the project.
  assert.equal((await store.findByCwd(path.join(root, 'link', 'proj', 'src')))?.id, p.id)
  assert.equal((await store.findByCwd(path.join(root, 'real', 'proj')))?.id, p.id)
  const source = createPromptSource({ home: store.home })
  assert.match(source.forCwd(path.join(root, 'link', 'proj')), /via link/)
})

test('project memory: stored in memory.md, edited by the UI or the agent, given to every thread', async () => {
  const { root, store } = await setup()
  const p = await store.create({ name: 'M', parentDir: root })
  assert.equal(p.memory, '')
  const source = createPromptSource({ home: store.home })
  const memoryFile = store.memoryFile(p.path)
  assert.match(source.forCwd(p.path), /project memory is empty/)
  assert.ok(source.forCwd(p.path).includes(memoryFile))
  const q = await store.update(p.id, { memory: '- The report is due Friday' })
  assert.equal(q.memory, '- The report is due Friday\n')
  assert.match(source.forCwd(p.path), /due Friday/)
  // The agent edits the file directly with its own tools.
  await new Promise(r => setTimeout(r, 15))
  await fs.writeFile(memoryFile, '- Due date moved to Monday\n')
  assert.match(source.forCwd(p.path), /moved to Monday/)
  assert.equal((await store.get(p.id)).memory, '- Due date moved to Monday\n')
  // Clearing removes the file.
  await store.update(p.id, { memory: '  ' })
  await assert.rejects(fs.access(memoryFile))
  // Memory can be turned off.
  const off = createPromptSource({ home: store.home, memory: () => false })
  assert.doesNotMatch(off.forCwd(p.path), /Project memory/)
})

test('new projects go to the configured projects folder', async () => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-projects-dir-')))
  let configured = path.join(root, 'code', 'dsh-workspaces')
  const store = createStore({ home: path.join(root, 'home'), parentDir: () => configured })
  assert.equal(store.parentDir, configured)
  const a = await store.create({ name: 'Alpha' })
  assert.equal(a.path, path.join(configured, 'Alpha'))
  const ops = createOperations(store)
  assert.equal((await ops.health({})).projectsDir, configured)
  configured = ''
  assert.equal(store.parentDir, path.join(os.homedir(), 'Documents', 'DSH Projects'))
  const b = await store.create({ name: 'Beta', parentDir: path.join(root, 'other') })
  assert.equal(b.path, path.join(root, 'other', 'Beta'))
  await fs.rm(root, { recursive: true, force: true })
})

test('prompt source sees knowledge files edited in place', async () => {
  const { root, store } = await setup()
  const p = await store.create({ name: 'E', parentDir: root })
  await store.addKnowledge(p.id, 'notes.txt', Buffer.from('first version'))
  const source = createPromptSource({ home: store.home })
  assert.match(source.forCwd(p.path), /first version/)
  // Edit the file directly (as an agent or editor would): project.json and the directory mtime stay the same.
  const file = path.join(store.knowledgeDir(p.path), 'notes.txt')
  await new Promise(r => setTimeout(r, 15))
  await fs.writeFile(file, 'second version, longer')
  assert.match(source.forCwd(p.path), /second version, longer/)
})

test('knowledge listing reflects files edited in place', async () => {
  const { root, store } = await setup()
  const p = await store.create({ name: 'L', parentDir: root })
  await store.addKnowledge(p.id, 'a.txt', Buffer.from('one two'))
  const first = (await store.get(p.id)).knowledge[0]
  await new Promise(r => setTimeout(r, 15))
  await fs.writeFile(path.join(store.knowledgeDir(p.path), 'a.txt'), 'one two three four five six seven eight')
  const second = (await store.get(p.id)).knowledge[0]
  assert.ok(second.size > first.size)
  assert.ok(second.tokens > first.tokens)
})

test('adding knowledge replaces a symlink instead of writing through it', async () => {
  const { root, store } = await setup()
  const p = await store.create({ name: 'Sym', parentDir: root })
  const outside = path.join(root, 'outside.txt')
  await fs.writeFile(outside, 'keep me')
  await fs.symlink(outside, path.join(store.knowledgeDir(p.path), 'link.txt'))
  await store.addKnowledge(p.id, 'link.txt', Buffer.from('new content'))
  assert.equal(await fs.readFile(outside, 'utf8'), 'keep me')
  assert.equal(await fs.readFile(path.join(store.knowledgeDir(p.path), 'link.txt'), 'utf8'), 'new content')
  const leftovers = (await fs.readdir(store.knowledgeDir(p.path))).filter(n => n.endsWith('.tmp'))
  assert.deepEqual(leftovers, [])
})

test('reading knowledge: missing files, symlinks and sanitized names', async () => {
  const { root, store } = await setup()
  const p = await store.create({ name: 'R', parentDir: root })
  await store.addKnowledge(p.id, 'a.txt', Buffer.from('hello'))
  const file = await store.readKnowledge(p.id, 'sub/../a.txt')
  assert.equal(file.name, 'a.txt')
  assert.equal(file.text, 'hello')
  await assert.rejects(store.readKnowledge(p.id, 'nope.txt'), e => e instanceof ProjectError && e.code === 'not-found')
  const outside = path.join(root, 'secret.txt')
  await fs.writeFile(outside, 'secret')
  await fs.symlink(outside, path.join(store.knowledgeDir(p.path), 'peek.txt'))
  await assert.rejects(store.readKnowledge(p.id, 'peek.txt'), e => e instanceof ProjectError && e.code === 'not-found')
})
