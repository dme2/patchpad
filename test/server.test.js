import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createApp } from '../server.js'
import { emptyTrack, newProject, resizeDrumLoop, resizeRecorder } from '../shared/model.ts'
import { encodeWave } from '../src/audio/codec.ts'

async function site(options = {}) {
  const app = await createApp({ file: ':memory:', password: '', libraryPassword: '', ...options })
  app.listen(0, '127.0.0.1')
  await once(app, 'listening')
  const url = 'http://127.0.0.1:' + app.address().port
  const response = (path, init) => fetch(url + path, init)
  const send = (path, request, method = 'POST', headers = {}) =>
    response('/api/projects' + path, {
      method,
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(request),
    })
  const create = async (request = {}) => {
    const result = await send('', request)
    assert.equal(result.status, 201)
    return await result.json()
  }
  const read = async (id) => (await response('/api/projects/' + id)).json()
  const close = async () => {
    const done = once(app, 'close')
    app.close()
    await done
  }
  const wav = (id, data) =>
    response('/api/projects/' + id + '/audio', {
      method: 'POST',
      headers: { 'content-type': 'audio/wav' },
      body: data,
    })
  const list = (ids = [], headers = {}, password) =>
    send('/list', { ids, password }, 'POST', { origin: url, ...headers })
  return { response, send, create, read, close, wav, list }
}
const fixture = () => encodeWave([Float32Array.from([0, 0.5, -0.5, 0])], 44100)

test('project, URL, wiring, and binary audio survive a complete restart', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'patchpad-restart-'))
  const file = join(dir, 'studio.sqlite')
  t.after(() => rm(dir, { recursive: true, force: true }))
  const first = await site({ file })
  const doc = await first.create()
  const [original] = (await (await first.list()).json()).projects
  assert.equal(original.created, original.modified)
  assert.ok(Number.isSafeInteger(original.created))
  const drums = doc.project.modules[1]
  for (let i = 0; i < 3; i++) doc.project = resizeDrumLoop(doc.project, drums.id, 1)
  const recorderId = doc.project.modules[2].id
  for (let i = 0; i < 4; i++) doc.project = resizeRecorder(doc.project, recorderId, 1)
  doc.project.modules[1].pattern[3][191] = true
  const bytes = fixture()
  const response = await first.wav(doc.id, bytes)
  assert.equal(response.status, 201)
  const { asset } = await response.json()
  doc.project.title = 'On disk'
  doc.project.modules[3].text = 'After restart'
  doc.project.modules[2].tracks[7].title = 'Room mic'
  doc.project.modules[2].tracks[7].clip = {
    kind: 'audio',
    asset,
    duration: 4 / 44100,
    title: 'take',
    peaks: [0.5],
  }
  const result = await first.send('/' + doc.id, doc, 'PUT')
  assert.equal(result.status, 200)
  await first.close()

  const second = await site({ file })
  t.after(second.close)
  const loaded = await second.read(doc.id)
  const [summary] = (await (await second.list()).json()).projects
  assert.equal(summary.title, 'On disk')
  assert.equal(summary.created, original.created)
  assert.ok(summary.modified > summary.created)
  assert.equal(loaded.revision, 2)
  assert.deepEqual(loaded.project, doc.project)
  const restored = await second.response('/api/projects/' + doc.id + '/audio/' + asset)
  assert.equal(restored.status, 200)
  assert.equal(restored.headers.get('content-type'), 'audio/wav')
  assert.deepEqual(Buffer.from(await restored.arrayBuffer()), Buffer.from(bytes))
})

test('one writer wins at each revision, stale writes are never silently applied', async (t) => {
  const s = await site()
  t.after(s.close)
  const doc = await s.create()
  const results = await Promise.all(
    ['A', 'B'].map((title) => s.send('/' + doc.id, { ...doc, project: { ...doc.project, title } }, 'PUT')),
  )
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409])
  const latest = await s.read(doc.id)
  assert.equal(latest.revision, 2)
  assert.equal(latest.project.title, results[0].ok ? 'A' : 'B')
  assert.equal((await s.send('/' + doc.id, doc, 'PUT')).status, 409)
  assert.deepEqual(await s.read(doc.id), latest)
})

