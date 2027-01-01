/**
 * The plugin's own update (T-199): one tool does all of it, so the person sees at most one permission window. It asks
 * first; only once the person has said "update automatically from now on" does a check install what it finds, and never
 * a new major version. It changes the plugin's folder and its own small file in the core's home, nothing else.
 *
 * The new version is checked against the release's SHA256SUMS and its own files.json before anything is touched, laid
 * out beside the folder, and takes the old one's place file by file (swap.ts); whatever goes wrong, the old one is put
 * back, and a kill is put right at the next start. Files in the folder that no version shipped stay; one of ours that
 * somebody changed stops the update. The program that runs this lives in that folder: it is in memory whole.
 */
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { isOlderVersion } from '../../../hooks/coreversion'
import type { Ctx, ToolResult } from '../context'
import { ct } from '../messages'
import { paths, readJsonFile, renameOver, withLock, writeAtomic } from '../store'
import type { Hashes, Hooks, Plan, Unsettled } from './swap'
import { LIST, WORK_PREFIX, apply, clear, listOf, own, recoverUpdate, release, restore, sha } from './swap'
import { readZip } from './zip'

const REPO = 'AudiChang-hub/claude-project-pm'
export const ASSET = 'project-pm-antigravity.zip'
const MAX_DOWNLOAD = 20 * 1024 * 1024
const VERSION = /^\d+\.\d+\.\d+$/
/** How long taking the PM role may wait to learn of a new version (T-203). */
const CLAIM_LOOK = 3_000

/** The person's choice, in the core's home. */
type Choice = { autoUpdate?: boolean; skipVersion?: string; checkedOn?: string }
export type Fetch = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<Response>
/** `root`: the plugin's folder; `rename`: the system's, but for a test that has it fail. */
export type Updater = { root: string; fetch?: Fetch; rename?: typeof renameOver }

/** Said to the person as it is: the update stopped, and nothing was changed. */
class Stop extends Error {}

const major = (version: string) => version.split('.')[0]

/** What the person can do about `root`: the installer is for Windows only. */
const fix = (root: string) => (process.platform === 'win32' ? ct('antigravity.byInstaller') : ct('antigravity.byHand', { url: `https://github.com/${REPO}/releases/latest`, path: root }))

const unsettled = (root: string, left: Unsettled) => ('stuck' in left ? ct('antigravity.updateStuck', { old: left.stuck, fix: fix(root) }) : ct('held' in left ? 'antigravity.updateHeld' : 'antigravity.updateBroken', { fix: fix(root) }))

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

