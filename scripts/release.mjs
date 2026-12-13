import { build } from 'esbuild'
import { zipSync, strToU8 } from 'fflate'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const out = join(root, 'release')
await mkdir(out, { recursive: true })
const runtime = await build({
  entryPoints: [join(root, 'server.js')],
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external: ['vite'],
  minify: false,
  legalComments: 'inline',
})

const packages = [
  'react',
  'react-dom',
  'scheduler',
  'lucide-react',
  'zod',
  '@fontsource-variable/inter',
  '@fontsource/kalam',
  '@fontsource/ibm-plex-mono',
]
const notices = await Promise.all(
  packages.map(async (name) => {
    const license = await readFile(join(root, 'node_modules', name, 'LICENSE'), 'utf8')
    return name + '\n' + '-'.repeat(name.length) + '\n' + license
  }),
)
async function include(entries, dir, prefix = '') {
  for (const item of await readdir(join(root, dir), { withFileTypes: true })) {
    if (item.name.startsWith('.')) continue
    const name = dir + '/' + item.name
    if (item.isDirectory()) await include(entries, name, prefix)
    else if (item.isFile()) entries[prefix + name] = await readFile(join(root, name))
  }
}
const release = {
  'Patchpad/server.mjs': runtime.outputFiles[0].contents,
  'Patchpad/scripts/mac-midi.m': await readFile(join(root, 'scripts', 'mac-midi.m')),
  'Patchpad/backup.mjs': await readFile(join(root, 'backup.mjs')),
  'Patchpad/README.md': await readFile(join(root, 'HOSTING.md')),
  'Patchpad/DEPLOYMENT.md': await readFile(join(root, 'DEPLOYMENT.md')),
  'Patchpad/NOTICES.txt': strToU8(notices.join('\n\n')),
}
await include(release, 'dist', 'Patchpad/')
const source = {}
for (const dir of ['src', 'public', 'shared', 'test', 'e2e', 'scripts'])
  await include(source, dir, 'patchpad/')
for (const file of [
  'README.md',
  'HOSTING.md',
  'DEPLOYMENT.md',
  'index.html',
  'package.json',
  'package-lock.json',
  'server.js',
  'backup.mjs',
  'tsconfig.json',
  'vite.config.ts',
  'playwright.config.ts',
  'playwright.webkit.config.ts',
  '.gitignore',
  '.prettierrc.json',
  '.prettierignore',
]) {
  source['patchpad/' + file] = await readFile(join(root, file))
}
for (const [name, contents] of [
  ['Patchpad', release],
  ['Patchpad-source', source],
]) {
  const destination = join(out, name + '.zip')
  await writeFile(destination, zipSync(contents, { level: 8 }))
  console.log('Built ' + destination)
}
