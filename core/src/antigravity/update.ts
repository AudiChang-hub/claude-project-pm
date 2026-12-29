/**
 * The plugin's own update (T-199): one tool does all of it, so the person sees at most one permission window. It asks
 * first; only once the person has said "update automatically from now on" does a check install what it finds, and never
 * a new major version. It changes the plugin's folder and its own small file in the core's home, nothing else.
 *
 * The new version is checked against the release's SHA256SUMS and its own files.json before anything is touched, laid
 * out beside the folder, and changes places with it; whatever goes wrong, the old one is put back. Files in the folder
 * that no version shipped move along; one of ours that somebody changed stops the update. The program that runs this
 * lives in that folder: it is in memory whole, and works elsewhere (main.ts), so Windows lets the folder go.
 */
import { createHash } from 'node:crypto'
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rm, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { isOlderVersion } from '../../../hooks/coreversion'
import type { Ctx, ToolResult } from '../context'
import { ct } from '../messages'
import { paths, readJsonFile, renameOver, withLock, writeAtomic } from '../store'
import { isPlainName, readZip } from './zip'

const REPO = 'AudiChang-hub/claude-project-pm'
export const ASSET = 'project-pm-antigravity.zip'
const LIST = 'files.json'
const MAX_DOWNLOAD = 20 * 1024 * 1024
const VERSION = /^\d+\.\d+\.\d+$/
/** How long taking the PM role may wait to learn of a new version (T-203). */
const CLAIM_LOOK = 3_000

/** The person's choice, in the core's home. */
type Choice = { autoUpdate?: boolean; skipVersion?: string; checkedOn?: string }
type List = { version: string; files: Record<string, string> }
export type Fetch = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<Response>
/** `root`: the plugin's folder; `rename`: the system's, but for a test that has it fail. */
export type Updater = { root: string; fetch?: Fetch; rename?: typeof renameOver }

/** Said to the person as it is: the update stopped, and nothing was changed. */
class Stop extends Error {}
/** The old files could not all be put back: what is left of them must be kept. */
class Stuck extends Error {}

const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
const major = (version: string) => version.split('.')[0]

function listOf(text: string): List | null {
  try {
    const list = JSON.parse(text) as Partial<List> | null
    if (!list || typeof list.version !== 'string' || !VERSION.test(list.version) || !list.files || typeof list.files !== 'object') return null

    return Object.entries(list.files).every(([name, hash]) => isPlainName(name) && name !== LIST && /^[0-9a-f]{64}$/.test(String(hash))) ? (list as List) : null
  } catch {
    return null
  }
}

/** Every file under `dir` by its path with /, with its hash; a link in there, or anything but files and folders, stops the update. */
async function scan(dir: string, prefix = ''): Promise<Map<string, string>> {
  const found = new Map<string, string>()
  for (const one of await readdir(dir, { withFileTypes: true })) {
    const name = prefix + one.name
    if (one.isDirectory()) for (const [inner, hash] of await scan(join(dir, one.name), `${name}/`)) found.set(inner, hash)
    else if (one.isFile()) found.set(name, sha(await readFile(join(dir, one.name))))
    else throw new Stop(ct('antigravity.updateLink', { path: join(dir, one.name) }))
  }

  return found
}

const isSame = (a: Map<string, string>, b: Map<string, string>) => a.size === b.size && [...a].every(([name, hash]) => b.get(name) === hash)

async function download(get: Fetch, url: string, limit = 90_000): Promise<Buffer> {
  const res = await get(url, { headers: { 'User-Agent': 'project-pm' }, signal: AbortSignal.timeout(limit) })
  if (!res.ok || !res.body) throw new Error(`${url}: ${res.status}`)
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    if ((size += chunk.length) > MAX_DOWNLOAD) throw new Error(`${url}: too large`)
    chunks.push(chunk)
  }

  return Buffer.concat(chunks)
}