test('clips are project-scoped and duplication copies only referenced audio', async (t) => {
  const s = await site()
  t.after(s.close)
  const a = await s.create(),
    b = await s.create()
  const { asset } = await (await s.wav(a.id, fixture())).json()
  const { asset: unused } = await (await s.wav(a.id, fixture())).json()
  const clip = { kind: 'audio', title: 'Mic', asset, duration: 1, peaks: [0, 0.3] }
  const id = '/api/projects/' + b.id
  assert.equal((await s.response(id + '/audio/' + asset)).status, 404)
  b.project.modules[2].tracks[3].clip = clip
  assert.equal((await s.send('/' + b.id, b, 'PUT')).status, 404)
  a.project.modules[2].tracks[3].clip = clip
  const duplicate = await s.create({ from: a.id, project: a.project })
  assert.equal((await s.response('/api/projects/' + duplicate.id + '/audio/' + asset)).status, 200)
  assert.equal((await s.response('/api/projects/' + duplicate.id + '/audio/' + unused)).status, 404)
  assert.notEqual(a.id, b.id)
  assert.notEqual(a.id, duplicate.id)
  const { projects } = await (await s.list()).json()
  assert.deepEqual(new Set(projects.map((p) => p.id)), new Set([a.id, b.id, duplicate.id]))
  assert.equal(JSON.stringify(projects).includes(asset), false)
  assert.equal((await s.response('/api/projects')).status, 404)
})

test('deleting a project removes its saved and unused takes without affecting a duplicate', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'patchpad-delete-'))
  const file = join(dir, 'boards.sqlite')
  t.after(() => rm(dir, { recursive: true, force: true }))
  const s = await site({ file })
  const doc = await s.create()
  const path = '/' + doc.id
  const bytes = fixture()
  const { asset } = await (await s.wav(doc.id, bytes)).json()
  const { asset: unused } = await (await s.wav(doc.id, bytes)).json()
  doc.project.modules[2].tracks[3].clip = { kind: 'audio', title: 'Take', asset, duration: 1, peaks: [0.3] }
  const { revision } = await (await s.send(path, doc, 'PUT')).json()
  const copy = await s.create({ from: doc.id, project: doc.project })
  const result = await s.send(path, { revision }, 'DELETE', { 'x-forwarded-proto': 'https' })
  assert.equal(result.status, 200)
  assert.deepEqual(await result.json(), { id: doc.id })
  assert.equal((await s.send(path, { revision }, 'DELETE')).status, 404)
  assert.equal((await s.send(path, { ...doc, revision }, 'PUT')).status, 404)
  assert.equal((await s.wav(doc.id, bytes)).status, 404)
  await s.close()

  const check = new DatabaseSync(file, { readOnly: true })
  assert.deepEqual(
    check
      .prepare('SELECT project FROM audio')
      .all()
      .map((row) => row.project),
    [copy.id],
  )
  assert.deepEqual(check.prepare('PRAGMA foreign_key_check').all(), [])
  check.close()
  const restarted = await site({ file })
  t.after(restarted.close)
  const { projects } = await (await restarted.list([doc.id])).json()
  assert.deepEqual(
    projects.map((p) => p.id),
    [copy.id],
  )
  for (const suffix of ['', '/audio/' + asset, '/audio/' + unused])
    assert.equal((await restarted.response('/api/projects' + path + suffix)).status, 404)
  assert.deepEqual(await restarted.read(copy.id), copy)
  const wav = await restarted.response('/api/projects/' + copy.id + '/audio/' + asset)
  assert.deepEqual(Buffer.from(await wav.arrayBuffer()), Buffer.from(bytes))
})

