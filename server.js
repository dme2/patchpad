import http from 'node:http'
import { randomUUID, timingSafeEqual, createHash } from 'node:crypto'
import { mkdirSync, existsSync, createReadStream, readFileSync } from 'node:fs'
import { resolve, dirname, extname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { allAudio, MAX_SECONDS, newProject, projectSchema } from './shared/model.ts'
import { createMacMidi, isLocalRequest } from './scripts/macMidi.js'

const root = dirname(fileURLToPath(import.meta.url))
const dist = join(root, 'dist')
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
const maxProjectBytes = 4 * 1024 * 1024
const maxAudioBytes = 36 * 1024 * 1024
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
}

class RequestError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function reply(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(data))
}

async function read(req, binary = false) {
  const max = binary ? maxAudioBytes : maxProjectBytes
  const type = binary ? 'audio/wav' : 'application/json'
  if (req.headers['content-type']?.split(';')[0] !== type) throw new RequestError(415, 'Unsupported format.')
  if (Number(req.headers['content-length']) > max) throw new RequestError(413, 'Upload too large.')
  let n = 0
  const chunks = []
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    n += chunk.length
    if (n > max) throw new RequestError(413, 'Upload too large.')
    chunks.push(chunk)
  }
  const bytes = Buffer.concat(chunks)
  if (binary) return bytes
  try {
    const parsed = JSON.parse(bytes.toString('utf8'))
    if (parsed && typeof parsed === 'object') return parsed
  } catch {
    /* invalid JSON */
  }
  throw new RequestError(400, 'Invalid request.')
}

// The client normalizes all imported and recorded audio to canonical 16-bit PCM.
function validWave(buf) {
  if (
    buf.length < 46 ||
    buf.toString('ascii', 0, 4) !== 'RIFF' ||
    buf.toString('ascii', 8, 16) !== 'WAVEfmt ' ||
    buf.readUInt32LE(4) !== buf.length - 8 ||
    buf.readUInt32LE(16) !== 16 ||
    buf.readUInt16LE(20) !== 1 ||
    buf.readUInt16LE(34) !== 16 ||
    buf.toString('ascii', 36, 40) !== 'data' ||
    buf.readUInt32LE(40) !== buf.length - 44
  )
    return false
  const rate = buf.readUInt32LE(24),
    channels = buf.readUInt16LE(22)
  return (
    rate >= 8000 &&
    rate <= 48000 &&
    (channels === 1 || channels === 2) &&
    buf.readUInt16LE(32) === channels * 2 &&
    buf.readUInt32LE(28) === rate * channels * 2 &&
    (buf.length - 44) % (channels * 2) === 0 &&
    buf.length - 44 <= MAX_SECONDS * rate * channels * 2
  )
}