async function latestVersion(get: Fetch, limit?: number): Promise<string> {
  const release = JSON.parse((await download(get, `https://api.github.com/repos/${REPO}/releases/latest`, limit)).toString('utf8')) as { tag_name?: unknown }
  const version = String(release.tag_name ?? '').replace(/^v/, '')
  if (!VERSION.test(version)) throw new Error('no version')

  return version
}

/** The files of `version` as released: the zip as SHA256SUMS has it, holding just what its files.json lists. */
async function fetchFiles(get: Fetch, version: string): Promise<Map<string, Buffer>> {
  const base = `https://github.com/${REPO}/releases/download/v${version}`
  const sums = (await download(get, `${base}/SHA256SUMS`)).toString('utf8')
  const wanted = sums.split(/\r?\n/).flatMap(line => /^([0-9a-f]{64}) [ *](.+)$/.exec(line)?.slice(1, 3).join(' ') ?? []).filter(line => line.slice(65) === ASSET)
  if (wanted.length !== 1) throw new Stop(ct('antigravity.updateNoFile', { version }))
  const zip = await download(get, `${base}/${ASSET}`)
  if (sha(zip) !== wanted[0]!.slice(0, 64)) throw new Stop(ct('antigravity.updateBadFile', { version }))
  const files = readZip(zip)
  const list = listOf(files.get(LIST)?.toString('utf8') ?? '')
  const names = [...files.keys()].filter(name => name !== LIST)
  const isWhole = list?.version === version && names.length === Object.keys(list.files).length && names.every(name => list.files[name] === sha(files.get(name)!))
  const manifest = JSON.parse(files.get('plugin.json')?.toString('utf8') ?? '{}') as { name?: string }
  if (!isWhole || manifest.name !== 'project-pm' || !files.has('server.cjs')) throw new Stop(ct('antigravity.updateBadFile', { version }))

  return files
}

/** Puts `files` in the place of what the folder holds; returns where the old folder was left, when it could not all go. */
export async function replaceFolder(root: string, files: Map<string, Buffer>, rename: typeof renameOver = renameOver): Promise<string | null> {
  if ((await lstat(root)).isSymbolicLink()) throw new Stop(ct('antigravity.updateLink', { path: root }))
  const before = await scan(root)
  const ours = listOf(await readFile(join(root, LIST), 'utf8').catch(() => ''))
  if (!ours) throw new Stop(ct('antigravity.updateUnknown', { path: root }))
  const own = new Map(Object.entries(ours.files))
  const changed = [...before].filter(([name, hash]) => own.has(name) && own.get(name) !== hash).map(([name]) => name)
  const extra = [...before.keys()].filter(name => !own.has(name) && name !== LIST)
  const lower = [...files.keys()].map(name => name.toLowerCase())
  // Where one of theirs is a file and one of the new version's a folder of that name, or the other way round, too.
  const clash = extra.filter(name => lower.some(mine => mine === name.toLowerCase() || mine.startsWith(`${name.toLowerCase()}/`) || name.toLowerCase().startsWith(`${mine}/`)))
  if (changed.length || clash.length) throw new Stop(ct('antigravity.updateChanged', { files: [...changed, ...clash].join(', '), path: root }))

  // Beside the folder, so changing places is a rename; one level down, so Antigravity does not take it for a plugin.
  const work = await mkdtemp(join(dirname(root), '.project-pm-update-'))
  const [next, old] = [join(work, 'new'), join(work, 'old')]
  let isKept = false
  try {
    for (const [name, bytes] of files) {
      await mkdir(dirname(join(next, name)), { recursive: true })
      await writeFile(join(next, name), bytes, { flag: 'wx' })
    }
    for (const name of extra) {
      await mkdir(dirname(join(next, name)), { recursive: true })
      await copyFile(join(root, name), join(next, name))
    }
    const laid = await scan(next)
    if (laid.size !== files.size + extra.length || ![...files].every(([name, bytes]) => laid.get(name) === sha(bytes)) || !extra.every(name => laid.get(name) === before.get(name))) throw new Error('the new version was not written whole')
    try {
      await rename(root, old)
    } catch (err) {
      if (!['EPERM', 'EACCES', 'EBUSY'].includes((err as NodeJS.ErrnoException).code ?? '')) throw err
      // Windows: something watches a folder inside it. The folder stays then, and its files change one by one.
      await replaceFiles(root, next, old, files, before, own, rename)

      return null
    }
    try {
      await rename(next, root)
    } catch (err) {
      isKept = true
      await rename(old, root)
      isKept = false
      throw err
    }
    // Written to since it was read: that is not ours to delete.
    isKept = !(await scan(old).then(now => isSame(now, before), () => false))

    return isKept ? old : null
  } catch (err) {
    if (err instanceof Stuck) isKept = true
    if (isKept) throw new Stop(ct('antigravity.updateStuck', { old, path: root }), { cause: err })
    throw err
  } finally {
    if (!isKept) await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {})
  }
}

