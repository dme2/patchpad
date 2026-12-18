import { mapTracks, projectSchema, type Kind, type Project } from '../shared/model.ts'

type Document = { id: string; revision: number; project: Project }
type Recent = { id: string; title: string }
export type ProjectSummary = Recent & {
  revision: number
  created: number | null
  modified: number
  kinds: Kind[]
  tempo: number
}
export type Library = { scope: 'all' | 'device'; canUnlock: boolean; projects: ProjectSummary[] }
export type SaveState = 'saved' | 'saving' | 'offline' | 'conflict' | 'error' | 'deleted'
export type Edit = (current: Project) => Project

export class HttpError extends Error {
  status: number
  code?: string
  constructor(message: string, status: number, code?: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

async function json<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init)
  const result = await response.json()
  if (!response.ok) throw new HttpError(result.error || 'Request failed', response.status, result.code)
  return result
}
const body = (data: unknown) => ({
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(data),
})
const base = new URL(document.baseURI).pathname
const route = location.pathname.slice(base.length)
export const isLibraryPage = /^projects\/?$/.test(route)
export const projectUrl = (id: string) => new URL('p/' + id, document.baseURI).href
export const storagePrefix = base === '/' ? 'patchpad:' : 'patchpad:' + base + ':'
const recentKey = storagePrefix + 'recent'
const deletions =
  typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel(storagePrefix + 'deleted')
function storedRecent(): Recent[] | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(recentKey) || 'null')
    if (Array.isArray(value))
      return value.filter(
        (i) =>
          typeof i?.title === 'string' &&
          typeof i.id === 'string' &&
          /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(i.id),
      )
  } catch {
    /* private browsing */
  }
}
export function recent() {
  return storedRecent() ?? []
}
function remember(id: string, title: string) {
  const list = [{ id, title }, ...recent().filter((i) => i.id !== id)]
  try {
    localStorage.setItem(recentKey, JSON.stringify(list))
  } catch {
    /* private browsing */
  }
}

function removeShortcuts(ids: Set<string>) {
  if (!ids.size) return
  try {
    const list = recent()
    const kept = list.filter((entry) => !ids.has(entry.id))
    if (kept.length !== list.length) localStorage.setItem(recentKey, JSON.stringify(kept))
  } catch {
    /* private browsing */
  }
}

export async function deleteProject(id: string, revision: number) {
  const deleted = await json<{ id: string }>('api/projects/' + id, {
    method: 'DELETE',
    ...body({ revision }),
  })
  if (deleted.id !== id) throw new Error('Could not verify deletion.')
  removeShortcuts(new Set([id]))
  try {
    localStorage.removeItem(storagePrefix + 'draft:' + id)
  } catch {
    /* private browsing */
  }
  deletions?.postMessage(id)
}

export async function listProjects(signal: AbortSignal, current?: string, password?: string) {
  const ids = new Set(recent().map((entry) => entry.id))
  if (current) ids.add(current)
  const result = await json<Library>('api/projects/list', {
    method: 'POST',
    ...body({ ids: [...ids], password }),
    signal,
  })
  // Only prune missing IDs from this request. Another tab may have opened a board since then.
  for (const p of result.projects) ids.delete(p.id)
  if (!signal.aborted) removeShortcuts(ids)
  return result
}

export async function createProject(blank: boolean, from?: string, project?: Project) {
  const doc = await json<Document>('api/projects', { method: 'POST', ...body({ blank, from, project }) })
  remember(doc.id, doc.project.title)
  return doc
}

export async function openSession() {
  const requested = /^p\/([\w-]+)\/?$/.exec(route)?.[1]
  const historyList = storedRecent()
  const id = requested || historyList?.[0]?.id
  let doc: Document | undefined
  if (id) {
    try {
      doc = await json<Document>('api/projects/' + id)
    } catch (e) {
      if (!(e instanceof HttpError && e.status === 404)) throw e
      if (e.code === 'project_missing') removeShortcuts(new Set([id]))
      if (requested) throw e
    }
  }
  // A returning visitor whose last project disappeared should not create another demo.
  if (!doc && historyList) return
  doc ??= await createProject(false)
  history.replaceState({}, '', projectUrl(doc.id))
  return new Session(doc)
}

export class Session {
  id: string
  revision: number
  project: Project
  state: SaveState = 'saved'
  error = ''
  private undoStack: Project[] = []
  private redoStack: Project[] = []
  private group?: string
  private lastEdit = 0
  private listeners = new Set<() => void>()
  private timer?: number
  private dirty = false
  private sending?: Promise<void>
  private draftKey: string
  private saved: Project

  constructor(doc: Document) {
    this.id = doc.id
    this.revision = doc.revision
    this.project = this.saved = projectSchema.parse(doc.project)
    this.draftKey = storagePrefix + 'draft:' + this.id
    remember(this.id, this.project.title)
    try {
      const draft = JSON.parse(localStorage.getItem(this.draftKey) || 'null') as Document | null
      if (draft && draft.id === this.id) {
        if (JSON.stringify(draft.project) === JSON.stringify(doc.project))
          localStorage.removeItem(this.draftKey)
        else if (projectSchema.safeParse(draft.project).success) {
          this.project = projectSchema.parse(draft.project)
          this.dirty = true
          if (draft.revision === doc.revision) this.queueSave()
          else this.state = 'conflict'
        }
      }
    } catch {
      /* Only a recovery cache. The server is authoritative. */
    }
    window.addEventListener('pagehide', this.onHide)
    window.addEventListener('online', this.retry)
    deletions?.addEventListener('message', (e) => {
      if (e.data === this.id) this.markDeleted()
    })
    document.addEventListener('visibilitychange', this.onVisibility)
  }

