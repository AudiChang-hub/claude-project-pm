// Builds the Antigravity plugin (T-199): dist/antigravity/project-pm/, the finished folder, and
// dist/antigravity/project-pm-antigravity.zip with that folder's content at its root. files.json in it lists every
// other file with its SHA-256: the installer and the plugin's own update (src/antigravity/update.ts) go by it.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { crc32, deflateRawSync } from 'node:zlib'

import { build } from 'esbuild'

const core = fileURLToPath(new URL('..', import.meta.url))
const dist = join(core, 'dist', 'antigravity')
const folder = join(dist, 'project-pm')
const { version } = JSON.parse(readFileSync(join(core, 'package.json'), 'utf8'))
execFileSync(process.execPath, ['scripts/web-assets.mjs'], { cwd: core, stdio: 'inherit' })
rmSync(dist, { recursive: true, force: true })
mkdirSync(folder, { recursive: true })

const result = await build({
  entryPoints: [join(core, 'src/antigravity/main.ts')],
  outfile: join(folder, 'server.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  legalComments: 'none',
  charset: 'utf8',
  metafile: true,
  logLevel: 'warning',
})
const packages = Object.keys(result.metafile.inputs).filter(file => file.includes('node_modules'))
if (packages.length) throw new Error(`the plugin pulls in npm packages: ${packages.join(', ')}`)

/** Text with the same line ends whatever system it was checked out on, so the same version has the same files. */
const text = file => readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
const source = join(core, 'antigravity')
const under = dir => readdirSync(dir, { withFileTypes: true }).flatMap(one => (one.isDirectory() ? under(join(dir, one.name)).map(name => `${one.name}/${name}`) : [one.name]))
for (const name of under(source)) {
  const to = join(folder, name)
  mkdirSync(dirname(to), { recursive: true })
  writeFileSync(to, name === 'plugin.json' ? text(join(source, name)).replace('"version": "0.0.0"', `"version": "${version}"`) : text(join(source, name)))
}
writeFileSync(join(folder, 'LICENSE'), text(join(core, 'LICENSE')))
if (JSON.parse(readFileSync(join(folder, 'plugin.json'), 'utf8')).version !== version) throw new Error('plugin.json did not take the version')

const names = under(folder).sort()
// The update takes only such names (src/antigravity/zip.ts), so none other may ship.
const odd = names.filter(name => !/^[\w-][\w.-]*(\/[\w-][\w.-]*)*$/.test(name))
if (odd.length) throw new Error(`names the update would refuse: ${odd.join(', ')}`)
const files = Object.fromEntries(names.map(name => [name, createHash('sha256').update(readFileSync(join(folder, name))).digest('hex')]))
writeFileSync(join(folder, 'files.json'), `${JSON.stringify({ version, files }, null, 2)}\n`)

/** A plain zip (deflate, no dates: the same files make the same zip). */
function zip(entries) {
  const parts = []
  const directory = []
  let at = 0
  for (const { name, bytes } of entries) {
    const packed = deflateRawSync(bytes, { level: 9 })
    const label = Buffer.from(name, 'utf8')
    const common = Buffer.alloc(26)
    common.writeUInt16LE(20, 0)
    common.writeUInt16LE(0x0800, 2)
    common.writeUInt16LE(8, 4)
    common.writeUInt16LE(0x21, 8)
    common.writeUInt32LE(crc32(bytes), 10)
    common.writeUInt32LE(packed.length, 14)
    common.writeUInt32LE(bytes.length, 18)
    common.writeUInt16LE(label.length, 22)
    const local = Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), common, label, packed])
    const tail = Buffer.alloc(14)
    tail.writeUInt32LE(at, 10)
    directory.push(Buffer.concat([Buffer.from('PK\x01\x02\x14\x00', 'latin1'), common, tail, label]))
    parts.push(local)
    at += local.length
  }
  const listed = Buffer.concat(directory)
  const end = Buffer.alloc(22)
  end.write('PK\x05\x06', 0, 'latin1')
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(listed.length, 12)
  end.writeUInt32LE(at, 16)

  return Buffer.concat([...parts, listed, end])
}
const all = [...names, 'files.json']
const packed = zip(all.map(name => ({ name, bytes: readFileSync(join(folder, name)) })))
writeFileSync(join(dist, 'project-pm-antigravity.zip'), packed)
console.log(`dist/antigravity/project-pm: ${version}, ${all.length} files; project-pm-antigravity.zip: ${Math.round(packed.length / 1024)} KiB`)
