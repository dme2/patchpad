# Patchpad

Patchpad is a music sketchbook for the browser. This package includes a prebuilt web app and a Node server. The server stores each board and its recordings in SQLite.

For a production setup, follow the [deployment notes](DEPLOYMENT.md). They include a managed-host checklist, a Linux service and Nginx example, and steps to move existing projects.

## Start the packaged app

Use Node.js 22.18 or newer. In the extracted Patchpad folder, run

```sh
node server.mjs
```

Open [Patchpad on this machine](http://127.0.0.1:3210/). The first visit creates a demo and gives it a unique URL. Bookmark that URL or [open the library](http://127.0.0.1:3210/projects) to browse existing projects without creating a demo.

The archive contains no personal data. This build already includes the runtime dependencies. You can run the packaged app without installing npm packages. Leave the server running while using Patchpad. Stopping it does not delete the projects.

## Find a saved project

Click **All projects** beside the project name in the top bar. On narrow screens, tap the folder icon. You can also choose **All projects** from the project menu, which keeps shortcuts to your four most recent other boards. Press **Escape** or click **Close** to return to your board.

The shared library lists every board in the server’s database, including demos, blank boards, duplicates and imports. You can open a project created in a different browser without first receiving its link. If there are more than 50 results, click **Show all** beside the count to see them in one list or use the button at the bottom to load the next batch. Search and sorting always cover the entire library.

Search by title, project link or the first few characters of the project ID. Sort by **Last edited**, **Newest first** or **Name A–Z**. Click a row to open that project or its link icon to copy the address. Use the refresh button to see work saved in another browser. A dash in the **Created** column means an older board was edited before Patchpad tracked creation dates.

### Shared website library

For a site mounted at `/patchpad`, bookmark `/patchpad/projects`. **All projects** shows the entire database by default, including older work. The four recent shortcuts in the project menu are specific to this browser. Use **Refresh projects** to see new work while the library is open.

**Everyone with access to the app can discover, edit and delete every project**, including its notes and recordings. On a public site this includes anyone who visits. Use the site’s existing sign-in or `PATCHPAD_PASSWORD` to control who can enter.

Leave `PATCHPAD_LIBRARY_PASSWORD` unset for sharing. Setting it opts into a restricted library where each browser initially sees only the projects it has created or opened. **Unlock all projects** then requires that separate password. Known project links still grant edit access.

## Delete a project

Anyone who can edit a project can delete it. To keep a backup, open it and choose **Download project** first.

1. Open **All projects** and click the trash icon beside the project. For the board you have open, you can also click its name and choose **Delete project**.
2. Check the title and the first eight characters of the project ID against the link. Choose **Cancel** or press **Escape** to go back.
3. Confirm with **Delete project**. This permanently removes the board and its recordings for everyone, including unused takes. Its link stops working. If it was open, you return to the library. Other projects, duplicates and backups stay intact.

If someone saves a newer version before you confirm, Patchpad stops the deletion. Refresh the list or reload the project and review the changes. If someone deletes a board while you are editing it, **Save a copy** lets you keep the work in the open tab at a new address. Deleted audio files are unavailable for that copy.

When you delete the last project remembered by this browser, returning to the Patchpad home page opens the library. Choose **New project** when you’re ready to start another board.

## Play a component or the whole board

Press **Play** in the header of a drum machine, tab editor or recorder. When the component is on its own, only that component plays. An unplugged drum machine or tab editor follows its own phrase length. In the tab grid, **Space** does the same thing as the tab’s Play button.

Recorder and clock cables link playback in both directions. For example, patch a tab and a drum machine into two tracks on one recorder. Press **Play** on any of the three to start all three on the same beat. Press the square on any of them to stop the group. Note attachments only link positions on the canvas.

You can start a second group while the first keeps playing. Click a recorder’s ruler to cue its group or jump ahead during playback. If you unplug a cable, playback stays with the component you started. If you connect two playing groups, they follow the group you started first. The metronome follows one group at a time.

Use **Play** in the top toolbar to bring the whole board together. The top **Stop** button stops all groups. **Record** still uses the board and its armed tracks. The optional count-in runs only before recording.

## Make a first recording

1. Press **Play** to hear the demo. Press **Stop** to return to the beginning.
2. Select the synth and play its on-screen keys, or use **A S D F G H J K** on the computer keyboard. The small keyboard button displays the bindings.
3. Drag an instrument's output to a recorder socket. You can also tap each socket, in either order, or choose an input from the track name. A new cable arms its track. Click the cable to disconnect it.
4. Check the red arm buttons. Press **Record**, play, then press **Stop**. Recording also stops at the end of one pass. The bar count in the recorder controls the length. The loop button applies to playback.
5. Click a MIDI clip and choose **Edit piano roll** to correct pitches or timing. Preview the mix before applying an edit. The track menu also exports MIDI files.
6. For an audio take, click the track name and choose **Microphone** or the selected interface. Use **Audio devices…** in the same menu to change the input and arm that track. Patchpad asks for microphone access when needed.
7. **M** mutes a track and **S** solos it. Use **Export mix as WAV** in the project menu to render one pass without the metronome.

For a **one-bar count-in**, turn on **1234** beside the metronome or choose **1 bar count-in** in the tempo menu. Press **Record** or **R**. The timer lights up four beats at the project tempo, with a click on each beat even if the metronome is off. Recording starts on the next downbeat and runs for the full selected length. Press **Stop** or **R** during the count to cancel and keep the previous take. The setting starts off and stays in this browser across projects.

Synth overdubs add notes. Tab, drum and microphone takes replace the armed clip. A live drum pattern or tab repeats until you record a fixed take. Use **Play live drum pattern** in the track menu to hear drum edits again. For a tab, clear the recorded clip. Undo restores the previous take for the current editing session. Audio imports and microphone takes are limited to three minutes each. Playback uses the selected bar range and does not time-stretch recorded audio.

The global transport keeps all modules in 4/4 time. **Arp** plays held notes in eighths by default. Add a Clock to tap a tempo, then drag its blue socket to a drum machine, tab editor or synth. **Rate** sets live drum patterns, tabs or arpeggios to half, normal or double speed. A clock can drive several modules. Changing the rate leaves recorded events in place. The project BPM still controls the recorder and external MIDI clock.

Use **Send MIDI clock** in the Clock menu to sync an external device to Patchpad. The device follows that clock’s group and the global transport. Unrelated groups can play without starting the device. You can play a synth with a MIDI controller without setting up a clock.

Drag a module by its header. Drag the background to pan, scroll to zoom, and use the fit button to bring everything back into view. Use the pencil to draw directly on the board. On a small screen the default stack scrolls vertically. Switch to **Free canvas** to reposition modules, draw and zoom.

Drag the gold socket on a note to a module to attach it. The note follows when you move that module. Reposition the note independently by dragging its own header. Click the dotted cable or choose **Detach** from the note menu to separate them. On a touch screen, tap a gold or blue output, scroll to an outlined module, and tap it to connect.

## Add and name recorder tracks

Each recorder starts with four tracks. Use **Add track** in its header to add one empty track at a time, up to eight. Each new track has its own input, record arm, mute, solo and volume. Wait for a take or audio import to finish before adding tracks.

Double-click a track name or tap the name and choose **Rename track**. Enter up to 48 characters and press **Enter** or **Rename**. The title stays with the track when you change inputs, record, import audio or clear a clip. Individual MIDI and WAV downloads use that title. Clear the field and select **Rename** to restore the automatic name.

To undo an addition or title change, choose **Undo**. The recorder’s **⋯** menu also offers **Remove last track** when the last track is above four and has no input or clip. Existing four-track projects open as before.

## Extend a drum loop

1. Program the repeating 16-step beat. Choose **Make 4 bars** in the Drum Machine header. Each of the four bars starts with that beat.
2. Select a numbered bar to edit its pads. Try adding a fill to bar 4. The dice and **Clear bar** affect just the selected bar. Kit and swing apply to the whole pattern.
3. Choose **+4 bars** to append a copy of the last four bars. For example, a fill on bar 4 also appears on bar 8. Edit either fill independently. Use the arrows to page through groups of four, up to 32 bars.
4. Press **Play** to follow the current bar. Selecting a bar or painting a pad keeps the grid on that bar while playback continues. Click the small play arrow next to the step numbers to follow again.

The recorder length grows to fit the pattern and keeps any longer arrangement. A shorter drum pattern repeats. At half speed the 32-bar recorder can play up to 16 drum bars in a pass. Use normal speed to hear all 32. **Remove last 4 bars** and **Keep only bar 1** in the Drum Machine menu shorten the drum pattern while leaving the recorder length alone. **Undo** restores the previous pattern.

If a connected track holds a recorded drum take, extending the pattern switches the track to **Live** and keeps the take. Use **Play recorded drums** or **Play live drum pattern** in the track menu to switch versions. Recording a new drum take replaces the saved take.

## Choose audio inputs and outputs

Click **Audio** (the headphones icon) in the toolbar. You can record through a USB interface and play through the built-in speakers, use the same interface for both, or choose **System default** independently for either side.

1. Connect the interface and check that it appears in your computer’s sound settings. Click **Allow access** if device names are hidden. This briefly opens an input for the browser’s [device list](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/enumerateDevices) and then releases it. Use **Refresh devices** after connecting new equipment if needed.
2. Under **Input**, select the built-in microphone or an interface such as a Focusrite Scarlett. Choose the channel that matches the socket you plugged into. **Input 1** and **Input 2** each record one centered mono track. **Mono mix** combines the first two channels when available. **Inputs 1 + 2 (stereo)** saves the first channel on the left and the second on the right. Some browsers or interfaces supply only one channel.
3. Click **Test input** and play a few notes. The meter shows the signal without saving it or feeding it back to your speakers. Click **Stop test** or close the panel to release the input. Use the interface’s direct monitoring feature if you want to hear yourself during recording.
4. Under **Output**, select the interface, headphones or speakers. In Firefox, **Choose output…** opens the browser’s [speaker picker](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/selectAudioOutput). Click **Test output** to hear a short chime. If the browser lacks output switching, change the output in your computer or phone’s sound settings.
5. Click **Done**, then click a recorder track’s name and choose the input. If you opened **Audio devices…** from a track, **Use on track** connects and arms it directly. Press **Record**. All armed audio input tracks share that input and channel setting.

Device choices take effect immediately and stay in this browser across projects when local storage is available. Device names and IDs stay out of project files and shared links. Recorded audio stays with the project. If a saved input is missing, reconnect it or choose another before recording. If the output disappears, Patchpad tries the system output and displays a notice.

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
| `PATCHPAD_LIBRARY_PASSWORD` | empty | Leave empty for the shared library. Set a separate password only to restrict discovery of edit links. |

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

- A project URL is an edit link. Anyone with access to the server and the link can read the notes, download recordings and change or delete the project. There are no individual accounts, read-only links or simultaneous live collaboration. When two editors save different versions the second editor can save a separate copy.
- For a personal website, set a shared password over HTTPS or put the app behind your own sign-in. With the default shared library and no sign-in, the public can open, edit and delete all saved boards, create projects and upload audio. If you open it to the public, put storage quotas and request limits at the hosting layer.
- Keep the database outside the web root. Monitor disk usage. Uploaded audio stays in the database after a clip is cleared to support undo. Deleting a project removes its stored audio. Projects never expire automatically.
- The recent list and recovery drafts use browser storage. The server holds the saved board. Check the cloud status before leaving. Keep the tab in the foreground while recording.

## Transfer or back up your music

For one board, choose **Download project**. Open the new server and choose **Import project**. A `.patchpad` file includes the current modules, drawings, notes, cables and referenced WAVs. Importing creates a new address and leaves the existing board alone.

For the entire database, run the included snapshot tool with the same `PATCHPAD_DB` setting as the server. It can run while the app is open.

```sh
node backup.mjs
```

This creates a dated SQLite file inside `backups/`. You may also give the command a new destination filename. To restore, stop the service, place the snapshot at a **new** writable database path, point `PATCHPAD_DB` at it and restart. Keep the old database and its sidecar files together until you have checked the restored projects.
