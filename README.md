# Patchpad

A patchable music whiteboard. Drag a synth, drum machine, four-track recorder, clock or notepad onto the canvas. Connect modules with cables, record notes and audio, and reopen a project from its own URL.

**[Deployment notes](DEPLOYMENT.md)** cover hosting on an existing website, preserving project links and recordings, testing a release and rolling it back.

## Local development

Use Node.js 22.18 or newer. Run these commands from this directory.

```sh
npm ci
npm run dev
```

Open [http://127.0.0.1:3210](http://127.0.0.1:3210/). The development server runs both the API and Vite. The default database is `data/patchpad.sqlite`. Use `PATCHPAD_DB` to point development at a separate database.

To start from source in production mode, run

```sh
npm run build
npm start
```

To build the standalone distribution and a source archive, run

```sh
npm run release
```

Extract `release/Patchpad.zip` and run `node server.mjs` in the extracted folder. The package has no npm installation step. `release/Patchpad-source.zip` contains the editable source and lockfile. Both exclude local projects and recordings.

Read [Playing, saving, hosting and backups](HOSTING.md) for the recording workflow, URL permissions, persistent disk configuration and a reverse proxy example. The packaged `server.mjs` and the source `server.js` use the same environment variables and database format.

## Controls

| Action | Shortcut |
| --- | --- |
| Play or pause | Space |
| Start or finish a take | R |
| Stop playback, cancel a cable or leave drawing mode | Escape |
| Play white keys from C through the next C | A S D F G H J K |
| Play black keys in the first octave | W E T Y U |
| Select, hand, pencil | V, Shift+H, Shift+D |
| Fit canvas | 0 |
| Zoom | Scroll, +, − or pinch |
| Undo or redo | Command/Ctrl+Z, Command/Ctrl+Shift+Z |
| Save immediately | Command/Ctrl+S |
| Show help | ? |

In the piano roll, click to add a note, drag to move, drag its right edge to resize, and use the arrow keys to nudge the selection. Backspace or Delete removes the selected note. Quantize snaps timing and lengths to the chosen subdivision.

## Tests

```sh
npm test
npm run release
npx playwright install chromium --only-shell
npm run test:ui
```

The browser suite runs the production build with an in-memory database on loopback port 3291. It uses Chromium's fake microphone and simulated Web MIDI ports, so it requires no hardware. It covers recording, playback, audio exports, piano roll edits, input routing, offline retries, tab conflicts, portable files, touch input, website paths and layout at multiple sizes.

The optional WebKit suite uses `npx playwright install webkit` and `npm run test:webkit`. Browser builds need a compatible operating system. The tests that require Chromium’s simulated microphone are skipped there. WebKit 26.0 with Playwright 1.56.1 was used on macOS 26.0.

## Code map

- `server.js` serves the built app, validates writes, handles optimistic revisions and stores WAVs in SQLite.
- `shared/model.ts` contains project validation, starter data and sequencer timing. `shared/wiring.ts` handles instrument connections, clock routing and attached notes.
- `src/audio/` contains Web Audio instruments, capture, transport, take construction, MIDI clock and file encoders.
- `src/App.tsx`, `src/geometry.ts` and `src/ui/` implement canvas gestures, patching and component controls.
- `src/session.ts` handles project URLs, save retries, local recovery and undo. `src/backup.ts` handles portable projects.
- `backup.mjs` snapshots a live database. `scripts/release.mjs` packages the runnable server, frontend and notices.
