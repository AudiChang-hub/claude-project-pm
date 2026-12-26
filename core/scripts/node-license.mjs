// Writes Node.js's own LICENSE for the release (T-131): the programs contain Node.js, and its license is to go with it.
// `node scripts/node-license.mjs <folder>`, run by release.yml on linux-x64 with the Node that becomes the program,
// writes <folder>/node-v<version>-LICENSE.txt for the version in core/.node-version. It is taken from the official
// archive of that version, whose SHA-256 must be the one nodejs.org gives, and that archive's Node must be the one
// running this, byte for byte: so the license is that of the Node in the program. Anything else ends it with an error.
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'

/** How long one download may take: the archive is about 60 MB. */
const DOWNLOAD_MS = 5 * 60_000

/** The bytes at `url`. */
async function download(url) {
  const got = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_MS) })
  if (!got.ok) throw new Error(`${url}: HTTP ${got.status}`)

  return Buffer.from(await got.arrayBuffer())
}

/** The content of the file `name` in a tar archive: each entry is a 512-byte header, then its content in blocks of 512. */
function fileIn(tar, name) {
  const text = (from, length) => tar.toString('latin1', from, from + length).replace(/\0.*$/s, '')
  for (let at = 0; at + 512 <= tar.length && tar[at]; ) {
    const size = parseInt(text(at + 124, 12), 8)
    if (text(at, 100) === name) return tar.subarray(at + 512, at + 512 + size)
    at += 512 + Math.ceil(size / 512) * 512
  }
  throw new Error(`the archive has no ${name}`)
}

/** Node.js's LICENSE for `version`, checked as said above: `node` holds the bytes of the Node that becomes the program. */
export async function nodeLicense({ version, node, get = download }) {
  const from = `https://nodejs.org/dist/v${version}`
  const folder = `node-v${version}-linux-x64`
  const archive = `${folder}.tar.gz`
  const line = (await get(`${from}/SHASUMS256.txt`)).toString('utf8').split('\n').find(one => one.endsWith(`  ${archive}`))
  if (!line) throw new Error(`nodejs.org gives no SHA-256 for ${archive}`)
  const bytes = await get(`${from}/${archive}`)
  const sum = createHash('sha256').update(bytes).digest('hex')
  if (line !== `${sum}  ${archive}`) throw new Error(`${archive} has the SHA-256 ${sum}; nodejs.org gives ${line}`)
  const tar = gunzipSync(bytes)
  if (!fileIn(tar, `${folder}/bin/node`).equals(node)) throw new Error(`the Node that becomes the program is not the one in ${archive}`)
  const license = fileIn(tar, `${folder}/LICENSE`)
  if (!license.length) throw new Error(`the LICENSE in ${archive} is empty`)

  return license
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const folder = process.argv[2]
  if (!folder) throw new Error('say which folder to write the LICENSE to')
  const version = readFileSync(new URL('../.node-version', import.meta.url), 'utf8').trim()
  const license = await nodeLicense({ version, node: readFileSync(process.execPath) })
  mkdirSync(folder, { recursive: true })
  const file = join(folder, `node-v${version}-LICENSE.txt`)
  writeFileSync(file, license)
  console.log(`${file}: ${license.length} bytes, from node-v${version}-linux-x64.tar.gz (its SHA-256 and its Node checked)`)
}