function storage(file) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(file)
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA foreign_keys=ON;
    PRAGMA busy_timeout=5000;
    BEGIN IMMEDIATE;
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY, revision INTEGER NOT NULL DEFAULT 1, project TEXT NOT NULL,
      modified INTEGER NOT NULL, created INTEGER
    );
    CREATE TABLE IF NOT EXISTS audio (
      project TEXT REFERENCES projects(id) ON DELETE CASCADE,
      id TEXT NOT NULL, bytes BLOB NOT NULL, created INTEGER NOT NULL,
      PRIMARY KEY (project,id)
    );
  `)
  // Old databases only tracked the last save. An untouched board still
  // has its original timestamp. Leave older edited boards' dates unknown.
  if (
    !db
      .prepare('PRAGMA table_info(projects)')
      .all()
      .some((column) => column.name === 'created')
  ) {
    db.exec(`
      ALTER TABLE projects ADD COLUMN created INTEGER;
      UPDATE projects SET created=modified WHERE revision=1;
    `)
  }
  db.exec('COMMIT')
  return db
}

function validateProject(raw) {
  const result = projectSchema.safeParse(raw)
  if (!result.success) throw new RequestError(422, 'Invalid project data.')
  return result.data
}

// Everyone admitted by the site can discover every project, including behind
// a proxy. Only an explicit library password restricts discovery to known links.
async function listProjects(db, req, res, libraryPassword) {
  const { ids = [], password } = await read(req)
  if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string' && uuid.test(id)))
    throw new RequestError(400, 'Invalid project list.')
  const all = !libraryPassword || (typeof password === 'string' && samePassword(password, libraryPassword))
  if (password !== undefined && !all) throw new RequestError(403, 'Incorrect library password.')

  // Read only the summary fields. The project document and recordings are
  // fetched separately when the user actually opens a board.
  const where = all ? '' : 'WHERE id IN (SELECT value FROM json_each(?))'
  const rows = db
    .prepare(
      `
    SELECT id, revision, created, modified, json_extract(project, '$.title') AS title,
      json_extract(project, '$.tempo') AS tempo,
      (SELECT json_group_array(json_extract(value, '$.kind'))
       FROM json_each(p.project, '$.modules')) AS kinds
    FROM projects p ${where} ORDER BY modified DESC, rowid DESC
  `,
    )
    .all(...(all ? [] : [JSON.stringify(ids)]))
  reply(res, 200, {
    scope: all ? 'all' : 'device',
    canUnlock: !all && !!libraryPassword,
    projects: rows.map((row) => ({ ...row, kinds: JSON.parse(row.kinds) })),
  })
}

async function api(db, req, res, path, libraryPassword) {
  const [, , collection, id, section, asset, extra] = path.split('/')
  const missing = () => {
    throw new RequestError(404, 'Project or recording not found.')
  }
  if (collection !== 'projects' || extra !== undefined) missing()
  if (path === '/api/projects/list' && req.method === 'POST')
    return listProjects(db, req, res, libraryPassword)
  if (!id && req.method === 'POST' && !section) {
    const body = await read(req)
    const project = body.project ? validateProject(body.project) : newProject(body.blank === true)
    const key = randomUUID()
    db.exec('BEGIN IMMEDIATE')
    try {
      const now = Date.now()
      db.prepare('INSERT INTO projects (id,project,modified,created) VALUES (?,?,?,?)').run(
        key,
        JSON.stringify(project),
        now,
        now,
      )
      for (const audio of allAudio(project)) {
        if (
          typeof body.from !== 'string' ||
          !db
            .prepare('INSERT INTO audio SELECT ?, id, bytes, ? FROM audio WHERE project=? AND id=?')
            .run(key, Date.now(), body.from, audio).changes
        )
          missing()
      }
      db.exec('COMMIT')
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
    return reply(res, 201, { id: key, project, revision: 1 })
  }
  if (!id || !uuid.test(id)) missing()
  const missingProject = () =>
    reply(res, 404, { code: 'project_missing', error: 'This project no longer exists.' })
  const exists = () => db.prepare('SELECT 1 FROM projects WHERE id=?').get(id)
  if (req.method === 'DELETE' && section === undefined) {
    const { revision } = await read(req)
    if (!Number.isSafeInteger(revision) || revision < 1)
      throw new RequestError(400, 'A project revision is required.')
    // Check and delete in one statement. The foreign key also removes unused takes.
    const deleted = db.prepare('DELETE FROM projects WHERE id=? AND revision=?').run(id, revision)
    if (!deleted.changes) {
      if (!exists()) return missingProject()
      throw new RequestError(409, 'This project changed. Review the latest version before deleting it.')
    }
    return reply(res, 200, { id })
  }
  const row = db.prepare('SELECT revision, project FROM projects WHERE id=?').get(id)
  if (!row) return missingProject()
  if (!section && asset === undefined) {
    if (req.method === 'GET')
      return reply(res, 200, { id, revision: row.revision, project: JSON.parse(row.project) })
    if (req.method === 'PUT') {
      const body = await read(req)
      if (!exists()) return missingProject()
      const project = validateProject(body.project)
      for (const audio of allAudio(project)) {
        if (!db.prepare('SELECT 1 FROM audio WHERE project=? AND id=?').get(id, audio)) missing()
      }
      const update = db.prepare(
        'UPDATE projects SET project=?, modified=?, revision=revision+1 WHERE id=? AND revision=?',
      )
      if (
        !Number.isSafeInteger(body.revision) ||
        !update.run(JSON.stringify(project), Date.now(), id, body.revision).changes
      ) {
        throw new RequestError(409, 'A newer version of this project has been saved.')
      }
      return reply(res, 200, { revision: body.revision + 1 })
    }
  }
  if (section === 'audio') {
    if (req.method === 'POST' && !asset) {
      const data = await read(req, true)
      if (!validWave(data)) throw new RequestError(422, 'Unsupported WAV recording.')
      const key = randomUUID()
      // The project can disappear while an upload is in flight.
      const uploaded = db
        .prepare('INSERT INTO audio SELECT id, ?, ?, ? FROM projects WHERE id=?')
        .run(key, data, Date.now(), id)
      if (!uploaded.changes) return missingProject()
      return reply(res, 201, { asset: key })
    }
    if (req.method === 'GET' && uuid.test(asset)) {
      const result = db.prepare('SELECT bytes FROM audio WHERE project=? AND id=?').get(id, asset)
      if (!result) missing()
      res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': result.bytes.byteLength })
      return res.end(result.bytes)
    }
  }
  missing()
}

function samePassword(candidate, password) {
  const digest = (value) => createHash('sha256').update(value).digest()
  return timingSafeEqual(digest(candidate), digest(password))
}

function allowed(header, password) {
  if (!password) return true
  if (!header?.startsWith('Basic ')) return false
  const credentials = Buffer.from(header.slice(6), 'base64').toString()
  return credentials.includes(':') && samePassword(credentials.slice(credentials.indexOf(':') + 1), password)
}

export async function createApp({
  file = process.env.PATCHPAD_DB || join(root, 'data', 'patchpad.sqlite'),
  password = process.env.PATCHPAD_PASSWORD,
  libraryPassword = process.env.PATCHPAD_LIBRARY_PASSWORD,
  dev = false,
  macMidi,
  basePath = process.env.PATCHPAD_PATH || '',
} = {}) {
  const mount = basePath.replace(/\/+$/, '')
  if (!/^(?:\/[A-Za-z0-9_-]+)*$/.test(mount)) throw new Error('PATCHPAD_PATH must be a path like /music')
  const setBase = (html) => html.replace('<base href="/"', '<base href="' + mount + '/"')
  const db = storage(file)
  const midiKey = macMidi ? randomUUID() : undefined
  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Robots-Tag', 'noindex, nofollow')
    res.setHeader('X-Frame-Options', 'SAMEORIGIN')
    try {
      if (!allowed(req.headers.authorization, password)) {
        res.setHeader('WWW-Authenticate', 'Basic realm="Patchpad"')
        return reply(res, 401, { error: 'Password required.' })
      }
      const requested = new URL(req.url, 'http://localhost')
      if (mount && requested.pathname === mount) {
        res.writeHead(308, { Location: mount + '/' + requested.search })
        return res.end()
      }
      if (!requested.pathname.startsWith(mount + '/')) return reply(res, 404, { error: 'Not found.' })
      const path = requested.pathname.substring(mount.length)
      if (path === '/api/mac-midi' && macMidi) {
        if (
          req.method !== 'POST' ||
          !isLocalRequest(req) ||
          req.headers.origin !== 'http://' + req.headers.host ||
          req.headers['sec-fetch-site'] !== 'same-origin' ||
          req.headers['x-patchpad-midi'] !== midiKey
        )
          return reply(res, 403, { error: 'Mac MIDI is only available in this local Patchpad window.' })
        const { uid } = await read(req)
        if (res.destroyed) return
        if (uid === undefined) return reply(res, 200, await macMidi.list())
        if (!Number.isInteger(uid) || uid < -2147483648 || uid > 2147483647)
          return reply(res, 400, { error: 'Invalid MIDI source.' })
        return macMidi.listen(uid, res)
      }
      if (path.startsWith('/api/')) {
        if (req.headers['sec-fetch-site'] === 'cross-site' && req.method !== 'GET')
          throw new RequestError(403, 'Cross-site request denied.')
        return await api(db, req, res, path, libraryPassword)
      }
      if (vite) return vite.middlewares(req, res)
      if (!['GET', 'HEAD'].includes(req.method)) return reply(res, 405, { error: 'Unsupported method.' })
      const page = path === '/' || /^\/projects\/?$/.test(path) || /^\/p\/[\w-]+\/?$/.test(path)
      const resource = page ? 'index.html' : path.substring(1)
      if (
        !/^(index\.html|mark\.svg|capture\.js|assets\/[\w.-]+)$/.test(resource) ||
        !mime[extname(resource)]
      ) {
        return reply(res, 404, { error: 'Not found.' })
      }
      const filename = join(dist, resource)
      if (!existsSync(filename)) return reply(res, 404, { error: 'Run npm run build first.' })
      res.setHeader('Content-Type', mime[extname(resource)])
      if (resource.startsWith('assets/'))
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'self'",
      )
      if (page) {
        let html = setBase(readFileSync(filename, 'utf8'))
        if (midiKey && isLocalRequest(req))
          html = html.replace('</head>', '<meta name="patchpad-mac-midi" content="' + midiKey + '" /></head>')
        return res.end(html)
      }
      createReadStream(filename)
        .on('error', () => res.destroy())
        .pipe(res)
    } catch (err) {
      if (!(err instanceof RequestError)) console.error(err)
      if (!res.headersSent)
        reply(res, err.status || 500, { error: err.status ? err.message : 'Unable to process request.' })
    }
  })
  const vite = dev
    ? await (
        await import('vite')
      ).createServer({
        root,
        base: mount + '/',
        plugins: [{ name: 'project-base', transformIndexHtml: setBase }],
        server: {
          middlewareMode: true,
          hmr: { server },
          fs: {
            deny: [
              '.env',
              '.env.*',
              '*.{crt,pem}',
              '**/.git/**',
              '**/data/**',
              '**/*.sqlite*',
              '**/.artifacts/**',
            ],
          },
        },
        appType: 'spa',
      })
    : null
  server.once('close', () => {
    db.close()
    void vite?.close()
  })
  return server
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const port = Number(process.env.PORT || 3210)
  const host = process.env.HOST || '127.0.0.1'
  const dev = process.argv.includes('--dev')
  if (!dev && !existsSync(join(dist, 'index.html'))) {
    console.error('Run npm run build before npm start, or use npm run dev.')
    process.exit(1)
  }
  const macMidi = process.argv.includes('--mac-midi') ? createMacMidi(root, host) : undefined
  const app = await createApp({ dev, macMidi })
  if (macMidi) {
    // End live input streams so the process can close SQLite and remove the
    // temporary helper when this local server is stopped from the terminal.
    const shutdown = () => {
      app.close()
      app.closeAllConnections()
    }
    process.once('SIGTERM', shutdown)
    process.once('SIGINT', shutdown)
  }
  app.listen(port, host, () => console.log('Patchpad running at http://' + host + ':' + app.address().port))
}
