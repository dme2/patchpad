import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  ChevronDown,
  FolderOpen,
  Link2,
  LoaderCircle,
  LockKeyhole,
  Plus,
  RefreshCw,
  Search,
  SquareDashed,
  Trash2,
  Users,
  X,
} from 'lucide-react'
import { COLORS } from '../../shared/model.ts'
import {
  createProject,
  HttpError,
  listProjects,
  projectUrl,
  storagePrefix,
  type Library,
  type ProjectSummary,
  type Session,
} from '../session'
import { Glyph, IconButton, Modal } from './controls'
import { DeleteProjectDialog } from './DeleteProjectDialog'
import './projectLibrary.css'

type Props =
  | { current: Session; close: () => void; open: (id: string) => void }
  | { current?: undefined; close?: never; open?: never }

const date = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const names = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

function ProjectDate({ value }: { value: number | null }) {
  if (value === null)
    return (
      <span className="unknown-date" title="Creation date unavailable for this older project">
        —
      </span>
    )
  return (
    <time dateTime={new Date(value).toISOString()}>
      {date.format(value)}
      <small>{time.format(value)}</small>
    </time>
  )
}

function ProjectRow({
  project,
  current,
  open,
  remove,
}: {
  project: ProjectSummary
  current: boolean
  open?: (id: string) => void
  remove: () => void
}) {
  const { id, title, kinds, created, modified, tempo } = project
  const [copy, setCopy] = useState<'copied' | 'manual'>()
  const url = projectUrl(id)
  useEffect(() => {
    if (copy !== 'copied') return
    const timer = window.setTimeout(() => setCopy(undefined), 1800)
    return () => window.clearTimeout(timer)
  }, [copy])
  return (
    <li>
      <div className="project-row">
        <a
          href={url}
          aria-current={current ? 'page' : undefined}
          aria-label={'Open ' + title}
          aria-describedby={'description-' + id}
          onClick={(e) => {
            if (!open || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return
            e.preventDefault()
            open(id)
          }}
        >
          <span className={'project-tile' + (kinds.length > 1 ? ' multi' : '')} aria-hidden="true">
            {kinds.length ? (
              kinds.slice(0, 4).map((kind, i) => (
                <i key={i} style={{ color: COLORS[kind] }}>
                  <Glyph kind={kind} size={kinds.length > 1 ? 15 : 23} />
                </i>
              ))
            ) : (
              <SquareDashed size={21} />
            )}
          </span>
          <span className="project-info">
            <span className="project-line">
              <strong title={title}>{title}</strong>
              {current && <span className="project-current">Current</span>}
            </span>
            <small id={'description-' + id}>
              {kinds.length} {kinds.length === 1 ? 'component' : 'components'}
              <span className="project-bpm"> · {tempo} BPM</span>
              <span className="short-id"> · {id.slice(0, 8)}</span>
            </small>
          </span>
          <span className="project-created">
            <ProjectDate value={created} />
          </span>
          <span className="project-modified">
            <ProjectDate value={modified} />
          </span>
        </a>
        <IconButton
          label={(copy === 'copied' ? 'Copied link for ' : 'Copy link for ') + title}
          className={'project-copy' + (copy === 'copied' ? ' copied' : '')}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(url)
              setCopy('copied')
            } catch {
              setCopy('manual')
            }
          }}
        >
          {copy === 'copied' ? <Check size={17} /> : <Link2 size={17} />}
        </IconButton>
        <IconButton
          className="project-delete"
          label={'Delete ' + title}
          aria-haspopup="dialog"
          onClick={remove}
        >
          <Trash2 size={16} />
        </IconButton>
      </div>
      {copy === 'manual' && (
        <div className="project-url">
          <input
            readOnly
            aria-label={'Link for ' + title}
            autoFocus
            value={url}
            onFocus={(e) => e.currentTarget.select()}
          />
          <IconButton label="Hide link" onClick={() => setCopy(undefined)}>
            <X size={16} />
          </IconButton>
        </div>
      )}
    </li>
  )
}

