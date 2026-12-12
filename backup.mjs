import { backup, DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync, mkdtempSync, linkSync, rmSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = dirname(fileURLToPath(import.meta.url))

export async function snapshot(source, destination) {
  if (existsSync(destination))
    throw new Error('Choose a new filename. The backup destination already exists.')
  if (!existsSync(source)) throw new Error('The project database could not be found.')
  const db = new DatabaseSync(source, { readOnly: true })
  mkdirSync(dirname(destination), { recursive: true, mode: 0o700 })
  const tmp = mkdtempSync(join(dirname(destination), '.patchpad-'))
  try {
    const scratch = join(tmp, 'backup.sqlite')
    await backup(db, scratch)
    // Linking in the same directory publishes the completed snapshot without
    // replacing an existing file if another backup finishes concurrently.
    linkSync(scratch, destination)
  } finally {
    db.close()
    rmSync(tmp, { recursive: true, force: true })
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const input = process.env.PATCHPAD_DB || join(root, 'data', 'patchpad.sqlite')
  const output = resolve(process.argv[2] || join(root, 'backups', 'patchpad-' + stamp + '.sqlite'))
  await snapshot(input, output)
  console.log('Saved ' + output)
}
