import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../server.js'
import { encodeWave } from '../src/audio/codec.ts'

async function site(options = {}) {
  const app = await createApp({ file: ':memory:', password: '', ...options })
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
  return { response, send, create, read, close, wav }
}
const fixture = () => encodeWave([Float32Array.from([0, 0.5, -0.5, 0])], 44100)

test('project, URL, wiring, and binary audio survive a complete restart', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'patchpad-restart-'))
  const file = join(dir, 'studio.sqlite')
  t.after(() => rm(dir, { recursive: true, force: true }))
  const first = await site({ file })
  const doc = await first.create()
  const bytes = fixture()
  const response = await first.wav(doc.id, bytes)
  assert.equal(response.status, 201)
  const { asset } = await response.json()
  doc.project.title = 'On disk'
  doc.project.modules[3].text = 'After restart'
  doc.project.modules[2].tracks[3].clip = {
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
  assert.equal((await s.response('/api/projects')).status, 404)
})

test('invalid input, broken cables, and out-of-range settings cannot corrupt a saved project', async (t) => {
  const s = await site()
  t.after(s.close)
  const doc = await s.create()
  for (const alter of [
    (p) => (p.modules[2].tracks[0].source = 'missing'),
    (p) => (p.modules[2].tracks[3].source = p.modules[3].id),
    (p) => p.modules[2].tracks.push(p.modules[2].tracks[0]),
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
})