test('deletion requires the exact project path and current revision and rejects cross-site requests', async (t) => {
  const s = await site({ libraryPassword: 'discovery only' })
  t.after(s.close)
  const doc = await s.create()
  const path = '/' + doc.id
  for (const bad of ['', '/list', '/invalid', path + '/audio', path + '/audio/' + crypto.randomUUID()])
    assert.equal((await s.send(bad, { revision: 1 }, 'DELETE')).status, 404)
  for (const revision of [undefined, 0, '1', -1, 1.5, true, null])
    assert.equal((await s.send(path, { revision }, 'DELETE')).status, 400)
  assert.equal((await s.send(path, doc, 'DELETE', { 'sec-fetch-site': 'cross-site' })).status, 403)
  assert.deepEqual(await s.read(doc.id), doc)
  const [original] = (await (await s.list([doc.id])).json()).projects
  doc.project.title = 'Newer title'
  assert.equal((await s.send(path, doc, 'PUT')).status, 200)
  assert.equal((await s.send(path, { revision: original.revision }, 'DELETE')).status, 409)
  assert.equal((await s.read(doc.id)).project.title, 'Newer title')
  // The library password only affects discovery. Anyone with this edit link may delete.
  const [latest] = (await (await s.list([doc.id])).json()).projects
  assert.equal((await s.send(path, { revision: latest.revision }, 'DELETE')).status, 200)
  assert.deepEqual((await (await s.list([doc.id])).json()).projects, [])
})

test('the library lists every committed project including repeated titles and omits private content', async (t) => {
  const s = await site()
  t.after(s.close)
  const empty = await s.list()
  assert.equal(empty.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await empty.json(), { scope: 'all', canUnlock: false, projects: [] })
  const ids = []
  for (let i = 0; i < 20; i++) ids.push((await s.create({ blank: true })).id)
  const doc = await s.create()
  doc.project.title = 'New name'
  doc.project.modules[3].text = 'Private text'
  assert.equal((await s.send('/' + doc.id, doc, 'PUT')).status, 200)
  assert.equal((await s.send('', { project: { invalid: true } })).status, 422)
  const { projects } = await (await s.list()).json()
  assert.equal(projects.length, 21)
  assert.deepEqual(
    projects.map((p) => p.id),
    [doc.id, ...ids.reverse()],
  )
  assert.deepEqual(projects[0], {
    id: doc.id,
    revision: 2,
    title: 'New name',
    created: projects[0].created,
    modified: projects[0].modified,
    kinds: ['synth', 'drums', 'recorder', 'note'],
    tempo: 108,
  })
  assert.deepEqual(projects[1].kinds, [])
  assert.ok(!JSON.stringify(projects).includes('Private text'))
})

test('older boards migrate without guessing creation dates or changing the saved document', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'patchpad-legacy-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'boards.sqlite')
  const original = new DatabaseSync(file)
  original.exec(
    'CREATE TABLE projects(id TEXT PRIMARY KEY, revision INTEGER NOT NULL DEFAULT 1, project TEXT NOT NULL, modified INTEGER NOT NULL)',
  )
  const project = newProject()
  const put = original.prepare('INSERT INTO projects VALUES (?,?,?,?)')
  const id = crypto.randomUUID()
  put.run(id, 7, JSON.stringify(project), 8888)
  put.run(crypto.randomUUID(), 1, JSON.stringify(project), 7777)
  original.close()
  const s = await site({ file })
  t.after(s.close)
  const { projects } = await (await s.list()).json()
  assert.deepEqual(
    projects.map((p) => [p.modified, p.created]),
    [
      [8888, null],
      [7777, 7777],
    ],
  )
  assert.deepEqual(await s.read(id), { id, project, revision: 7 })
})

test('hosted requests include all projects by default, even with no known links', async (t) => {
  const s = await site()
  t.after(s.close)
  const a = await s.create()
  const b = await s.create()
  for (const headers of [
    { origin: 'https://example.com' },
    { 'x-forwarded-for': '203.0.113.2' },
    { forwarded: 'for=example.com' },
  ]) {
    const { scope, canUnlock, projects } = await (
      await s.list([a.id, a.id, crypto.randomUUID()], headers)
    ).json()
    assert.equal(scope, 'all')
    assert.equal(canUnlock, false)
    assert.deepEqual(
      projects.map((p) => p.id),
      [b.id, a.id],
    )
    assert.deepEqual((await (await s.list([], headers)).json()).projects, projects)
  }
  assert.equal((await s.list([], { 'sec-fetch-site': 'cross-site' })).status, 403)
  assert.equal((await s.list(['invalid'])).status, 400)
  assert.equal((await s.response('/api/projects/list')).status, 404)
})

