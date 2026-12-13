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

Synth overdubs add notes. Tab, drum and microphone takes replace the armed clip. A live drum pattern or tab repeats until you record a fixed take. Clear the clip to hear live edits again. Undo restores the previous take for the current editing session. Audio imports and microphone takes are limited to three minutes each. Playback uses the selected bar range and does not time-stretch recorded audio.

The global transport keeps all modules in 4/4 time. **Arp** plays held notes in eighths by default. Add a Clock to tap a tempo, then drag its blue socket to a drum machine, tab editor or synth. **Rate** sets live drum patterns, tabs or arpeggios to half, normal or double speed. A clock can drive several modules. Changing the rate leaves recorded events in place. The project BPM still controls the recorder and external MIDI clock.

Use **Send MIDI clock** in the Clock menu to sync an external device to Patchpad. You can play a synth with a MIDI controller without setting up a clock.

Drag a module by its header. Drag the background to pan, scroll to zoom, and use the fit button to bring everything back into view. Use the pencil to draw directly on the board. On a small screen the default stack scrolls vertically. Switch to **Free canvas** to reposition modules, draw and zoom.

Drag the gold socket on a note to a module to attach it. The note follows when you move that module. Reposition the note independently by dragging its own header. Click the dotted cable or choose **Detach** from the note menu to separate them. On a touch screen, tap a gold or blue output, scroll to an outlined module, and tap it to connect.

## Play a synth with a MIDI controller

1. Connect your keyboard or pads. Open Patchpad over HTTPS or at [the local address](http://127.0.0.1:3210/). The standard server uses [Web MIDI](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/requestMIDIAccess). Desktop Chrome or Edge can use this mode.
2. Click **MIDI In** beside **Arp** on a synth. Allow access if the browser asks. Select your **Controller** and **All channels**. To verify the input first, click **Test input** and play a key. The test shows the pitch, channel and velocity silently. Press **Connect** to start playing the synth.
3. Play a chord. **MIDI In** shows the latest pitch and how many other notes are sounding. Keys in the visible octaves light up. Notes outside that range play at their original pitch.
4. To record, cable the synth to an armed track, press **Record**, play and press **Stop**. The clip keeps each note's velocity and duration, including extra time held by the sustain pedal. Click the clip to edit it in the piano roll.

Each synth can listen to its own controller or channel. For example, set two synths to the same keyboard and select channels 1 and 2 for separate parts. **All inputs** in Web MIDI plays one synth from multiple browser inputs.

Open **MIDI In** again to switch inputs or **Disconnect**. If the controller goes offline, Patchpad releases its notes and listens again when the same input returns. If it stays offline, reopen **MIDI In** and select the device again. If access is blocked, check the site's MIDI permission in your browser. The device and channel choice lasts until you reload or close the page. Recorded notes stay in the project.

### When pads work but piano keys seem silent

1. Open **MIDI In**, select the controller and choose **All channels**. Click **Test input** if the synth is disconnected. The test is silent. A connected synth shows the same readout while you play.
2. Tap a pad. Click **Clear**, then play three different piano keys without touching the pads. The readout shows the last six note presses in order, including repeated pitches. **Clear** only resets this readout. It leaves held notes, other synths and recordings alone.
3. Outlined notes fall outside the channel you selected. Choose **All channels** and press **Connect** or **Apply**. If pitches appear but you hear silence, switch off the synth’s **Arp** for direct response and check the synth and track levels. Only notes in the visible octave range light up the on-screen keyboard.
4. If only pad presses appear, try the same check with the controller’s own arpeggiator off. On an [Akai MPK mini mkII](https://cdn.inmusicbrands.com/akai/mpk-mini-mk2/MPK_mini_-_User_Guide_-_v1.0.pdf#page=4), press both **Octave** buttons together to return to the center octave. The [keyboard and pads can use separate MIDI channels](https://cdn.inmusicbrands.com/akai/mpk-mini-mk2/MPK_mini_MKII_Editor_-_User_Guide_-_v1.0.pdf#page=13).
5. If the piano keys still produce no entries, disconnect the synth and [check the controller in an independent MIDI monitor](https://support.akaipro.com/en/support/solutions/articles/69000812937-using-a-midi-monitor-to-test-a-midi-device). If the monitor also sees only pads, check the controller’s active program and USB connection. Patchpad needs incoming note messages to play those keys.

### Direct input on a local Mac

If Firefox lists an unnamed input and **Test input** shows no notes, you can connect through macOS CoreMIDI. Start the packaged server on the same Mac as the keyboard with the following command. This mode requires macOS 12 or later and Apple Command Line Tools.

```sh
node server.mjs --mac-midi
```

From the source directory use `node server.js --mac-midi` after building. Run one server on port 3210 at a time. Reopen the same project URL after restarting. Under **MIDI In**, select **Mac MIDI**, pick the keyboard by name and click **Connect**. Use the refresh icon to check for new devices. Reopen **MIDI In** to see the last incoming note. If notes appear and you hear nothing, check the synth volume and the connected track’s mute and solo settings. Turn off **Arp** for direct key response.

Mac MIDI is an optional input mode for a server bound to `127.0.0.1`. It reads the selected device on **Test input** or **Connect**. Closing a test or disconnecting the last synth using the device releases the input. The helper sends no messages to hardware. Device names and IDs stay out of saved projects. Use the ordinary start command for website hosting.

## Write a tab

1. Add **Tab** from the dock and choose **4**, **5** or **6** strings. The editor starts with six-string guitar. Four and five strings default to bass. Tap the tuning name to select a preset or change each open pitch. Each string count remembers its own tuning.
2. Select a cell and type a fret from **0** to **24** with the number row or numeric keypad, or tap the fret pad. The pink outline shows where typing goes. Type both digits of a fret together. **0** plays an open string. Each column lasts a sixteenth note. Stack notes in the same column for a chord and press **Enter** to hear it. Tap a string label to select that string and hear its open pitch.
3. Move with the arrow keys. **X** damps the string. **Backspace**, **Delete** or a right-click clears the cell. A note rings until the next fret on its string, a damping mark or one beat, whichever comes first.
4. Use **+** beside the bar number to insert a bar. The module menu can duplicate, clear or delete a bar. The expand button opens a larger grid with playback controls. On phones, swipe across the expanded grid to reach later steps.
5. Press **Play** to hear the tab at project tempo. Patch the pink output to an empty recorder track to mix it with other instruments. **Record** captures a MIDI take that you can edit in the piano roll.

Changing string count keeps fret positions by row. Extra bottom rows stay saved and silent until you switch back. The visible rows will sound at the new tuning. A tab holds up to 32 bars. Adding bars extends the project loop as needed at normal speed. A shorter phrase repeats to fill the loop. If you slow the clock or shorten the project loop, check the recorder length to hear every bar.

To paste a riff, select a cell and paste, or open **Edit as text…** in the tab menu. Give each bar the same width on every string. Patchpad maps the spacing to 16 steps per bar. This four-string example plays one note per beat.

```text
G|------------2---|
D|--------2-------|
A|----3-----------|
E|0---------------|
```

Separate bars with vertical lines and leave a blank line between groups of strings. Labels help you read the tab. Set pitches using the tuning control. **Apply tab** replaces the current phrase in one undoable edit. **Copy tab as text** and **Download tab** include only the visible strings. **Export MIDI** on the tab saves the written phrase once at its clock rate, including trailing rests. Export from the recorder track for the loop or take. **Download project** keeps tunings, hidden strings and cables together.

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