  get canUndo() {
    return !!this.undoStack.length
  }
  get canRedo() {
    return !!this.redoStack.length
  }
  get deleted() {
    return this.state === 'deleted'
  }
  get api() {
    return 'api/projects/' + this.id
  }
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }
  private notify() {
    for (const f of this.listeners) f()
  }
  markDeleted() {
    if (this.deleted) return
    clearTimeout(this.timer)
    this.state = 'deleted'
    removeShortcuts(new Set([this.id]))
    this.notify()
  }
  private onVisibility = () => {
    if (document.hidden) this.onHide()
  }
  private onHide = () => {
    if (this.dirty) void this.flush(true)
  }
  private cache() {
    try {
      if (this.dirty)
        localStorage.setItem(
          this.draftKey,
          JSON.stringify({ id: this.id, revision: this.revision, project: this.project }),
        )
      else localStorage.removeItem(this.draftKey)
    } catch {
      /* no available local storage */
    }
  }
  edit = (apply: Edit, group?: string) => {
    const next = apply(this.project)
    if (next === this.project) return
    if (!group || group !== this.group || Date.now() - this.lastEdit > 900) {
      this.undoStack.push(this.project)
      if (this.undoStack.length > 80) this.undoStack.shift()
    }
    this.lastEdit = Date.now()
    this.group = group
    this.redoStack = []
    this.change(next)
  }
  endGroup = () => {
    this.group = undefined
  }
  undo = () => {
    const previous = this.undoStack.pop()
    if (!previous) return
    this.redoStack.push(this.project)
    this.endGroup()
    this.change(previous)
  }
  redo = () => {
    const next = this.redoStack.pop()
    if (!next) return
    this.undoStack.push(this.project)
    this.endGroup()
    this.change(next)
  }
  private change(next: Project) {
    this.project = next
    if (this.deleted) return this.notify()
    this.dirty = next !== this.saved || !!this.sending
    this.cache()
    if (this.state !== 'conflict') this.queueSave()
    this.notify()
  }
  private queueSave() {
    clearTimeout(this.timer)
    this.state = this.dirty ? 'saving' : 'saved'
    if (this.dirty) this.timer = window.setTimeout(() => void this.flush(), 280)
  }
  retry = () => {
    void this.flush()
  }
  flush = async (leaving = false): Promise<boolean> => {
    clearTimeout(this.timer)
    if (this.sending) await this.sending
    if (this.state === 'conflict' || this.deleted) return false
    if (!this.dirty) return true
    if (this.sending) return this.flush(leaving)
    const project = this.project
    this.state = 'saving'
    this.notify()
    const payload = body({ revision: this.revision, project })
    this.sending = json<{ revision: number }>(this.api, {
      method: 'PUT',
      ...payload,
      keepalive: leaving && new Blob([payload.body]).size < 64000,
    })
      .then((result) => {
        if (this.deleted) return
        this.revision = result.revision
        this.saved = project
        this.dirty = project !== this.project
        this.state = this.dirty ? 'saving' : 'saved'
        remember(this.id, project.title)
        this.cache()
        if (this.dirty) this.queueSave()
      })
      .catch((e) => {
        if (this.deleted) return
        if (e.code === 'project_missing') return this.markDeleted()
        this.error = e.message
        this.state = e.status === 409 ? 'conflict' : e.status ? 'error' : 'offline'
        if (this.state === 'offline') this.timer = window.setTimeout(this.retry, 5000)
      })
      .finally(() => {
        this.sending = undefined
        this.notify()
      })
    await this.sending
    return !this.deleted && (!this.dirty || (this.state === 'saving' && this.flush(leaving)))
  }
  async copy() {
    // Another editor may have deleted the audio while this tab still has local edits.
    const project = this.deleted
      ? mapTracks(this.project, (t) => (t.clip?.kind === 'audio' ? { ...t, clip: null } : t))
      : this.project
    const doc = await createProject(false, this.id, {
      ...project,
      title: (this.project.title + ' copy').slice(0, 80),
    })
    if (this.state === 'conflict' || this.deleted) {
      try {
        localStorage.removeItem(this.draftKey)
      } catch {
        /* private browsing */
      }
    }
    return doc
  }
  discardConflict() {
    localStorage.removeItem(this.draftKey)
    this.dirty = false
    location.reload()
  }
  upload = (wav: ArrayBuffer) =>
    json<{ asset: string }>(this.api + '/audio', {
      method: 'POST',
      headers: { 'Content-Type': 'audio/wav' },
      body: wav,
    }).catch((e) => {
      if (e.code === 'project_missing') this.markDeleted()
      throw e
    })
  async audio(id: string) {
    const response = await fetch(this.api + '/audio/' + id)
    if (!response.ok) throw new Error('Could not load a recorded track. Try again when connected.')
    return response.arrayBuffer()
  }
}