test('an explicit library password still limits discovery to known links until unlocked', async (t) => {
  const locked = await site({ libraryPassword: 'for the owner' })
  t.after(locked.close)
  const doc = await locked.create()
  const second = await locked.create()
  const known = await (await locked.list([doc.id], { 'x-forwarded-proto': 'https' })).json()
  assert.equal(known.scope, 'device')
  assert.deepEqual(
    known.projects.map((p) => p.id),
    [doc.id],
  )
  assert.deepEqual(await (await locked.list()).json(), { scope: 'device', canUnlock: true, projects: [] })
  assert.equal((await locked.list([], {}, 'wrong')).status, 403)
  const unlocked = await (await locked.list([], { origin: 'https://example.com' }, 'for the owner')).json()
  assert.equal(unlocked.scope, 'all')
  assert.deepEqual(
    unlocked.projects.map((p) => p.id),
    [second.id, doc.id],
  )
  assert.equal((await (await locked.list()).json()).projects.length, 0)
})

test('invalid input, broken cables, and out-of-range settings cannot corrupt a saved project', async (t) => {
  const s = await site()
  t.after(s.close)
  const doc = await s.create()
  for (const alter of [
    (p) => (p.modules[2].tracks[0].source = 'missing'),
    (p) => (p.modules[2].tracks[3].source = p.modules[3].id),
    (p) => p.modules[2].tracks.push(...Array.from({ length: 5 }, emptyTrack)),
    (p) => p.modules[2].tracks.pop(),
    (p) => (p.modules[2].tracks[0].title = 'x'.repeat(49)),
    (p) => (p.modules[2].tracks[0].title = '   '),
    (p) => (p.modules[1].id = p.modules[0].id),
    (p) => (p.tempo = 0),
    (p) => (p.modules[0].patch.attack = 99),
    (p) => (p.modules[3].text = 'x'.repeat(12001)),
    (p) => (p.modules[1].pattern[0].length = 15),
  ]) {
    const next = structuredClone(doc)
    alter(next.project)
    assert.equal((await s.send('/' + doc.id, next, 'PUT')).status, 422)
  }
  assert.deepEqual(await s.read(doc.id), doc)
  assert.equal((await s.wav(doc.id, new Uint8Array([0, 1, 2]))).status, 422)
  const malformed = fixture()
  new DataView(malformed).setUint32(40, 0, true)
  assert.equal((await s.wav(doc.id, malformed)).status, 422)
  assert.equal((await s.response('/api/projects', { method: 'POST', body: '{}' })).status, 415)
  assert.equal((await s.send('', {}, 'POST', { 'sec-fetch-site': 'cross-site' })).status, 403)
  assert.equal((await s.response('/server.js')).status, 404)
  assert.equal((await s.response('/data/patchpad.sqlite')).status, 404)
})

test('optional password restricts both project reads and writes', async (t) => {
  const s = await site({ password: 'studio password' })
  t.after(s.close)
  const headers = { authorization: 'Basic ' + Buffer.from('studio:studio password').toString('base64') }
  const unauthenticated = await s.send('', {})
  assert.equal(unauthenticated.status, 401)
  assert.match(unauthenticated.headers.get('www-authenticate'), /^Basic/)
  const created = await s.send('', { blank: true }, 'POST', headers)
  assert.equal(created.status, 201)
  const { id, project } = await created.json()
  assert.equal(project.modules.length, 0)
  assert.equal((await s.response('/api/projects/' + id)).status, 401)
  assert.equal((await s.response('/api/projects/' + id, { headers })).status, 200)
  const proxy = { origin: 'https://example.com', 'x-forwarded-proto': 'https' }
  assert.equal((await s.list([], proxy)).status, 401)
  assert.deepEqual(
    (await (await s.list([], { ...proxy, ...headers })).json()).projects.map((p) => p.id),
    [id],
  )
  assert.equal((await s.send('/' + id, { revision: 1 }, 'DELETE')).status, 401)
  assert.equal((await s.send('/' + id, { revision: 1 }, 'DELETE', headers)).status, 200)
})
