import { useEffect, useRef, useState } from 'react'
import { LoaderCircle, Trash2 } from 'lucide-react'
import { deleteProject, HttpError, type ProjectSummary, type Session } from '../session'
import { Modal } from './controls'

export type DeleteTarget = Pick<ProjectSummary, 'id' | 'title' | 'revision'>

export function DeleteProjectDialog({
  project,
  current,
  close,
  removed,
}: {
  project: DeleteTarget
  current?: Session
  close: (refresh?: boolean) => void
  removed?: (alreadyGone: boolean) => void
}) {
  const [deleting, setDeleting] = useState(false)
  const [changed, setChanged] = useState(false)
  const [error, setError] = useState('')
  const cancel = useRef<HTMLButtonElement>(null)
  const active = current?.id === project.id
  const unsaved = active && current.state !== 'saved'
  const stale = changed || (active && current.revision !== project.revision)
  const dismiss = () => close(stale)
  useEffect(() => {
    cancel.current?.focus()
  }, [])

  async function confirm() {
    if (deleting || stale || unsaved) return
    setDeleting(true)
    setError('')
    try {
      await deleteProject(project.id, project.revision)
      if (active) location.replace(new URL('projects', document.baseURI))
      else removed?.(false)
    } catch (e) {
      setDeleting(false)
      if (e instanceof HttpError && e.code === 'project_missing') {
        if (active) current.markDeleted()
        else removed?.(true)
      } else if (e instanceof HttpError && e.status === 409) {
        setChanged(true)
      } else {
        setError(
          e instanceof HttpError
            ? e.message
            : 'Couldn’t confirm deletion. Check your connection and try again.',
        )
      }
    }
  }

  return (
    <Modal
      title="Delete project?"
      className="delete-project"
      describedBy="delete-description"
      busy={deleting}
      close={dismiss}
    >
      <div id="delete-description">
        <div className="delete-target">
          <strong>{project.title}</strong>
          <span>{project.id.slice(0, 8)}</span>
        </div>
        <p>
          This will permanently delete the project and all its recordings for everyone. The shared link will
          stop working. This can’t be undone.
        </p>
      </div>
      {(unsaved || stale || error) && (
        <p role="alert">
          {unsaved
            ? 'Resolve unsaved changes before deleting this project.'
            : stale
              ? 'This project changed. Review the latest version before deleting it.'
              : error}
        </p>
      )}
      <div className="actions">
        <button className="secondary" ref={cancel} disabled={deleting} onClick={dismiss}>
          Cancel
        </button>
        {!unsaved &&
          (stale ? (
            <button className="primary" onClick={active ? () => location.reload() : dismiss}>
              {active ? 'Reload project' : 'Refresh list'}
            </button>
          ) : (
            <button className="primary danger" disabled={deleting} onClick={confirm}>
              {deleting ? <LoaderCircle size={16} className="spin" /> : <Trash2 size={16} />}
              {deleting ? 'Deleting…' : 'Delete project'}
            </button>
          ))}
      </div>
    </Modal>
  )
}