/** The new version's files over the old one's, files.json last; on any failure each old file goes back. */
async function replaceFiles(root: string, next: string, old: string, files: Map<string, Buffer>, before: Map<string, string>, own: Map<string, string>, rename: typeof renameOver) {
  const names = [...files.keys()].sort((a, b) => Number(a === LIST) - Number(b === LIST))
  const ours = [...before.keys()].filter(name => own.has(name) || name === LIST)
  for (const name of ours) {
    await mkdir(dirname(join(old, name)), { recursive: true })
    await copyFile(join(root, name), join(old, name))
  }
  const touched: string[] = []
  try {
    for (const name of names) {
      await mkdir(dirname(join(root, name)), { recursive: true })
      touched.push(name)
      await rename(join(next, name), join(root, name))
    }
    for (const name of ours.filter(name => !files.has(name))) {
      touched.push(name)
      await unlink(join(root, name))
    }
  } catch (err) {
    // Copied, not moved: until all of them are back, the copies stay whole.
    for (const name of touched) if (!before.has(name)) await unlink(join(root, name)).catch(() => {})
    for (const name of touched) if (before.has(name)) await copyFile(join(old, name), join(root, name)).catch(() => {})
    const now = await scan(root).catch(() => new Map<string, string>())
    if (![...before].every(([name, hash]) => now.get(name) === hash)) throw new Stuck(String(err))
    throw err
  }
}

