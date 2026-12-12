import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { snapshot } from '../backup.mjs'
test('a live SQLite backup captures committed WAL entries without overwriting prior snapshots', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'patchpad-backup-'))
  const src = join(dir, 'live.sqlite'),
    dest = join(dir, 'backup.sqlite')
  t.after(() => rm(dir, { recursive: true, force: true }))
  const db = new DatabaseSync(src)
  t.after(() => db.close())
  db.exec("PRAGMA journal_mode=WAL; CREATE TABLE demo (value TEXT); INSERT INTO demo VALUES ('first')")
  await snapshot(src, dest)
  db.exec("UPDATE demo SET value='second'")
  await assert.rejects(snapshot(src, dest), /exists/)
  const restored = new DatabaseSync(dest, { readOnly: true })
  t.after(() => restored.close())
  assert.equal(restored.prepare('SELECT value FROM demo').get().value, 'first')
  assert.equal(db.prepare('SELECT value FROM demo').get().value, 'second')
})
