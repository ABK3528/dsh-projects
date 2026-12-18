// dsh-projects, browser half: a "Projects" entry in the left sidebar that opens
// a main panel with the project list and the project page (threads,
// instructions, knowledge).

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'

import { ApiError, call, fileToBase64 } from './api.js'
import { DICTS } from './i18n.js'
import { STYLE } from './styles.js'

export const name = 'dsh-projects'
export const inject = ['slots', 'locale']

const ID = 'dsh-projects'
const NS = 'dsh-projects'
const CAPACITY_TOKENS = 200000
const MAX_FILE_BYTES = 10 * 1024 * 1024
const EMPTY = Object.freeze({})
const noopSubscribe = () => () => {}

// ---------------------------------------------------------------- helpers

function normPath(p) {
  return typeof p === 'string' ? p.replace(/[\\/]+$/, '') : ''
}

function relativeTime(ms, lang) {
  if (!ms) return ''
  const diff = (ms - Date.now()) / 1000
  const rtf = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' })
  const steps = [[60, 'second'], [3600, 'minute', 60], [86400, 'hour', 3600], [2592000, 'day', 86400], [31536000, 'month', 2592000]]
  const abs = Math.abs(diff)
  if (abs < 60) return rtf.format(Math.round(diff), 'second')
  for (const [limit, unit, div] of steps.slice(1)) {
    if (abs < limit) return rtf.format(Math.round(diff / div), unit)
  }
  return rtf.format(Math.round(diff / 31536000), 'year')
}

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function ext(name) {
  const i = name.lastIndexOf('.')
  return i > 0 ? name.slice(i + 1, i + 5) : 'txt'
}

function message(error) {
  return error instanceof Error ? error.message : String(error)
}

// Read an observable `{ getSnapshot, subscribe }` from a ctx service, tolerating its absence.
function useObservable(source) {
  return useSyncExternalStore(source?.subscribe?.bind(source) ?? noopSubscribe, () => source?.getSnapshot?.() ?? EMPTY)
}

// ---------------------------------------------------------------- icons

function FolderIcon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 7.5A2.5 2.5 0 0 1 5.5 5h3.6l2 2.2h7.4A2.5 2.5 0 0 1 21 9.7v7.8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z" />
      <path d="M8 13h8M8 16h5" />
    </svg>
  )
}

function StarIcon({ filled }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
      <path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" />
    </svg>
  )
}

// ---------------------------------------------------------------- shared UI

