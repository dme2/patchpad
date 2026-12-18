# Deploy Patchpad on your website

Run **one Node.js service with a persistent disk** behind your site's HTTPS endpoint. The service hosts the interface, saves boards and stores recordings. Uploading only `dist/` leaves the project API unavailable.

Use **`Patchpad.zip`** for deployment. The archive includes the built interface, server and backup tool. It contains no projects, recordings or passwords. If you use the source archive, run `npm ci` and `npm run release` in its `patchpad/` directory first, then use `release/Patchpad.zip`.

## 1. Choose the address and storage

| Public address | `PATCHPAD_PATH` | What the proxy forwards |
| --- | --- | --- |
| `https://example.com/music/` | `/music` | All of `/music/`, including the prefix |
| `https://music.example.com/` | Leave unset | All paths on that subdomain |

If the existing website only serves static files, run Patchpad on a separate Node host, point the subdomain at it, enable HTTPS and add a link from the main site. Open the app directly. It blocks embedding from other origins.

Use a maintained Node.js release that meets the project's **22.18+** minimum. Keep the database on a local filesystem or attached persistent volume that survives redeploys. Mount the **directory** so SQLite can write its `-wal` and `-shm` files alongside the database. Avoid shared network filesystems with [SQLite write-ahead logging](https://www.sqlite.org/wal.html).

## 2. Configure the service

Extract the ZIP and use the inner `Patchpad/` directory as the working directory. The start command is `node server.mjs`. No npm install or build is needed on the host.

| Setting | Value for the example | When to change it |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Keep loopback for a same-host proxy. Use `0.0.0.0` if the platform routes to a container's network interface. Restrict direct access to the backend port. |
| `PORT` | `3210` | Use the platform's assigned port if it supplies one. |
| `PATCHPAD_PATH` | `/music` | Match the table above. Use only the path, without a domain. |
| `PATCHPAD_DB` | `/var/lib/patchpad/projects.sqlite` | Use an absolute filename on the persistent volume, outside the release and public web directories. |
| `PATCHPAD_PASSWORD` | Set privately | Choose a unique password in the host's secret settings or use an existing sign-in gate covering the entire app and API. |
| `PATCHPAD_LIBRARY_PASSWORD` | Leave unset for sharing | Set only if you want a separate password to discover projects the browser has never opened. |