export function ProjectLibrary({ current, open, close }: Props) {
  const [data, setData] = useState<Library>()
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState('modified')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState(false)
  const [unlocking, setUnlocking] = useState(false)
  const [target, setTarget] = useState<ProjectSummary>()
  const [notice, setNotice] = useState('')
  const search = useRef<HTMLInputElement>(null)
  const password = useRef<string | undefined>(undefined)
  const request = useRef<AbortController | undefined>(undefined)
  const list = useRef<HTMLUListElement>(null)
  const opener = useRef(document.activeElement)
  const limit = 50
  const [visible, setVisible] = useState<number | 'all'>(limit)

  const load = useCallback(
    async (key = password.current) => {
      request.current?.abort()
      const controller = new AbortController()
      request.current = controller
      setLoading(true)
      setError('')
      try {
        if (current?.state === 'saving') await current.flush()
        const result = await listProjects(controller.signal, current?.id, key)
        if (controller.signal.aborted) return
        if (current && !result.projects.some((project) => project.id === current.id)) current.markDeleted()
        password.current = key
        setData(result)
        if (key) setUnlocking(false)
      } catch (err) {
        if (!controller.signal.aborted)
          setError(
            err instanceof HttpError
              ? err.message
              : 'Couldn’t load projects. Check your connection and try again.',
          )
      } finally {
        if (!controller.signal.aborted) {
          request.current = undefined
          setLoading(false)
        }
      }
    },
    [current],
  )
  useEffect(() => {
    void load()
    const trigger = opener.current
    const refresh = () => {
      if (!request.current && !document.hidden) void load()
    }
    const restore = (e: PageTransitionEvent) => {
      if (e.persisted) refresh()
    }
    const changed = (e: StorageEvent) => {
      if (e.key === storagePrefix + 'recent') refresh()
    }
    const hide = () => {
      request.current?.abort()
      request.current = undefined
      if (password.current) {
        password.current = undefined
        setData(undefined)
        setQuery('')
      }
      setTarget(undefined)
      setNotice('')
      setCreating(false)
    }
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('focus', refresh)
    window.addEventListener('pageshow', restore)
    window.addEventListener('pagehide', hide)
    window.addEventListener('storage', changed)
    return () => {
      request.current?.abort()
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('pageshow', restore)
      window.removeEventListener('pagehide', hide)
      window.removeEventListener('storage', changed)
      if (trigger instanceof HTMLButtonElement && trigger.isConnected) trigger.focus({ preventScroll: true })
    }
  }, [load])
  useEffect(() => {
    if (!notice) return
    search.current?.focus({ preventScroll: true })
    const timer = window.setTimeout(() => setNotice(''), 4000)
    return () => window.clearTimeout(timer)
  }, [notice])

  const results = useMemo(() => {
    const value = query.trim().toLowerCase()
    const matches = (data?.projects ?? []).filter(
      (p) => p.title.toLowerCase().includes(value) || p.id.includes(value) || value.includes(p.id),
    )
    if (sort === 'title') matches.sort((a, b) => names.compare(a.title, b.title))
    if (sort === 'created') matches.sort((a, b) => (b.created ?? 0) - (a.created ?? 0))
    return matches
  }, [data, query, sort])
  useEffect(() => {
    setVisible((count) => (count === 'all' ? count : limit))
    if (list.current) list.current.scrollTop = 0
  }, [query, sort])

  const newProject = async () => {
    if (open) return open('new')
    setCreating(true)
    try {
      location.assign(projectUrl((await createProject(true)).id))
    } catch {
      setCreating(false)
      setError('Couldn’t create a project. Check your connection and try again.')
    }
  }
  const title = data?.scope === 'device' ? 'Projects' : 'All projects'
  const total = data?.projects.length ?? 0
  const shown = visible === 'all' ? results : results.slice(0, visible)
  const expanded = shown.length === results.length
  const actions = (
    <div className="library-actions">
      <IconButton label="Refresh projects" disabled={loading || creating} onClick={() => void load()}>
        <RefreshCw size={16} className={loading ? 'spin' : ''} />
      </IconButton>
      <button className="primary" disabled={creating} onClick={newProject}>
        {creating ? <LoaderCircle className="spin" size={16} /> : <Plus size={16} />}
        New project
      </button>
    </div>
  )
  const body = (
    <>
      {data?.scope === 'all' && !password.current && (
        <div className="library-sharing">
          <Users size={16} />
          <span>Everyone with access to this Patchpad can open, edit and delete these projects.</span>
        </div>
      )}
      {data?.scope === 'device' && (
        <div className="library-access">
          {unlocking ? (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                void load(String(new FormData(e.currentTarget).get('password')))
              }}
            >
              <input
                type="password"
                name="password"
                autoComplete="current-password"
                placeholder="Library password"
                aria-label="Library password"
                autoFocus
                required
              />
              <button className="primary" disabled={loading}>
                Unlock
              </button>
              <button
                type="button"
                className="secondary"
                disabled={loading}
                onClick={() => {
                  setUnlocking(false)
                  setError('')
                }}
              >
                Cancel
              </button>
            </form>
          ) : (
            <>
              <span>Showing projects opened in this browser.</span>
              {data.canUnlock && (
                <button className="secondary" onClick={() => setUnlocking(true)}>
                  <LockKeyhole size={14} /> Unlock all projects
                </button>
              )}
            </>
          )}
        </div>
      )}
      {data?.scope === 'all' && password.current && (
        <div className="library-access">
          <span>All projects on this server are visible.</span>
          <button
            className="secondary"
            onClick={() => {
              password.current = undefined
              setData(undefined)
              setQuery('')
              void load()
            }}
          >
            <LockKeyhole size={14} /> Lock library
          </button>
        </div>
      )}
      <div className="library-tools">
        <label className="library-search">
          <Search size={17} />
          <input
            ref={search}
            type="search"
            aria-label="Search projects"
            placeholder="Name or link"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <label className="library-sort">
          <select aria-label="Sort projects" value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="modified">Last edited</option>
            <option value="created">Newest first</option>
            <option value="title">Name A–Z</option>
          </select>
          <ChevronDown size={15} />
        </label>
      </div>
      {notice && (
        <div className="library-notice" role="status">
          {notice}
        </div>
      )}
      {error && (
        <div className="library-error" role="alert">
          {error}
          {!unlocking && (
            <button className="secondary" onClick={() => void load()}>
              Try again
            </button>
          )}
        </div>
      )}
      {!data && loading && (
        <div className="library-message" role="status">
          Loading projects…
        </div>
      )}
      {data && (
        <>
          <div className="library-labels">
            <div className="library-count">
              <span role="status">
                {results.length === total ? total : results.length + ' of ' + total}{' '}
                {total === 1 ? 'project' : 'projects'}
              </span>
              {results.length > limit && (
                <button
                  aria-expanded={expanded}
                  aria-controls="project-list"
                  onClick={() => {
                    if (expanded && list.current) list.current.scrollTop = 0
                    setVisible(expanded ? limit : 'all')
                  }}
                >
                  {expanded ? 'Show fewer' : 'Show all'}
                </button>
              )}
            </div>
            <span className="project-created">Created</span>
            <span className="project-modified">Last edited</span>
          </div>
          {results.length ? (
            <ul className="project-list" id="project-list" ref={list} aria-label="Projects">
              {shown.map((p) => (
                <ProjectRow
                  key={p.id}
                  project={p}
                  current={p.id === current?.id}
                  open={open}
                  remove={() => setTarget(p)}
                />
              ))}
              {!expanded && (
                <li className="library-more">
                  <button className="secondary" onClick={() => setVisible(shown.length + limit)}>
                    Show {Math.min(limit, results.length - shown.length)} more
                  </button>
                </li>
              )}
            </ul>
          ) : (
            <div className="library-message">
              <FolderOpen size={30} strokeWidth={1.5} />
              <strong>{total ? 'No matching projects' : 'No projects yet'}</strong>
              {total ? (
                <button className="secondary" onClick={() => setQuery('')}>
                  Clear search
                </button>
              ) : (
                <span>Create a new project to get started.</span>
              )}
            </div>
          )}
        </>
      )}
      {target && (
        <DeleteProjectDialog
          project={target}
          current={current}
          close={(refresh) => {
            setTarget(undefined)
            if (refresh) void load()
          }}
          removed={(alreadyGone) => {
            setTarget(undefined)
            setData(
              (previous) =>
                previous && {
                  ...previous,
                  projects: previous.projects.filter((p) => p.id !== target.id),
                },
            )
            setNotice(alreadyGone ? 'This project was already deleted.' : 'Deleted “' + target.title + '”.')
            void load()
          }}
        />
      )}
    </>
  )
  if (current)
    return (
      <Modal title={title} close={close} className="library" actions={actions}>
        {body}
      </Modal>
    )
  return (
    <main className="library-page">
      <div className="library-wrap">
        <div className="brand">
          <img src="mark.svg" alt="" width={33} height={33} /> Patchpad
        </div>
        <section className="library">
          <header className="modal-title">
            <h1>{title}</h1>
            {actions}
          </header>
          {body}
        </section>
      </div>
    </main>
  )
}