export function updateTool({ root, fetch: get = (url, init) => fetch(url, init), rename }: Updater) {
  const choiceFile = (ctx: Ctx) => join(paths(ctx.env).home, 'antigravity-plugin.json')
  const choose = (ctx: Ctx, change: Choice) => withLock(choiceFile(ctx), async () => writeAtomic(choiceFile(ctx), `${JSON.stringify({ ...(await readChoice(ctx)), ...change }, null, 2)}\n`))
  const readChoice = async (ctx: Ctx): Promise<Choice> => {
    const kept = await readJsonFile<Choice>(choiceFile(ctx))

    return kept && typeof kept === 'object' ? kept : {}
  }
  const versionInPlace = async () => listOf(await readFile(join(root, LIST), 'utf8').catch(() => ''))?.version ?? null
  const say = (text: string, isError = false): ToolResult => ({ text, structured: {}, isError })

  const install = async (ctx: Ctx, version: string): Promise<ToolResult> => {
    const from = await versionInPlace()
    if (!from) throw new Stop(ct('antigravity.updateUnknown', { path: root }))
    const files = await fetchFiles(get, version)

    // One at a time: of two windows, the second finds it done.
    return withLock(`${choiceFile(ctx)}.install`, async () => {
      const now = await versionInPlace()
      if (now && !isOlderVersion(now, version)) return say(ct('antigravity.updateDone', { from, to: now }))
      const left = await replaceFolder(root, files, rename)

      return say(ct('antigravity.updateDone', { from, to: version }) + (left ? ` ${ct('antigravity.updateLeft', { old: left })}` : ''))
    })
  }

  /**
   * What taking the PM role says about a new version, or '' (T-203): a short look-up, at most once a day. It never
   * installs: that would hold the reply up, so with automatic updates on it asks for a check, which does.
   */
  const news = async (ctx: Ctx): Promise<string> => {
    try {
      const choice = await readChoice(ctx)
      const today = new Date(ctx.now()).toISOString().slice(0, 10)
      if (choice.checkedOn === today) return ''
      const latest = await latestVersion(get, CLAIM_LOOK)
      const now = await versionInPlace()
      if (!now) return ''
      const isNew = isOlderVersion(now, latest)
      const isMajor = major(now) !== major(latest)
      // Not noted as looked up: the check that installs it has to look again.
      if (isNew && choice.autoUpdate === true && !isMajor) return ct('antigravity.updateAuto', { from: now, to: latest })
      await choose(ctx, { checkedOn: today })
      if (!isNew || choice.skipVersion === latest) return ''

      return ct(isMajor ? 'antigravity.updateAskMajor' : 'antigravity.updateAsk', { from: now, to: latest, notes: `https://github.com/${REPO}/releases/tag/v${latest}` })
    } catch {
      return ''
    }
  }

  const run = async (ctx: Ctx, input: Record<string, unknown>): Promise<ToolResult> => {
    const action = String(input.action)
    const version = typeof input.version === 'string' ? input.version.replace(/^v/, '') : ''
    try {
      if (action === 'auto_on' || action === 'auto_off') {
        await choose(ctx, { autoUpdate: action === 'auto_on' })

        return say(ct(action === 'auto_on' ? 'antigravity.autoOn' : 'antigravity.autoOff'))
      }
      if (action !== 'check' && !VERSION.test(version)) return say(ct('antigravity.updateNeedsVersion'), true)
      if (action === 'later') {
        await choose(ctx, { skipVersion: version })

        return say(ct('antigravity.updateLater', { version }))
      }
      if (action !== 'check' && action !== 'install') return say(ct('antigravity.updateNeedsVersion'), true)
      const choice = await readChoice(ctx)
      const today = new Date(ctx.now()).toISOString().slice(0, 10)
      const isAsked = input.asked === true
      if (action === 'check' && !isAsked && choice.checkedOn === today) return say(ct('antigravity.updateNothing'))
      let latest: string
      try {
        latest = await latestVersion(get)
      } catch {
        return say(ct('antigravity.updateOffline'), action === 'install')
      }
      if (action === 'check') await choose(ctx, { checkedOn: today })
      const now = await versionInPlace()
      if (!now) throw new Stop(ct('antigravity.updateUnknown', { path: root }))
      if (!isOlderVersion(now, latest)) return say(ct('antigravity.updateCurrent', { version: now }))
      const isMajor = major(now) !== major(latest)
      const notes = `https://github.com/${REPO}/releases/tag/v${latest}`
      if (action === 'install') {
        // What the person said yes to, and nothing newer that came out since.
        if (version !== latest) return say(ct('antigravity.updateOther', { version, latest, notes }), true)

        return await install(ctx, latest)
      }
      if (choice.autoUpdate === true && !isMajor) return await install(ctx, latest)
      if (!isAsked && choice.skipVersion === latest) return say(ct('antigravity.updateNothing'))

      return say(ct(isMajor ? 'antigravity.updateAskMajor' : 'antigravity.updateAsk', { from: now, to: latest, notes }))
    } catch (err) {
      return say(err instanceof Stop ? err.message : ct('antigravity.updateFailed', { reason: err instanceof Error ? err.message : String(err) }), true)
    }
  }

  return Object.assign(run, { news })
}

export const updateDefinition = () => ({
  name: 'plugin_update',
  description: ct('antigravity.update'),
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['check', 'install', 'later', 'auto_on', 'auto_off'], description: ct('antigravity.updateAction') },
      version: { type: 'string', description: ct('antigravity.updateVersion') },
      asked: { type: 'boolean', description: ct('antigravity.updateAsked') },
    },
    required: ['action'],
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
})