**A project URL grants edit access.** Anyone who can reach the app and has the link can read its notes, download audio and change or delete the project. With no access gate, visitors can also create projects and upload audio. There are no individual accounts or view-only links. The built-in password uses [HTTP Basic authentication](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Authentication#security_of_basic_authentication) and accepts any username. Use HTTPS and keep secrets out of URLs, source control and the web root.

### Shared project library

**Everyone admitted to Patchpad can find, edit and permanently delete all projects, including existing ones.** If the website has no sign-in, this includes the public. Leave `PATCHPAD_LIBRARY_PASSWORD` unset for this behavior. The site sign-in and `PATCHPAD_PASSWORD` still control access to the whole application.

Deploy the updated **Node server** and its matching `dist/` folder together. Keep the same `PATCHPAD_PATH`, database and volume. If your database is inside the old installation, point `PATCHPAD_DB` to its existing absolute filename before switching releases. Restart the service. There is no data import or schema change for this update.

Use `/projects` at the root or `/patchpad/projects` for a site mounted at `/patchpad`. The library lists every project on that server, including projects created by other visitors. The project menu still has four recent shortcuts per browser.

To restrict discovery instead, configure a separate `PATCHPAD_LIBRARY_PASSWORD` and restart. Visitors will see only the projects they already know until they use **Unlock all projects**. This does not revoke individual edit links.

On a managed host, configure one instance, automatic restarts and the settings above. Continue to step 3 if you manage the proxy, or step 4 if the host handles HTTPS and routing.

### Example for a Linux server with systemd

This example assumes an existing HTTPS site and a system-wide Node installation. Check `command -v node` and adjust `/usr/bin/node` below if needed. Use an unprivileged `patchpad` service account. On Debian or Ubuntu, if the user and group do not already exist, create them with `sudo useradd --system --user-group --home-dir /var/lib/patchpad --shell /usr/sbin/nologin patchpad`.

For the first install, run these commands from the folder containing the ZIP.

```sh
node --version
sudo mkdir -p /opt/patchpad/v1
sudo unzip Patchpad.zip -d /opt/patchpad/v1
sudo install -d -o patchpad -g patchpad -m 0700 /var/lib/patchpad /var/backups/patchpad
sudo touch /etc/patchpad.env
sudo chown root:patchpad /etc/patchpad.env
sudo chmod 0640 /etc/patchpad.env
sudoedit /etc/patchpad.env
```

Enter the following settings. If using the built-in password, add a fifth line with `PATCHPAD_PASSWORD=` followed by a long, randomly generated password. An empty value disables the password prompt.

```dotenv
HOST=127.0.0.1
PORT=3210
PATCHPAD_PATH=/music
PATCHPAD_DB=/var/lib/patchpad/projects.sqlite
```

Save this unit as `/etc/systemd/system/patchpad.service`. Node reads the settings using [`--env-file`](https://nodejs.org/api/cli.html#--env-filefile). The [systemd restart policy](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html#Restart=) brings the service back after a failure.

```ini
[Unit]
Description=Patchpad music whiteboard
After=network.target

[Service]
User=patchpad
Group=patchpad
WorkingDirectory=/opt/patchpad/v1/Patchpad
ExecStart=/usr/bin/node --env-file=/etc/patchpad.env server.mjs
Restart=on-failure
RestartSec=5
UMask=0077
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
```

If you are moving a whole database, place the snapshot as described in step 5 before the first start. Otherwise Patchpad creates an empty database.

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now patchpad
sudo systemctl status patchpad --no-pager
```

## 3. Route the website to Patchpad

For an existing Nginx site, place these locations **inside the HTTPS server block** for your domain. Keep the rest of the site's routing intact.

```nginx
location = /music {
    return 308 /music/;
}

location ^~ /music/ {
    client_max_body_size 36m;
    proxy_pass http://127.0.0.1:3210;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_cache off;
}
```

Keep [`proxy_pass`](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_pass) free of a trailing slash so the backend receives `/music/p/…`, `/music/api/…` and `/music/assets/…` unchanged. For a dedicated subdomain, omit the redirect, use `location /` and remove `PATCHPAD_PATH`. Allow [36 MiB request bodies](https://nginx.org/en/docs/http/ngx_http_core_module.html#client_max_body_size) at every proxy in front of the app. Keep project and audio responses out of shared caches. Treat access logs as private because request paths contain project IDs.

```sh
sudo nginx -t && sudo systemctl reload nginx
```

## 4. Verify before sharing a link

With the built-in password enabled, the first command should return **401**. The second prompts for your password and should return **200**. Substitute your address. If your site handles sign-in, check its login flow instead.

```sh
curl -sS -o /dev/null -w '%{http_code}\n' https://example.com/music/
curl -sS -u patchpad -o /dev/null -w '%{http_code}\n' https://example.com/music/
```

1. Open the HTTPS URL in a browser. Edit a note, move a module and record or import a short audio clip. Wait for **Saved**.
2. Use **Copy link**. Open that exact `/music/p/<id>` URL in a private window, sign in and check the note, cables and audio playback.
3. Visit `/music/projects` in a fresh browser profile without opening a project link first. After site sign-in, the saved board should be visible. If you deliberately set a library password, select **Unlock all projects**. Restart the service and check the saved board again. Repeat after redeploying to confirm the volume persists.
4. On the intended device, open **Audio** and try **Test input** and **Test output**. Check [microphone permission](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia), [speaker selection](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/selectAudioOutput) and, if used, [Web MIDI](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/requestMIDIAccess) over HTTPS. If your site sets a Permissions Policy, allow `microphone` and `speaker-selection` for the app’s own origin.

Audio devices connect to each visitor’s browser. The web server needs no audio hardware or driver. Patchpad uses [Web Audio output selection](https://developer.mozilla.org/en-US/docs/Web/API/AudioContext/setSinkId) where available, then [media element routing](https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/setSinkId) in browsers that support it. Other browsers follow the operating system’s output. The app stores device choices in browser storage and keeps them out of the project database.

For a hosted site, keep the standard start command. Visitors use **MIDI In → Test input** to check their own controller in a supported browser. The optional `--mac-midi` flag is for local playback on the Mac running Patchpad. Leave it off on web servers.

## 5. Move projects and make backups

**One board, new URL.** On the old server, choose **Download project** from the project menu. On the new server choose **Import project** and select the `.patchpad` file. The board and referenced recordings receive a new project address.

**All boards, same IDs.** The full library moves with SQLite. Recent shortcuts and recovery drafts stay in the browser. Wait for **Saved** and pause editing during the move. In the original project folder, run `node backup.mjs` with the original `PATCHPAD_DB` setting. With the default local setup, this reads `data/patchpad.sqlite` and prints the new snapshot path under `backups/`.

Transfer the snapshot privately to the new host. With the destination service stopped, copy it to a **new, unused** database filename. Give the service user read and write access to the file and its directory. Set `PATCHPAD_DB` to that file, start the service and open `https://example.com/music/p/<original-id>`. Only the domain and path prefix change. A snapshot replaces the set of boards the service opens. Use individual imports to merge boards into an existing installation.

**Ongoing backups.** The included [SQLite backup](https://nodejs.org/api/sqlite.html#sqlitebackupsourcedb-path-options) tool works while Patchpad is running. For the Linux example, run the following on the server.

```sh
sudo -u patchpad /usr/bin/node --env-file=/etc/patchpad.env \
  /opt/patchpad/v1/Patchpad/backup.mjs \
  "/var/backups/patchpad/patchpad-$(date -u +%Y%m%dT%H%M%SZ).sqlite"
```

Keep a protected copy off the server. Test recovery by starting a separate instance against a **copy** of the snapshot and checking a known link and recording. Copying only the live `.sqlite` file can miss recent commits. Monitor disk space because clearing a clip leaves the uploaded audio in storage.

## 6. Update or roll back

**Project deletion.** Back up the database before updating. Deploy `server.mjs` and the matching `dist/` together, keep the same database and restart Node. No migration or new setting is required. Make sure the proxy forwards `DELETE` requests with JSON bodies to `/patchpad/api/projects/<id>` for a site mounted at `/patchpad`. The library password only controls discovery. Every editor can delete a project and all its recordings for everyone. Rolling back the app alone cannot restore a deleted project.

To verify deletion, create a temporary project with a unique name and copy its link. In **All projects**, click its trash icon, check the project name and short ID, then choose **Delete project**. Refresh the library and open the copied link. The project should be absent from the list and the link should say the project no longer exists.

**Eight-track recorder update.** Deploy `server.mjs` and `dist/` together, keep your existing `PATCHPAD_DB` and restart Node. No database migration is needed. Refresh open browser tabs after saving. The previous version expects exactly four tracks and cannot retain custom track titles. Before rolling back, keep a backup of any projects edited with this release.

To check the update, open a test project, select **Add track** four times and use **Rename track** on track eight. Wait for **Saved** and reload the project. All eight tracks and the custom title should still be there.

- **Update.** Wait for saves, take a snapshot and extract the new ZIP to a fresh directory such as `/opt/patchpad/v2`. Change the service's `WorkingDirectory` and the path used by the backup command. Keep the same environment file and persistent volume. Run `sudo systemctl daemon-reload`, then `sudo systemctl restart patchpad`. Repeat step 4.
- **Roll back.** Point the service back to the previous release and repeat the reload and restart. If the old release cannot use the current database, preserve it and its sidecar files, then follow step 5 with a copy of the pre-update snapshot. Changes made after that snapshot will be absent from the restored copy.

## Troubleshooting

| Symptom | First check |
| --- | --- |
| 502 from the proxy | Check the backend port and `sudo journalctl -u patchpad -n 50 --no-pager`. Confirm the Node path and database permissions. |
| 404 on a saved link, missing styles or a failed API call | Match `PATCHPAD_PATH` to the public URL and check that the proxy preserves the prefix. |
| 413 during upload | Check all proxy and hosting limits. Patchpad accepts up to 36 MiB per WAV request, three minutes per clip and 4 MiB per project JSON request. |
| A new demo appears after deployment | Open a known project URL. If that fails, verify the database filename and mounted volume before creating or restoring data. |
| Only recently opened projects appear | Verify the new Node server is running and `PATCHPAD_LIBRARY_PASSWORD` is unset. Use **All projects** in the toolbar. The project menu shows just four shortcuts. |
| 409 while saving | Another tab saved a newer revision. Choose **Save a copy** to preserve the edits in the current tab. |
| 409 while deleting | Another editor saved a newer version. Review that version before deciding whether to delete it. |