function Dialog({ title, wide, onClose, children, footer }) {
  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="dp-overlay" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className={`dp-dialog${wide ? ' dp-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <h2 className="dp-h2" style={{ fontSize: 18 }}>{title}</h2>
        {children}
        {footer ? <div className="dp-dialog-foot">{footer}</div> : null}
      </div>
    </div>
  )
}

function Menu({ label, items }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  useEffect(() => {
    if (!open) return undefined
    const close = e => { if (!ref.current?.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])
  return (
    <div className="dp-menu" ref={ref}>
      <button type="button" className="dp-btn dp-ghost" aria-label={label} aria-haspopup="menu" onClick={() => setOpen(v => !v)}>⋯</button>
      {open ? (
        <div className="dp-menu-list" role="menu">
          {items.filter(Boolean).map(item => (
            <button key={item.label} type="button" role="menuitem" className={`dp-menu-item${item.danger ? ' dp-danger' : ''}`} onClick={() => { setOpen(false); item.onClick() }}>{item.label}</button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

// ---------------------------------------------------------------- page

function createPage(ctx, t) {
  const service = key => {
    try {
      return ctx.get(key)
    } catch {
      return undefined
    }
  }

  // Find, or register, the DSH workspace that backs a project folder.
  async function ensureWorkspace(project) {
    const workspaces = service('workspaces')
    if (workspaces === undefined) throw new Error('workspace service unavailable')
    const found = workspaces.list.getSnapshot().items.find(w => normPath(w.path) === normPath(project.path))
    if (found !== undefined) return found
    const created = await workspaces.create({ path: project.path })
    if (created.title !== project.name) {
      try {
        return await workspaces.rename(created.workspaceId, project.name)
      } catch {
        return created
      }
    }
    return created
  }

  function useLang() {
    const locale = service('locale')
    const snap = useObservable(locale)
    const active = snap?.active ?? 'en'
    return active === 'zh' ? 'zh-CN' : active
  }

  function useProjects() {
    const [state, setState] = useState({ loading: true, projects: [], error: null })
    // Reloads overlap (mount, window focus, after edits); only the newest may land,
    // or a slow older response would overwrite fresher data.
    const latest = useRef(0)
    const reload = useCallback(async () => {
      const seq = ++latest.current
      try {
        const { projects } = await call('list')
        if (seq === latest.current) setState({ loading: false, projects, error: null })
      } catch (error) {
        if (seq === latest.current) setState(s => ({ ...s, loading: false, error }))
      }
    }, [])
    useEffect(() => {
      void reload()
      const onFocus = () => { void reload() }
      window.addEventListener('focus', onFocus)
      return () => window.removeEventListener('focus', onFocus)
    }, [reload])
    const replace = useCallback(project => {
      setState(s => ({ ...s, projects: s.projects.some(p => p.id === project.id) ? s.projects.map(p => (p.id === project.id ? project : p)) : [...s.projects, project] }))
    }, [])
    const drop = useCallback(id => setState(s => ({ ...s, projects: s.projects.filter(p => p.id !== id) })), [])
    return { ...state, reload, replace, drop }
  }

  // ---- create dialog
  function CreateDialog({ onClose, onCreated }) {
    const [nameValue, setName] = useState('')
    const [description, setDescription] = useState('')
    const [mode, setMode] = useState('new')
    const [parentDir, setParentDir] = useState('')
    const [defaultDir, setDefaultDir] = useState('')
    useEffect(() => {
      let live = true
      call('health').then(h => { if (live && typeof h?.projectsDir === 'string') setDefaultDir(h.projectsDir) }, () => {})
      return () => { live = false }
    }, [])
    const [folder, setFolder] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState(null)
    const browse = async () => {
      try {
        const picked = await service('uiWorkspace')?.pickDirectory()
        if (picked) {
          setFolder(picked)
          if (nameValue.trim() === '') setName(picked.split(/[\\/]/).filter(Boolean).pop() ?? '')
        }
      } catch (e) {
        setError(message(e))
      }
    }
    const submit = async () => {
      setBusy(true)
      setError(null)
      try {
        const body = { name: nameValue, description }
        if (mode === 'existing') body.path = folder.trim()
        else if (parentDir.trim() !== '') body.parentDir = parentDir.trim()
        const { project } = await call('create', body)
        try {
          await ensureWorkspace(project)
        } catch {}
        onCreated(project)
      } catch (e) {
        setError(message(e))
        setBusy(false)
      }
    }
    const canSubmit = nameValue.trim() !== '' && (mode === 'new' || folder.trim() !== '') && !busy
    return (
      <Dialog title={t('create.title')} onClose={onClose} footer={<>
        <button type="button" className="dp-btn" onClick={onClose}>{t('common.cancel')}</button>
        <button type="button" className="dp-btn dp-primary" disabled={!canSubmit} onClick={submit}>{busy ? t('common.saving') : t('create.submit')}</button>
      </>}>
        <label className="dp-label" htmlFor="dp-name">{t('create.name')}</label>
        <input id="dp-name" className="dp-input" autoFocus value={nameValue} placeholder={t('create.namePlaceholder')} onChange={e => setName(e.target.value)} maxLength={120} />
        <label className="dp-label" htmlFor="dp-desc">{t('create.description')}</label>
        <textarea id="dp-desc" className="dp-textarea" value={description} placeholder={t('create.descriptionPlaceholder')} onChange={e => setDescription(e.target.value)} />
        <span className="dp-label">{t('create.location')}</span>
        <label className="dp-radio"><input type="radio" checked={mode === 'new'} onChange={() => setMode('new')} />{t('create.newFolder')}</label>
        {mode === 'new' ? <input className="dp-input" value={parentDir} placeholder={defaultDir ? t('create.parentPlaceholderDir', { dir: defaultDir }) : t('create.parentPlaceholder')} onChange={e => setParentDir(e.target.value)} /> : null}
        <label className="dp-radio"><input type="radio" checked={mode === 'existing'} onChange={() => setMode('existing')} />{t('create.existingFolder')}</label>
        {mode === 'existing' ? (
          <div className="dp-row">
            <input className="dp-input" value={folder} placeholder={t('create.pathPlaceholder')} onChange={e => setFolder(e.target.value)} />
            <button type="button" className="dp-btn" onClick={browse}>{t('create.browse')}</button>
          </div>
        ) : null}
        {error ? <div className="dp-error">{error}</div> : null}
      </Dialog>
    )
  }

  // ---- list view
  function ProjectList({ data, onOpen }) {
    const lang = useLang()
    const [query, setQuery] = useState('')
    const [sort, setSort] = useState('activity')
    const [showArchived, setShowArchived] = useState(false)
    const [creating, setCreating] = useState(false)
    const workspaces = useObservable(service('workspaces')?.list)
    const sessions = useObservable(service('sessions')?.list)
    // Per folder: thread count and the latest thread activity, so "Updated" and the
    // activity sort follow conversations as well as project edits, as in Claude.
    const activity = useMemo(() => {
      const map = new Map()
      for (const w of workspaces.items ?? []) {
        let threads = 0
        let last = 0
        for (const id of w.sessionIds) {
          const s = sessions.byId?.[id]
          if (s === undefined || s.blank || s.parentId !== undefined) continue
          threads++
          if (s.updatedAt > last) last = s.updatedAt
        }
        map.set(normPath(w.path), { threads, last })
      }
      return map
    }, [workspaces, sessions])
    const lastActive = p => Math.max(p.updatedAt, activity.get(normPath(p.path))?.last ?? 0)

    const visible = data.projects
      .filter(p => showArchived || !p.archived)
      .filter(p => {
        const q = query.trim().toLowerCase()
        return q === '' || p.name.toLowerCase().includes(q) || p.description.toLowerCase().includes(q)
      })
      .sort((a, b) => {
        if (a.starred !== b.starred) return a.starred ? -1 : 1
        if (sort === 'name') return a.name.localeCompare(b.name, lang)
        if (sort === 'created') return b.createdAt - a.createdAt
        return lastActive(b) - lastActive(a)
      })

    return (
      <div className="dp-wrap">
        <div className="dp-row">
          <h1 className="dp-h1 dp-grow">{t('title')}</h1>
          <button type="button" className="dp-btn dp-primary" onClick={() => setCreating(true)}>+ {t('list.new')}</button>
        </div>
        <div className="dp-toolbar">
          <input className="dp-input dp-grow" value={query} placeholder={t('list.search')} onChange={e => setQuery(e.target.value)} aria-label={t('list.search')} />
          <select className="dp-select" value={sort} onChange={e => setSort(e.target.value)} aria-label="sort">
            <option value="activity">{t('list.sort.activity')}</option>
            <option value="name">{t('list.sort.name')}</option>
            <option value="created">{t('list.sort.created')}</option>
          </select>
          <label className="dp-check" style={{ marginTop: 0 }}><input type="checkbox" checked={showArchived} onChange={e => setShowArchived(e.target.checked)} />{t('list.showArchived')}</label>
        </div>
        {data.error ? (
          <div className="dp-error">{data.error instanceof ApiError && (data.error.code === 'unavailable' || data.error.status === 404) ? t('list.unavailable') : t('list.loadError', { error: message(data.error) })}</div>
        ) : null}
        {!data.loading && data.projects.length === 0 && !data.error ? <div className="dp-empty">{t('list.empty')}</div> : null}
        {data.projects.length > 0 && visible.length === 0 ? <div className="dp-empty">{t('list.noMatch')}</div> : null}
        <div className="dp-grid">
          {visible.map(p => (
            <button type="button" key={p.id} className="dp-card" onClick={() => onOpen(p.id)}>
              <div className="dp-row">
                <span className="dp-card-title dp-grow">{p.name}</span>
                {p.starred ? <span className="dp-star"><StarIcon filled /></span> : null}
              </div>
              <div className="dp-card-desc">{p.description}</div>
              <div className="dp-row dp-faint">
                <span className="dp-grow">{t('list.updated', { time: relativeTime(lastActive(p), lang) })}</span>
                {activity.has(normPath(p.path)) ? <span>{t('list.threads', { n: activity.get(normPath(p.path)).threads })}</span> : null}
                {p.archived ? <span className="dp-tag">{t('list.archived')}</span> : null}
                {p.missing ? <span className="dp-tag dp-warn">{t('list.missing')}</span> : null}
              </div>
            </button>
          ))}
        </div>
        {creating ? <CreateDialog onClose={() => setCreating(false)} onCreated={p => { data.replace(p); setCreating(false); onOpen(p.id) }} /> : null}
      </div>
    )
  }

  // ---- detail view pieces
  function EditDetailsDialog({ project, onClose, onSaved }) {
    const [nameValue, setName] = useState(project.name)
    const [description, setDescription] = useState(project.description)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState(null)
    const save = async () => {
      setBusy(true)
      try {
        const { project: next } = await call('update', { id: project.id, name: nameValue, description })
        if (next.name !== project.name) {
          const ws = service('workspaces')?.list.getSnapshot().items.find(w => normPath(w.path) === normPath(project.path))
          if (ws) await service('workspaces').rename(ws.workspaceId, next.name).catch(() => {})
        }
        onSaved(next)
      } catch (e) {
        setError(message(e))
        setBusy(false)
      }
    }
    return (
      <Dialog title={t('edit.title')} onClose={onClose} footer={<>
        <button type="button" className="dp-btn" onClick={onClose}>{t('common.cancel')}</button>
        <button type="button" className="dp-btn dp-primary" disabled={busy || nameValue.trim() === ''} onClick={save}>{busy ? t('common.saving') : t('common.save')}</button>
      </>}>
        <label className="dp-label" htmlFor="dp-ename">{t('create.name')}</label>
        <input id="dp-ename" className="dp-input" autoFocus value={nameValue} onChange={e => setName(e.target.value)} maxLength={120} />
        <label className="dp-label" htmlFor="dp-edesc">{t('create.description')}</label>
        <textarea id="dp-edesc" className="dp-textarea" value={description} onChange={e => setDescription(e.target.value)} />
        {error ? <div className="dp-error">{error}</div> : null}
      </Dialog>
    )
  }

  function InstructionsDialog({ project, onClose, onSaved }) {
    const [text, setText] = useState(project.instructions)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState(null)
    const save = async () => {
      setBusy(true)
      try {
        const { project: next } = await call('update', { id: project.id, instructions: text })
        onSaved(next)
      } catch (e) {
        setError(message(e))
        setBusy(false)
      }
    }
    return (
      <Dialog wide title={t('instructions.dialog')} onClose={onClose} footer={<>
        <button type="button" className="dp-btn" onClick={onClose}>{t('common.cancel')}</button>
        <button type="button" className="dp-btn dp-primary" disabled={busy} onClick={save}>{busy ? t('common.saving') : t('instructions.save')}</button>
      </>}>
        <p className="dp-muted" style={{ fontSize: 13 }}>{t('instructions.hint', { name: project.name })}</p>
        <textarea className="dp-textarea" autoFocus style={{ minHeight: 320 }} value={text} placeholder={t('instructions.placeholder')} onChange={e => setText(e.target.value)} />
        {error ? <div className="dp-error">{error}</div> : null}
      </Dialog>
    )
  }

  function TextKnowledgeDialog({ project, onClose, onSaved }) {
    const [title, setTitle] = useState('')
    const [text, setText] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState(null)
    const save = async () => {
      setBusy(true)
      try {
        const base = title.trim().replace(/[\\/:*?"<>|]/g, ' ').replace(/^\.+/, '')
        const fileName = /\.[a-z0-9]{1,6}$/i.test(base) ? base : `${base}.md`
        const { project: next } = await call('knowledge/add-text', { id: project.id, name: fileName, text })
        onSaved(next)
      } catch (e) {
        setError(message(e))
        setBusy(false)
      }
    }
    return (
      <Dialog wide title={t('knowledge.addText')} onClose={onClose} footer={<>
        <button type="button" className="dp-btn" onClick={onClose}>{t('common.cancel')}</button>
        <button type="button" className="dp-btn dp-primary" disabled={busy || title.trim() === '' || text.trim() === ''} onClick={save}>{busy ? t('common.saving') : t('knowledge.submitText')}</button>
      </>}>
        <label className="dp-label" htmlFor="dp-ktitle">{t('knowledge.textTitle')}</label>
        <input id="dp-ktitle" className="dp-input" autoFocus value={title} placeholder={t('knowledge.textTitlePlaceholder')} onChange={e => setTitle(e.target.value)} />
        <label className="dp-label" htmlFor="dp-ktext">{t('knowledge.textContent')}</label>
        <textarea id="dp-ktext" className="dp-textarea" style={{ minHeight: 260 }} value={text} placeholder={t('knowledge.textContentPlaceholder')} onChange={e => setText(e.target.value)} />
        {error ? <div className="dp-error">{error}</div> : null}
      </Dialog>
    )
  }

  function PreviewDialog({ project, file, onClose }) {
    const [state, setState] = useState({ loading: true })
    useEffect(() => {
      // Ignore the answer once the dialog closed or switched to another file.
      let live = true
      setState({ loading: true })
      call('knowledge/read', { id: project.id, name: file.name })
        .then(value => { if (live) setState({ loading: false, text: value.text }) })
        .catch(error => { if (live) setState({ loading: false, error: message(error) }) })
      return () => { live = false }
    }, [project.id, file.name])
    return (
      <Dialog wide title={file.name} onClose={onClose} footer={<button type="button" className="dp-btn" onClick={onClose}>{t('common.close')}</button>}>
        <div className="dp-faint">{formatSize(file.size)}{file.text ? ` · ${t('knowledge.tokens', { n: file.tokens.toLocaleString() })}` : ''}</div>
        {state.error ? <div className="dp-error">{state.error}</div> : null}
        {!state.loading && state.text === null ? <div className="dp-notice">{t('knowledge.noPreview')}</div> : null}
        {typeof state.text === 'string' ? <pre className="dp-pre">{state.text}</pre> : null}
      </Dialog>
    )
  }

  function RemoveDialog({ project, onClose, onRemoved }) {
    const [removeData, setRemoveData] = useState(true)
    const [removeWorkspace, setRemoveWorkspace] = useState(false)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState(null)
    const submit = async () => {
      setBusy(true)
      try {
        await call('remove', { id: project.id, removeData })
        if (removeWorkspace) {
          const ws = service('workspaces')?.list.getSnapshot().items.find(w => normPath(w.path) === normPath(project.path))
          if (ws) await service('workspaces').delete(ws.workspaceId).catch(() => {})
        }
        onRemoved()
      } catch (e) {
        setError(message(e))
        setBusy(false)
      }
    }
    return (
      <Dialog title={t('remove.title')} onClose={onClose} footer={<>
        <button type="button" className="dp-btn" onClick={onClose}>{t('common.cancel')}</button>
        <button type="button" className="dp-btn dp-danger dp-primary" disabled={busy} onClick={submit}>{t('remove.submit')}</button>
      </>}>
        <p className="dp-muted" style={{ fontSize: 13 }}>{t('remove.body')}</p>
        <label className="dp-check"><input type="checkbox" checked={removeData} onChange={e => setRemoveData(e.target.checked)} />{t('remove.data')}</label>
        <label className="dp-check"><input type="checkbox" checked={removeWorkspace} onChange={e => setRemoveWorkspace(e.target.checked)} />{t('remove.workspace')}</label>
        {error ? <div className="dp-error">{error}</div> : null}
      </Dialog>
    )
  }

  function Threads({ project, workspace }) {
    const lang = useLang()
    const sessions = useObservable(service('sessions')?.list)
    const wsState = useObservable(service('workspaces')?.list)
    const [query, setQuery] = useState('')
    const [showArchived, setShowArchived] = useState(false)
    const [draft, setDraft] = useState('')
    const [sending, setSending] = useState(false)
    const [error, setError] = useState(null)
    const archived = new Set(wsState.archivedSessionIds ?? [])
    const pinned = new Set(wsState.pinnedSessionIds ?? [])
    const rows = (workspace?.sessionIds ?? [])
      .map(id => sessions.byId?.[id])
      .filter(s => s !== undefined && !s.blank && s.origin !== 'side' && s.parentId === undefined)
      .filter(s => showArchived || !archived.has(s.id))
      .filter(s => query.trim() === '' || s.displayTitle.toLowerCase().includes(query.trim().toLowerCase()))
      .sort((a, b) => (pinned.has(a.id) === pinned.has(b.id) ? b.updatedAt - a.updatedAt : pinned.has(a.id) ? -1 : 1))

    // Like Claude's project composer: create the thread, open it and send the
    // message. If sending fails (no model selected, for example), the text is
    // put in the new thread's composer instead, so nothing is lost.
    const start = async () => {
      if (sending) return
      setError(null)
      const prompt = draft.trim()
      const nav = service('uiWorkspace')
      let target
      try {
        target = workspace ?? (await ensureWorkspace(project))
        if (nav === undefined) throw new Error('workspace UI unavailable')
      } catch (e) {
        setError(message(e))
        return
      }
      if (prompt === '') {
        nav.startSession(target.workspaceId)
        return
      }
      setSending(true)
      try {
        const sessionId = await nav.connectWorkspace(target.workspaceId)
        setDraft('')
        nav.openSession(sessionId)
        await service('sessions').using(sessionId, { source: 'dshProjects' }, async reference => {
          await reference.ready
          const result = await reference.binding.session.prompt([{ type: 'text', text: prompt }], 'queue')
          if (!result.ok) throw new Error(result.error?.message ?? result.error?.code ?? 'rejected')
        })
      } catch (e) {
        console.warn('[dsh-projects] send failed; leaving the message in the composer', e)
        setError(t('detail.sendFallback', { error: message(e) }))
        nav.startSession(target.workspaceId, { prompt, whenDraftExists: 'replace' })
      } finally {
        setSending(false)
      }
    }
    const act = fn => async e => {
      e.stopPropagation()
      try {
        await fn()
      } catch (err) {
        setError(message(err))
      }
    }
    const ui = service('uiWorkspace')
    // Pin through uiWorkspace so the sidebar order follows. Archive through the
    // plain workspaces service: uiWorkspace would also clear the current
    // selection, which navigates away from this page.
    const ws = ui ?? service('workspaces')
    const store = service('workspaces') ?? ui
    return (
      <div>
        <div className="dp-composer">
          <textarea value={draft} placeholder={t('detail.composer')} onChange={e => setDraft(e.target.value)} disabled={sending}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void start() } }} />
          <div className="dp-row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="dp-btn dp-primary" onClick={start} disabled={project.missing || sending}>{sending ? t('detail.sending') : t('detail.newThread')}</button>
          </div>
        </div>
        {error ? <div className="dp-error">{error}</div> : null}
        <div className="dp-toolbar">
          <h2 className="dp-h2 dp-grow">{t('detail.threads')}</h2>
          <input className="dp-input" style={{ maxWidth: 220 }} value={query} placeholder={t('detail.threadSearch')} onChange={e => setQuery(e.target.value)} />
          <label className="dp-check" style={{ marginTop: 0 }}><input type="checkbox" checked={showArchived} onChange={e => setShowArchived(e.target.checked)} />{t('detail.showArchivedThreads')}</label>
        </div>
        {rows.length === 0 ? <div className="dp-empty" style={{ padding: 28 }}>{t('detail.noThreads')}</div> : null}
        {rows.map(s => (
          <div key={s.id} className="dp-thread" role="button" tabIndex={0} onClick={() => ui?.openSession(s.id)} onKeyDown={e => { if (e.key === 'Enter') ui?.openSession(s.id) }}>
            {s.running ? <span className="dp-dot" title={t('detail.running')} /> : null}
            <div className="dp-grow">
              <div className="dp-thread-title">{pinned.has(s.id) ? '📌 ' : ''}{s.displayTitle}</div>
              <div className="dp-faint">{t('detail.lastMessage', { time: relativeTime(s.updatedAt, lang) })}{archived.has(s.id) ? ` · ${t('list.archived')}` : ''}</div>
            </div>
            <div className="dp-actions dp-row">
              {pinned.has(s.id)
                ? <button type="button" className="dp-btn dp-small dp-ghost" onClick={act(() => ws.unpinSession(s.id))}>{t('detail.unpin')}</button>
                : <button type="button" className="dp-btn dp-small dp-ghost" onClick={act(() => ws.pinSession(s.id))}>{t('detail.pin')}</button>}
              {archived.has(s.id)
                ? <button type="button" className="dp-btn dp-small dp-ghost" onClick={act(() => store.unarchiveSession(s.id))}>{t('detail.unarchiveThread')}</button>
                : <button type="button" className="dp-btn dp-small dp-ghost" onClick={act(() => store.archiveSession(s.id, { stopActivity: false }))}>{t('detail.archiveThread')}</button>}
            </div>
          </div>
        ))}
      </div>
    )
  }

  function Knowledge({ project, inlineTokens, onChange }) {
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState(null)
    const [drag, setDrag] = useState(false)
    const [textOpen, setTextOpen] = useState(false)
    const [preview, setPreview] = useState(null)
    const input = useRef(null)
    const pct = Math.min(100, Math.round((project.knowledgeTokens / CAPACITY_TOKENS) * 1000) / 10)

    const upload = async files => {
      setBusy(true)
      setError(null)
      let latest = project
      const skipped = []
      try {
        for (const file of files) {
          if (file.size > MAX_FILE_BYTES) {
            skipped.push(t('knowledge.tooLarge', { name: file.name }))
            continue
          }
          const data = await fileToBase64(file)
          latest = (await call('knowledge/add', { id: project.id, name: file.name, data })).project
        }
        onChange(latest)
        if (skipped.length > 0) setError(skipped.join(' '))
      } catch (e) {
        onChange(latest)
        setError(message(e))
      } finally {
        setBusy(false)
      }
    }
    const remove = async (e, file) => {
      e.stopPropagation()
      try {
        onChange((await call('knowledge/remove', { id: project.id, name: file.name })).project)
      } catch (err) {
        setError(message(err))
      }
    }
    return (
      <div className={`dp-panel${drag ? ' dp-drop' : ''}`}
        onDragOver={e => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); setDrag(true) } }}
        onDragLeave={() => setDrag(false)}
        onDrop={e => { if (e.dataTransfer?.files?.length) { e.preventDefault(); setDrag(false); void upload([...e.dataTransfer.files]) } }}>
        <div className="dp-row">
          <h2 className="dp-h2 dp-grow">{t('knowledge.title')}</h2>
          <Menu label={t('knowledge.addFiles')} items={[
            { label: t('knowledge.addFiles'), onClick: () => input.current?.click() },
            { label: t('knowledge.addText'), onClick: () => setTextOpen(true) },
          ]} />
        </div>
        <input ref={input} type="file" multiple hidden onChange={e => { const files = [...(e.target.files ?? [])]; e.target.value = ''; if (files.length) void upload(files) }} />
        {project.knowledge.length > 0 ? (
          <>
            <div className="dp-bar"><div style={{ width: `${Math.max(pct, 1)}%` }} /></div>
            <div className="dp-faint">{t('knowledge.capacity', { pct })}</div>
            <div className="dp-faint" style={{ marginBottom: 8 }}>{project.knowledgeTokens <= inlineTokens ? t('knowledge.inline') : t('knowledge.onDemand')}</div>
          </>
        ) : <p className="dp-muted" style={{ fontSize: 13 }}>{drag ? t('knowledge.drop') : t('knowledge.empty')}</p>}
        {project.knowledge.map(f => (
          <div key={f.name} className="dp-file" role="button" tabIndex={0} onClick={() => setPreview(f)} onKeyDown={e => { if (e.key === 'Enter') setPreview(f) }}>
            <span className="dp-file-icon">{ext(f.name)}</span>
            <div className="dp-grow">
              <div className="dp-file-name" title={f.name}>{f.name}</div>
              <div className="dp-faint">{f.text ? t('knowledge.lines', { n: f.lines.toLocaleString() }) : `${formatSize(f.size)} · ${t('knowledge.binary')}`}</div>
            </div>
            <span className="dp-actions"><button type="button" className="dp-btn dp-small dp-ghost" aria-label={t('knowledge.remove')} onClick={e => remove(e, f)}>✕</button></span>
          </div>
        ))}
        <div className="dp-row" style={{ marginTop: 10 }}>
          <button type="button" className="dp-btn dp-small" disabled={busy || project.missing} onClick={() => input.current?.click()}>{busy ? t('common.saving') : `+ ${t('knowledge.addFiles')}`}</button>
          <button type="button" className="dp-btn dp-small dp-ghost" disabled={project.missing} onClick={() => setTextOpen(true)}>{t('knowledge.addText')}</button>
        </div>
        {error ? <div className="dp-error">{error}</div> : null}
        {textOpen ? <TextKnowledgeDialog project={project} onClose={() => setTextOpen(false)} onSaved={p => { onChange(p); setTextOpen(false) }} /> : null}
        {preview ? <PreviewDialog project={project} file={preview} onClose={() => setPreview(null)} /> : null}
      </div>
    )
  }

  function MemoryDialog({ project, onClose, onSaved }) {
    const [text, setText] = useState(project.memory)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState(null)
    const save = async value => {
      setBusy(true)
      try {
        onSaved((await call('update', { id: project.id, memory: value })).project)
      } catch (e) {
        setError(message(e))
        setBusy(false)
      }
    }
    return (
      <Dialog wide title={t('memory.dialog')} onClose={onClose} footer={<>
        <button type="button" className="dp-btn dp-danger" style={{ marginRight: 'auto' }} disabled={busy || project.memory === ''} onClick={() => save('')}>{t('memory.clear')}</button>
        <button type="button" className="dp-btn" onClick={onClose}>{t('common.cancel')}</button>
        <button type="button" className="dp-btn dp-primary" disabled={busy} onClick={() => save(text)}>{busy ? t('common.saving') : t('common.save')}</button>
      </>}>
        <p className="dp-muted" style={{ fontSize: 13 }}>{t('memory.hint')}</p>
        <textarea className="dp-textarea" autoFocus style={{ minHeight: 280 }} value={text} placeholder={t('memory.placeholder')} onChange={e => setText(e.target.value)} />
        {error ? <div className="dp-error">{error}</div> : null}
      </Dialog>
    )
  }

  function Memory({ project, enabled, onEdit }) {
    const lang = useLang()
    return (
      <div className="dp-panel">
        <div className="dp-row">
          <h2 className="dp-h2 dp-grow">{t('memory.title')}</h2>
          {enabled ? <button type="button" className="dp-btn dp-small dp-ghost" disabled={project.missing} onClick={onEdit}>{t('memory.edit')}</button> : null}
        </div>
        {!enabled ? <p className="dp-muted" style={{ fontSize: 13 }}>{t('memory.off')}</p>
          : project.memory.trim() === '' ? <p className="dp-muted" style={{ fontSize: 13 }}>{t('memory.empty')}</p>
            : <>
              <div className="dp-instr" onClick={onEdit}>{project.memory}</div>
              <div className="dp-faint" style={{ marginTop: 6 }}>{t('memory.updated', { time: relativeTime(project.memoryUpdatedAt, lang) })}</div>
            </>}
      </div>
    )
  }

  function ProjectDetail({ project, inlineTokens, memoryEnabled, onBack, onChange, onRemoved }) {
    const wsState = useObservable(service('workspaces')?.list)
    const workspace = (wsState.items ?? []).find(w => normPath(w.path) === normPath(project.path))
    const [dialog, setDialog] = useState(null)
    const [error, setError] = useState(null)
    const update = async patch => {
      try {
        onChange((await call('update', { id: project.id, ...patch })).project)
      } catch (e) {
        setError(message(e))
      }
    }
    return (
      <div className="dp-wrap">
        <button type="button" className="dp-back" onClick={onBack}>← {t('detail.back')}</button>
        <div className="dp-row">
          <h1 className="dp-h1 dp-grow" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{project.name}</h1>
          <button type="button" className={`dp-btn dp-ghost${project.starred ? ' dp-star' : ''}`} title={project.starred ? t('detail.unstar') : t('detail.star')} aria-label={project.starred ? t('detail.unstar') : t('detail.star')} onClick={() => update({ starred: !project.starred })}><StarIcon filled={project.starred} /></button>
          <Menu label="menu" items={[
            { label: t('detail.edit'), onClick: () => setDialog('edit') },
            { label: project.archived ? t('detail.unarchive') : t('detail.archive'), onClick: () => update({ archived: !project.archived }) },
            { label: t('detail.remove'), danger: true, onClick: () => setDialog('remove') },
          ]} />
        </div>
        {project.description ? <p className="dp-muted" style={{ whiteSpace: 'pre-wrap', marginTop: 6 }}>{project.description}</p> : null}
        {project.archived ? <div className="dp-notice">{t('detail.archivedNotice')}</div> : null}
        {project.missing ? <div className="dp-error">{t('detail.missingNotice', { path: project.path })}</div> : null}
        {!project.missing && workspace === undefined ? (
          <div className="dp-notice"><span className="dp-grow">{t('detail.noWorkspace')}</span>
            <button type="button" className="dp-btn dp-small" onClick={() => ensureWorkspace(project).catch(e => setError(message(e)))}>{t('detail.addWorkspace')}</button></div>
        ) : null}
        {error ? <div className="dp-error">{error}</div> : null}
        <div className="dp-detail">
          <Threads project={project} workspace={workspace} />
          <div className="dp-side">
            <Memory project={project} enabled={memoryEnabled} onEdit={() => setDialog('memory')} />
            <div className="dp-panel">
              <div className="dp-row">
                <h2 className="dp-h2 dp-grow">{t('instructions.title')}</h2>
                {project.instructions ? <button type="button" className="dp-btn dp-small dp-ghost" onClick={() => setDialog('instructions')}>{t('instructions.edit')}</button> : null}
              </div>
              {project.instructions
                ? <div className="dp-instr" onClick={() => setDialog('instructions')}>{project.instructions}</div>
                : <>
                  <p className="dp-muted" style={{ fontSize: 13 }}>{t('instructions.empty')}</p>
                  <button type="button" className="dp-btn dp-small" disabled={project.missing} onClick={() => setDialog('instructions')}>{t('instructions.add')}</button>
                </>}
            </div>
            <Knowledge project={project} inlineTokens={inlineTokens} onChange={onChange} />
            <div className="dp-panel">
              <div className="dp-row"><h2 className="dp-h2 dp-grow">{t('detail.folder')}</h2>
                <button type="button" className="dp-btn dp-small dp-ghost" onClick={() => navigator.clipboard?.writeText(project.path)}>{t('detail.copyPath')}</button></div>
              <div className="dp-path" style={{ marginTop: 8 }}>{project.path}</div>
            </div>
          </div>
        </div>
        {dialog === 'edit' ? <EditDetailsDialog project={project} onClose={() => setDialog(null)} onSaved={p => { onChange(p); setDialog(null) }} /> : null}
        {dialog === 'memory' ? <MemoryDialog project={project} onClose={() => setDialog(null)} onSaved={p => { onChange(p); setDialog(null) }} /> : null}
        {dialog === 'instructions' ? <InstructionsDialog project={project} onClose={() => setDialog(null)} onSaved={p => { onChange(p); setDialog(null) }} /> : null}
        {dialog === 'remove' ? <RemoveDialog project={project} onClose={() => setDialog(null)} onRemoved={() => { setDialog(null); onRemoved() }} /> : null}
      </div>
    )
  }

  return function ProjectsPage() {
    useLang() // re-render on language change
    const data = useProjects()
    const [openId, setOpenId] = useState(null)
    const [inlineTokens, setInlineTokens] = useState(32000)
    const [memoryEnabled, setMemoryEnabled] = useState(true)
    useEffect(() => {
      call('health').then(v => {
        if (Number.isFinite(v?.inlineTokens)) setInlineTokens(v.inlineTokens)
        if (typeof v?.memory === 'boolean') setMemoryEnabled(v.memory)
      }).catch(() => {})
    }, [])
    const project = openId === null ? undefined : data.projects.find(p => p.id === openId)
    return (
      <div className="dp-root" data-plugin={ID}>
        {project
          ? <ProjectDetail project={project} inlineTokens={inlineTokens} memoryEnabled={memoryEnabled} onBack={() => setOpenId(null)} onChange={data.replace}
            onRemoved={() => { data.drop(project.id); setOpenId(null) }} />
          : <ProjectList data={data} onOpen={id => setOpenId(id)} />}
      </div>
    )
  }
}

// ---------------------------------------------------------------- plugin entry

export function apply(ctx) {
  ctx.effect(function* () {
    yield ctx.locale.register(NS, DICTS)
    const t = ctx.locale.bind(NS)
    const style = document.createElement('style')
    style.dataset.plugin = ID
    style.textContent = STYLE
    document.head.appendChild(style)
    yield () => style.remove()

    const Page = createPage(ctx, t)
    yield ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: ID, locale: NS }, Page))
    yield ctx.slots.inject('sidebar.panellist', () => ctx.slots.register(
      { name: 'sidebar.panellist', id: ID, order: 15, label: () => t('title'), locale: NS },
      props => <FolderIcon size={typeof props?.size === 'number' ? props.size : 18} />,
    ))
  }, 'dsh-projects client lifecycle')
}
