import { createRoot } from 'react-dom/client'
import { HttpError, isLibraryPage, openSession } from './session'
import { ProjectLibrary } from './ui/ProjectLibrary'
import './styles.css'

const app = createRoot(document.getElementById('root')!)
function showLibrary() {
  document.title = 'Projects · Patchpad'
  app.render(<ProjectLibrary />)
}
if (isLibraryPage) {
  showLibrary()
} else {
  // Browsing the library never starts a session or loads the audio engine.
  Promise.all([openSession(), import('./App'), import('./audio/engine')])
    .then(([session, { App }, { Engine }]) => {
      if (!session) {
        history.replaceState({}, '', new URL('projects', document.baseURI))
        return showLibrary()
      }
      const engine = new Engine(session)
      app.render(<App session={session} engine={engine} />)
    })
    .catch((e: Error) => {
      const missing = e instanceof HttpError && e.code === 'project_missing'
      app.render(
        <div className="fatal">
          <img src="mark.svg" alt="" width="40" height="40" />
          <h1>Couldn’t open this project</h1>
          <p>{e.message}</p>
          <div className="actions">
            <a href="projects" className={missing ? 'primary' : 'secondary'}>
              All projects
            </a>
            {!missing && (
              <button className="primary" onClick={() => location.reload()}>
                Try again
              </button>
            )}
          </div>
        </div>,
      )
    })
}
