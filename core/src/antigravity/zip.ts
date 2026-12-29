/**
 * Reads the plugin's zip (T-199), written by scripts/antigravity.mjs: plain files only, by names that stay in the folder
 * they are unpacked into on every system. Anything else in it, and the whole zip is refused; nothing is written here.
 */
import { inflateRawSync } from 'node:zlib'

/** Letters, digits, dot, dash and underscore between single slashes: no drive, no .., no hidden name, no device path. */
const NAME = /^[\w-][\w.-]*(\/[\w-][\w.-]*)*$/
const DEVICE = /^(?:con|prn|aux|nul|com\d|lpt\d)$/i
/** The plugin is far below both. */
const MAX_FILES = 200
const MAX_BYTES = 40 * 1024 * 1024

export const isPlainName = (name: string) => NAME.test(name) && name.split('/').every(part => !part.endsWith('.') && !DEVICE.test(part.split('.')[0]!))

export function readZip(zip: Buffer): Map<string, Buffer> {
  const refuse = (why: string): never => {
    throw new Error(`zip: ${why}`)
  }
  const end = zip.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'))
  if (end < 0 || end + 22 > zip.length) refuse('no end record')
  const count = zip.readUInt16LE(end + 10)
  if (!count || count > MAX_FILES) refuse(`${count} files`)
  const files = new Map<string, Buffer>()
  const seen = new Set<string>()
  let at = zip.readUInt32LE(end + 16)
  let total = 0
  for (let i = 0; i < count; i++) {
    if (at + 46 > zip.length || zip.readUInt32LE(at) !== 0x02014b50) refuse('a broken list')
    const flags = zip.readUInt16LE(at + 8)
    const method = zip.readUInt16LE(at + 10)
    const packed = zip.readUInt32LE(at + 20)
    const size = zip.readUInt32LE(at + 24)
    const nameLength = zip.readUInt16LE(at + 28)
    // The upper half holds the Unix mode: a link (or anything but a plain file) says so there.
    const kind = (zip.readUInt32LE(at + 38) >>> 16) & 0o170000
    const local = zip.readUInt32LE(at + 42)
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength)
    if (!isPlainName(name)) refuse(`the name ${JSON.stringify(name)}`)
    if (seen.has(name.toLowerCase())) refuse(`${name} twice`)
    if (kind !== 0 && kind !== 0o100000) refuse(`${name} is not a plain file`)
    if (flags & 1 || (method !== 0 && method !== 8)) refuse(`${name} cannot be read`)
    if ((total += size) > MAX_BYTES) refuse('too large')
    if (local + 30 > zip.length || zip.readUInt32LE(local) !== 0x04034b50) refuse(`${name} is not there`)
    const from = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28)
    if (zip.toString('utf8', local + 30, local + 30 + zip.readUInt16LE(local + 26)) !== name) refuse(`${name} goes by two names`)
    const raw = zip.subarray(from, from + packed)
    const bytes = method === 8 ? inflateRawSync(raw, { maxOutputLength: size + 1 }) : Buffer.from(raw)
    if (bytes.length !== size) refuse(`${name} is damaged`)
    seen.add(name.toLowerCase())
    files.set(name, bytes)
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32)
  }

  return files
}
