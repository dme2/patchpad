import { allAudio, mapTracks, projectSchema, type Project } from '../shared/model.ts'
import { createProject, type Session } from './session'
import { download } from './audio/codec'

// A length-prefixed JSON manifest followed by canonical PCM WAVs in the order
// returned by allAudio(). No database keys or server credentials are needed.
const signature = 'PATCHPAD/1\n'
const headerSize = signature.length + 4
const maxJson = 4 * 1024 * 1024
const maxWave = 36 * 1024 * 1024
const invalid = () => new Error('This file is incomplete or is not a Patchpad project.')

export function pack(project: Project, audio: Blob[]) {
  const manifest = new TextEncoder().encode(
    JSON.stringify({ project, sizes: audio.map((blob) => blob.size) }),
  )
  if (manifest.byteLength > maxJson) throw new Error('This project is too large to export.')
  const header = new Uint8Array(headerSize)
  header.set(new TextEncoder().encode(signature))
  new DataView(header.buffer).setUint32(signature.length, manifest.byteLength, true)
  return new Blob([header, manifest, ...audio], { type: 'application/octet-stream' })
}

export async function unpack(file: Blob) {
  const header = await file.slice(0, headerSize).arrayBuffer()
  if (
    header.byteLength < headerSize ||
    new TextDecoder().decode(header.slice(0, signature.length)) !== signature
  )
    throw invalid()
  const length = new DataView(header).getUint32(signature.length, true)
  let offset = headerSize + length
  if (length > maxJson || offset > file.size) throw invalid()
  let meta
  try {
    meta = JSON.parse(await file.slice(headerSize, offset).text())
  } catch {
    throw invalid()
  }
  const valid = projectSchema.safeParse(meta?.project)
  if (!valid.success || !Array.isArray(meta?.sizes)) throw invalid()
  const project = valid.data
  const ids = [...allAudio(project)]
  if (meta.sizes.length !== ids.length) throw invalid()
  const audio = new Map<string, Blob>()
  for (const [i, id] of ids.entries()) {
    const n = meta.sizes[i]
    if (!Number.isSafeInteger(n) || n < 46 || n > maxWave || offset + n > file.size) throw invalid()
    const blob = file.slice(offset, offset + n, 'audio/wav')
    const view = new DataView(await blob.slice(0, 44).arrayBuffer())
    if (
      view.getUint32(0) !== 0x52494646 ||
      view.getUint32(8) !== 0x57415645 ||
      view.getUint32(40, true) !== n - 44
    )
      throw invalid()
    audio.set(id, blob)
    offset += n
  }
  if (offset !== file.size) throw invalid()
  return { project, audio }
}

export async function exportBoard(session: Session) {
  const project = session.project
  const files: Blob[] = []
  for (const id of allAudio(project)) {
    const response = await fetch(session.api + '/audio/' + id)
    if (!response.ok) throw new Error('One of the recordings could not be downloaded. Please retry.')
    files.push(await response.blob())
  }
  download(project.title + '.patchpad', pack(project, files), 'application/octet-stream')
}

export async function importBoard(file: File) {
  const { project, audio } = await unpack(file)
  if (!audio.size) return (await createProject(false, undefined, project)).id
  const dest = await createProject(true)
  const url = 'api/projects/' + dest.id
  const assets = new Map<string, string>()
  for (const [id, wav] of audio) {
    const response = await fetch(url + '/audio', {
      method: 'POST',
      headers: { 'Content-Type': 'audio/wav' },
      body: wav,
    })
    if (!response.ok) throw new Error('A recording could not be restored. Check your file and connection.')
    assets.set(id, (await response.json()).asset)
  }
  const restored = mapTracks(project, (t) =>
    t.clip?.kind !== 'audio' ? t : { ...t, clip: { ...t.clip, asset: assets.get(t.clip.asset)! } },
  )
  const result = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ revision: dest.revision, project: restored }),
  })
  if (!result.ok) throw new Error('Could not save the imported project.')
  return dest.id
}
