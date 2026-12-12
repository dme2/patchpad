import { createRoot } from 'react-dom/client'
import { App } from './App'
import { Engine } from './audio/engine'
import { openSession } from './session'
import './styles.css'

const app = createRoot(document.getElementById('root')!)
openSession()
  .then((session) => {
    const engine = new Engine(session)
    app.render(<App session={session} engine={engine} />)
  })
  .catch((e: Error) => {
    app.render(
      <div className="fatal">
        <img src="mark.svg" alt="" width="40" height="40" />
        <h1>Couldn’t open this project</h1>
        <p>{e.message}</p>
        <div className="actions">
          <a href="./" className="secondary">
            Go to Patchpad
          </a>
          <button className="primary" onClick={() => location.reload()}>
            Try again
          </button>
        </div>
      </div>,
    )
  })