/** Puts `files` in the place of what the folder holds; returns where copies of the old were left, when they hold more. */
export async function replaceFolder(root: string, files: Map<string, Buffer>, rename: typeof renameOver = renameOver, moment?: Hooks['moment']): Promise<string | null> {
  if ((await lstat(root)).isSymbolicLink()) throw new Stop(ct('antigravity.updateLink', { path: root }))
  const before = await scan(root)
  const ours = listOf(await readFile(join(root, LIST), 'utf8').catch(() => ''))
  if (!ours) throw new Stop(ct('antigravity.updateUnknown', { path: root, fix: fix(root) }))
  const shipped = new Map(Object.entries(ours.files))
  const changed = [...before].filter(([name, hash]) => shipped.has(name) && shipped.get(name) !== hash).map(([name]) => name)
  // Not in the list, but just what the new version has there: an update that was ended left it, or it is the same anyway.
  const isSame = (name: string) => files.has(name) && sha(files.get(name)!) === before.get(name)
  const extra = [...before.keys()].filter(name => !shipped.has(name) && name !== LIST && !isSame(name))
  const lower = [...files.keys()].map(name => name.toLowerCase())
  // Where one of theirs is a file and one of the new version's a folder of that name, or the other way round, too.
  const clash = extra.filter(name => lower.some(mine => mine === name.toLowerCase() || mine.startsWith(`${name.toLowerCase()}/`) || name.toLowerCase().startsWith(`${mine}/`)))
  if (changed.length || clash.length) throw new Stop(ct('antigravity.updateChanged', { files: [...changed, ...clash].join(', '), path: root }))
  const from: Hashes = Object.fromEntries([...before].filter(([name]) => !extra.includes(name)))
  const plan: Plan = { from, to: Object.fromEntries([...files].map(([name, bytes]) => [name, sha(bytes)])) }

  // Beside the folder, so a file changes places by a rename; one level down, so Antigravity does not take it for a plugin.
  const work = await mkdtemp(join(dirname(root), WORK_PREFIX))
  const [next, old] = [join(work, 'new'), join(work, 'old')]
  let isKept = false
  try {
    await moment?.()
    await own(work)
    await moment?.()
    for (const [name, bytes] of files) {
      await mkdir(dirname(join(next, name)), { recursive: true })
      await writeFile(join(next, name), bytes, { flag: 'wx' })
      await moment?.()
    }
    const laid = await scan(next)
    if (laid.size !== files.size || !Object.entries(plan.to).every(([name, hash]) => laid.get(name) === hash)) throw new Error('the new version was not written whole')
    for (const name of Object.keys(from)) {
      await mkdir(dirname(join(old, name)), { recursive: true })
      await copyFile(join(root, name), join(old, name))
      await moment?.()
    }
    await writeAtomic(join(work, 'plan.json'), JSON.stringify(plan))
    await moment?.()
    try {
      await apply(root, work, plan, { rename, moment })
    } catch (err) {
      // The plan stays: what is not back now, the next start puts right.
      if (!(await restore(root, work, plan, { rename, moment }))) {
        isKept = true
        await unlink(join(work, 'owner.json')).catch(() => {})
        throw new Stop(unsettled(root, { stuck: old }), { cause: err })
      }
      throw err
    }
    // Written to between being read and being replaced: the copy is the only one, and not ours to delete.
    const copies = await scan(old)
    if (!Object.entries(from).every(([name, hash]) => copies.get(name) === hash)) {
      isKept = true
      await release(work)
    }

    return isKept ? old : null
  } finally {
    if (!isKept) await clear(work, { moment }).catch(() => {})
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
  const alone = <T>(env: NodeJS.ProcessEnv | undefined, act: () => Promise<T>) => withLock(join(paths(env).home, 'antigravity-plugin.json.install'), act)
  const say = (text: string, isError = false): ToolResult => ({ text, structured: {}, isError })

  const install = async (ctx: Ctx, version: string): Promise<ToolResult> => {
    const from = await versionInPlace()
    if (!from) throw new Stop(ct('antigravity.updateUnknown', { path: root, fix: fix(root) }))
    const files = await fetchFiles(get, version)

    // One at a time: of two windows, the second finds it done.
    return alone(ctx.env, async () => {
      const found = await recoverUpdate(root)
      if (found === 'busy') throw new Stop(ct('antigravity.updateBusy'))
      // Half of each version: what is in the folder now was not changed by the person.
      if (found) throw new Stop(unsettled(root, found))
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
      // A folder that is not one whole version is said every time, before anything about a new one.
      const half = await unfinished(ctx.env).catch(() => '')
      if (half) return half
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
        // "From now on": a look noted earlier today does not stand in the way of installing.
        await choose(ctx, action === 'auto_on' ? { autoUpdate: true, checkedOn: undefined } : { autoUpdate: false })

        return say(ct(action === 'auto_on' ? 'antigravity.autoOn' : 'antigravity.autoOff'))
      }
      if (action !== 'check' && !VERSION.test(version)) return say(ct('antigravity.updateNeedsVersion'), true)
      if (action === 'later') {
        await choose(ctx, { skipVersion: version })

        return say(ct('antigravity.updateLater', { version }))
      }
      if (action !== 'check' && action !== 'install') return say(ct('antigravity.updateNeedsVersion'), true)
      const half = await unfinished(ctx.env).catch(() => '')
      if (half) return say(half, true)
      const choice = await readChoice(ctx)
      const today = new Date(ctx.now()).toISOString().slice(0, 10)
      const isAsked = input.asked === true
      if (action === 'check' && !isAsked && choice.checkedOn === today) return say(ct('antigravity.updateNothing'))
      // With automatic updates, a new version that is not installed yet leaves nothing noted: it is looked up again.
      const forget = async () => {
        // The failure being told is not to be hidden by one of this.
        if (choice.autoUpdate === true) await choose(ctx, { checkedOn: undefined }).catch(() => {})
      }
      let latest: string
      try {
        latest = await latestVersion(get)
      } catch {
        if (action === 'install') await forget()

        return say(ct('antigravity.updateOffline'), action === 'install')
      }
      const now = await versionInPlace()
      const isAuto = choice.autoUpdate === true && !!now && isOlderVersion(now, latest) && major(now) === major(latest)
      const note = () => choose(ctx, { checkedOn: today })
      if (action === 'check' && !isAuto) await note()
      const installNow = async () => {
        try {
          const done = await install(ctx, latest)
          // It is installed: that the note cannot be written is no failed update.
          if (action === 'check') await note().catch(() => {})

          return done
        } catch (err) {
          if (now && major(now) === major(latest)) await forget()
          throw err
        }
      }
      if (!now) throw new Stop(ct('antigravity.updateUnknown', { path: root, fix: fix(root) }))
      if (!isOlderVersion(now, latest)) return say(ct('antigravity.updateCurrent', { version: now }))
      const isMajor = major(now) !== major(latest)
      const notes = `https://github.com/${REPO}/releases/tag/v${latest}`
      if (action === 'install') {
        // What the person said yes to, and nothing newer that came out since.
        if (version !== latest) {
          if (!isMajor) await forget()

          return say(ct('antigravity.updateOther', { version, latest, notes }), true)
        }

        return await installNow()
      }
      if (isAuto) return await installNow()
      if (!isAsked && choice.skipVersion === latest) return say(ct('antigravity.updateNothing'))

      return say(ct(isMajor ? 'antigravity.updateAskMajor' : 'antigravity.updateAsk', { from: now, to: latest, notes }))
    } catch (err) {
      return say(err instanceof Stop ? err.message : ct('antigravity.updateFailed', { reason: err instanceof Error ? err.message : String(err), fix: fix(root) }), true)
    }
  }

  /** Puts right what an update that was killed left half done, and says what could not be, or '' (T-202). */
  const unfinished = async (env: NodeJS.ProcessEnv | undefined) => {
    if (!(await readdir(dirname(root))).some(name => name.startsWith(WORK_PREFIX))) return ''
    const found = await alone(env, () => recoverUpdate(root))

    return found && found !== 'busy' ? unsettled(root, found) : ''
  }

  /** At the program's start. */
  const recover = async (env: NodeJS.ProcessEnv = process.env) => {
    const half = await unfinished(env)
    // Standard output is the protocol's.
    if (half) process.stderr.write(`${half}\n`)
  }

  return Object.assign(run, { news, recover })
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
