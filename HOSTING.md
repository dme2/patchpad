# Patchpad

Patchpad is a music sketchbook for the browser. This package includes a prebuilt web app and a Node server. The server stores each board and its recordings in SQLite.

For a production setup, follow the [deployment notes](DEPLOYMENT.md). They include a managed-host checklist, a Linux service and Nginx example, and steps to move existing projects.

## Start the packaged app

Use Node.js 22.18 or newer. In the extracted Patchpad folder, run

```sh
node server.mjs
```

Open [Patchpad on this machine](http://127.0.0.1:3210/). The first visit creates a demo and gives it a unique URL. Bookmark that URL. The project menu can create a blank board, duplicate a board or reopen recent boards on the same browser. The link opens the saved project from any browser that can reach the same server.

The archive contains no personal data. This build already includes the runtime dependencies. You can run the packaged app without installing npm packages. Leave the server running while using Patchpad. Stopping it does not delete the projects.

## Make a first recording

1. Press **Play** to hear the demo. Press **Stop** to return to the beginning.
2. Select the synth and play its on-screen keys, or use **A S D F G H J K** on the computer keyboard. The small keyboard button displays the bindings.
3. Drag an instrument's output to a recorder socket. You can also tap each socket, in either order, or choose an input from the track name. A new cable arms its track. Click the cable to disconnect it.
4. Check the red arm buttons. Press **Record**, play, then press **Stop**. Recording also stops at the end of one pass. The bar count in the recorder controls the length. The loop button applies to playback.
5. Click a MIDI clip and choose **Edit piano roll** to correct pitches or timing. Preview the mix before applying an edit. The track menu also exports MIDI files.
6. For an audio take, choose **Microphone** in a track menu. The app requests permission when you start recording with a microphone track armed. The microphone does not play through the speakers. Multiple armed microphone tracks use the same input.
7. **M** mutes a track and **S** solos it. Use **Export mix as WAV** in the project menu to render one pass without the metronome.

MIDI overdubs add notes. Drum and microphone takes replace the armed clip. A live drum pattern repeats until you record a fixed take. Clear the drum clip to return to the live pattern. Undo restores the previous take for the current editing session. Audio imports and microphone takes are limited to three minutes each. Playback uses the selected bar range and does not time-stretch recorded audio.

The global transport keeps all modules in 4/4 time. **Arp** plays held notes in eighths by default. Add a Clock to tap a tempo, then drag its blue socket to a drum machine or synth. **Rate** sets those live drum patterns or arpeggios to half, normal or double speed. A clock can drive several modules. Changing the rate leaves recorded events in place. The project BPM still controls the recorder and external MIDI clock.

The Clock menu can send MIDI clock messages to a selected external output. The synth menu can listen to an external keyboard. Web MIDI depends on browser support and permission. Device connections are local to the tab.

Drag a module by its header. Drag the background to pan, scroll to zoom, and use the fit button to bring everything back into view. Use the pencil to draw directly on the board. On a small screen the default stack scrolls vertically. Switch to **Free canvas** to reposition modules, draw and zoom.

Drag the gold socket on a note to a module to attach it. The note follows when you move that module. Reposition the note independently by dragging its own header. Click the dotted cable or choose **Detach** from the note menu to separate them. On a touch screen, tap a gold or blue output, scroll to an outlined module, and tap it to connect.

## Host on your site

Run one long-lived Node process with persistent disk storage. Static-only hosting cannot serve the project API. Serve the app over HTTPS for microphone and MIDI access from other devices. Loopback addresses work for local testing.

| Environment variable | Default | Purpose |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Network interface. Keep this if your proxy is on the same host. |
| `PORT` | `3210` | HTTP port for the Node process. |
| `PATCHPAD_PATH` | empty | Optional website path such as `/music` or `/tools/studio`. |
| `PATCHPAD_DB` | `data/patchpad.sqlite` beside the server | Absolute path to the SQLite database on persistent storage. |
| `PATCHPAD_PASSWORD` | empty | Optional shared password for the whole app. Any username is accepted. |

For example, set a password in your hosting service's secret settings, create a writable persistent directory, then start the app with

```sh
PATCHPAD_PATH=/music PATCHPAD_DB=/srv/patchpad/data/patchpad.sqlite node server.mjs
```

In a reverse proxy, pass the full path through to Patchpad. An example Nginx location inside an existing HTTPS server block is

```nginx
location = /music {
    return 308 /music/;
}
location ^~ /music/ {
    client_max_body_size 36m;
    proxy_pass http://127.0.0.1:3210;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

For a dedicated subdomain, omit `PATCHPAD_PATH` and proxy the entire site. A new installation starts with a fresh database. Existing bookmarks retain their project IDs when you transfer the whole database. Update the origin and prefix of each bookmark to match its new host.

### Access and storage

- A project URL is an edit link. Anyone with access to the server and the link can read the notes, download recordings and change the project. There are no individual accounts, read-only links or simultaneous live collaboration. When two editors save different versions the second editor can save a separate copy.
- For a personal website, set a shared password over HTTPS or put the app behind your own sign-in. Without an access gate, anyone who can reach the service can create projects and upload audio. If you open it to the public, put storage quotas and request limits at the hosting layer.
- Keep the database outside the web root. Monitor disk usage. Uploaded audio stays in the database after a clip is cleared to support undo. There is no automatic expiration or garbage collection.
- The recent list and recovery drafts use browser storage. The server holds the saved board. Check the cloud status before leaving. Keep the tab in the foreground while recording.

## Transfer or back up your music

For one board, choose **Download project**. Open the new server and choose **Import project**. A `.patchpad` file includes the current modules, drawings, notes, cables and referenced WAVs. Importing creates a new address and leaves the existing board alone.

For the entire database, run the included snapshot tool with the same `PATCHPAD_DB` setting as the server. It can run while the app is open.

```sh
node backup.mjs
```

This creates a dated SQLite file inside `backups/`. You may also give the command a new destination filename. To restore, stop the service, place the snapshot at a **new** writable database path, point `PATCHPAD_DB` at it and restart. Keep the old database and its sidecar files together until you have checked the restored projects.
