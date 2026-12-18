# Patchpad

A patchable music whiteboard. Drag a synth, drum machine, tab editor, recorder, clock or notepad onto the canvas. Connect modules with cables, record notes and audio on up to eight tracks per recorder, and reopen a project from its own URL.

**[Deployment notes](DEPLOYMENT.md)** cover hosting on an existing website, preserving project links and recordings, testing a release and rolling it back.

## Local development

Use Node.js 22.18 or newer. Run these commands from this directory.

```sh
npm ci
npm run dev
```

Open [http://127.0.0.1:3210](http://127.0.0.1:3210/). The development server runs both the API and Vite. The default database is `data/patchpad.sqlite`. Use `PATCHPAD_DB` to point development at a separate database.

Click **All projects** beside the project name or bookmark the [project library](http://127.0.0.1:3210/projects). On narrow screens, use the folder icon. Search by name or project link, sort by date or name, and copy links from the list. For more than 50 results, **Show all** displays them in a single list.

**The library is shared by default.** Anyone who can access Patchpad can find, edit and delete every board in the same database. For a hosted site, update the Node server and frontend together, keep the existing database and leave `PATCHPAD_LIBRARY_PASSWORD` unset. See [website library settings](HOSTING.md#shared-website-library) for access options.

To [delete a project](HOSTING.md#delete-a-project), click the trash icon in **All projects** or choose **Delete project** from the project name menu. Check the name and short ID before confirming. Deletion permanently removes that project and its recordings for everyone.

To start from source in production mode, run

```sh
npm run build
npm start
```

For direct MIDI input on a local Mac, start the built app with `node server.js --mac-midi`. This optional mode needs macOS 12 or later and Apple Command Line Tools. Open [Patchpad locally](http://127.0.0.1:3210/), then choose **MIDI In → Mac MIDI** on a synth. [Controller setup and troubleshooting](HOSTING.md#play-a-synth-with-a-midi-controller) covers both input modes.

To build the standalone distribution and a source archive, run

```sh
npm run release
```

Extract `release/Patchpad.zip` and run `node server.mjs` in the extracted folder. The package has no npm installation step. `release/Patchpad-source.zip` contains the editable source and lockfile. Both exclude local projects and recordings.

Read [Playing, saving, hosting and backups](HOSTING.md) for the recording workflow, URL permissions, persistent disk configuration and a reverse proxy example. The packaged `server.mjs` and the source `server.js` use the same environment variables and database format.

## Controls

Use **Play** in a drum machine, tab editor or recorder header to hear that component with everything linked by recorder or clock cables. Use the same button on any connected component to stop the group. [Separate groups](HOSTING.md#play-a-component-or-the-whole-board) can run independently. The top **Play** and **Stop** buttons control the whole board.

| Action | Shortcut |
| --- | --- |
| Play or pause the board | Space |
| Play or stop a tab and its connected components | Space in the tab grid |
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

Turn on **1234** beside the metronome for a [one-bar count-in](HOSTING.md#make-a-first-recording). Press **Record** or **R** to hear four clicks before the take. **Stop** cancels the count. This browser remembers the setting.

Each recorder starts with four tracks. Choose **Add track** to [expand to eight and title individual tracks](HOSTING.md#add-and-name-recorder-tracks). Double-click a track name or use **Rename track** in its menu. Clear the title to restore the automatic name.

In the **Drum Machine**, choose **Make 4 bars** to edit four copies of your beat independently. **+4 bars** repeats the last four bars to [extend the drum loop](HOSTING.md#extend-a-drum-loop) up to 32 bars.

Open [**Audio**](HOSTING.md#choose-audio-inputs-and-outputs) in the toolbar to choose a microphone or USB interface and an independent playback device. Test the input level and output sound there. A recorder track’s **Audio devices…** menu can also arm that track for mono or stereo recording.

To play with a hardware controller, open [**MIDI In**](HOSTING.md#play-a-synth-with-a-midi-controller) beside **Arp** on a synth. Choose a device and channel, then press **Connect**. Recording captures chords, velocity and sustain pedal timing.

If [pads work but piano keys seem silent](HOSTING.md#when-pads-work-but-piano-keys-seem-silent), use **Test input** to compare their pitches and channels. The last six presses appear even when a channel filter blocks playback.

In the piano roll, click to add a note, drag to move, drag its right edge to resize, and use the arrow keys to nudge the selection. Backspace or Delete removes the selected note. Quantize snaps timing and lengths to the chosen subdivision.

Choose **Tab** for [4-, 5- or 6-string tablature](HOSTING.md#write-a-tab). Select a cell, then enter a fret with the number keys or the fret pad. Use the arrows to move, **X** to damp, **Enter** to hear a chord and **Backspace** or **Delete** to clear. Paste plain-text tab into the grid to review it before applying.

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
- `shared/tab.ts` handles tunings, tab validation, text conversion and MIDI note timing. `src/ui/TabEditor.tsx` implements the grid and expanded editor.
- `src/audio/` contains Web Audio instruments, capture, transport, take construction, MIDI clock and file encoders.
- `src/audio/devices.ts` selects browser inputs and outputs. `src/ui/AudioDevices.tsx` provides the picker and input meter. `public/capture.js` selects or mixes the input channels in the audio worklet.
- `src/audio/midiInput.ts` routes notes and sustain to synths. `src/ui/MidiInput.tsx` handles input selection and the silent test. `scripts/mac-midi.m`, `scripts/macMidi.js` and `src/audio/macMidi.ts` implement optional local CoreMIDI input.
- `src/App.tsx`, `src/geometry.ts` and `src/ui/` implement canvas gestures, patching and component controls.
- `src/session.ts` handles project URLs, save retries, local recovery and undo. `src/ui/ProjectLibrary.tsx` provides the project list on the board and at `/projects`. `src/backup.ts` handles portable projects.
- `backup.mjs` snapshots a live database. `scripts/release.mjs` packages the runnable server, frontend and notices.
