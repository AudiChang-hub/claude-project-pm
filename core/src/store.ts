/**
 * The core's files (docs/design/v1-core.md 1.3, 2.2, 2.4). Every write locks the file, reads it again, changes it,
 * writes a temporary file and renames it over the old one, so the many core processes of one machine (one per AI
 * session) never lose each other's writes. While the desktop mod (v0.9) still reads and writes its own folder
 * (migration E1), a project is read from the core's folder first, the mod's folder second, and written to both.
 */
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { chmod, copyFile, link, mkdir, open, readFile, readdir, rename, stat, unlink } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

import { cosmosAfter } from '../../hooks/galaxy'
import { emptyProject } from '../../hooks/sessions'
import type { Track } from '../../types'
import { actorFile, dataHome, legacyHome } from './host'
import { plainLocalPath } from './localpath'
import { mergeLegacy } from './merge'
import { ct } from './messages'
import type { ProjectRef } from './project'
import { projectRefOf } from './project'
import type { Actor, CoreItem, CoreProject } from './types'

/** A lock older than this was left by a process that died: it may be taken. */
export const STALE_LOCK_MS = 10_000
/** How long a write waits for a lock before it gives up. */
const LOCK_WAIT_MS = 15_000

/** The data could not be read (not JSON) or written: the core itself failed, not the caller (isError). */
export class StoreError extends Error {}

/** A data file that was read but is not JSON, or not what it should hold: a crash while it was written leaves one so. */
class DamagedError extends StoreError {}

export function paths(env: NodeJS.ProcessEnv = process.env) {
  const home = dataHome(env)
  const legacy = legacyHome(env)

  return {
    home,
    legacy,
    project: (ref: ProjectRef) => join(home, 'projects', `${ref.file}.json`),
    legacyProject: (ref: ProjectRef) => join(legacy, 'projects', `${ref.file}.json`),
    actors: join(home, 'actors'),
    actor: (id: string) => join(home, 'actors', `${actorFile(id)}.json`),
    legacySession: (id: string) => join(legacy, 'sessions', `${id}.json`),
    report: (id: string, at: number) => join(home, 'reports', actorFile(id), `${new Date(at).toISOString().replace(/[:.]/g, '-')}.md`),
    server: join(home, 'server.json'),
    installLog: join(home, 'install-log.json'),
    bin: join(home, 'bin'),
  }
}

/**
 * Closes a data folder an earlier version left open to other accounts, and the folders in it (T-113). Windows has no
 * modes; a folder this account may not change stays as it is.
 */
export async function closeHome(env: NodeJS.ProcessEnv = process.env) {
  if (process.platform === 'win32') return
  const { home } = paths(env)
  try {
    if (!((await stat(home)).mode & 0o077)) return
    for (const entry of await readdir(home, { withFileTypes: true })) if (entry.isDirectory()) await chmod(join(home, entry.name), 0o700)
    await chmod(home, 0o700)
  } catch {
    // Not there yet, or not this account's.
  }
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/** Runs `fn` holding `<file>.lock`, made with the exclusive flag; a lock older than STALE_LOCK_MS is cleared. */
export async function withLock<T>(file: string, fn: () => Promise<T>): Promise<T> {
  const lock = `${file}.lock`
  const mine = `${process.pid} ${randomBytes(8).toString('hex')}\n`
  await mkdir(dirname(file), { recursive: true, mode: 0o700 })
  const started = Date.now()
  for (let attempt = 0; ; attempt++) {
    try {
      const handle = await open(lock, 'wx', 0o600)
      await handle.writeFile(mine)
      await handle.close()
      break
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      // Windows answers EPERM (or EACCES, EBUSY) while another process is deleting the lock: it is still held.
      const isHeld = code === 'EEXIST' || code === 'EPERM' || code === 'EACCES' || code === 'EBUSY'
      if (!isHeld || Date.now() - started > LOCK_WAIT_MS) throw new StoreError(ct('error.cannotWrite', { reason: (err as Error).message }))
      try {
        const age = Date.now() - (await stat(lock)).mtimeMs
        if (age > STALE_LOCK_MS) await clearStale(lock)
      } catch {
        // Gone between the open and the stat: try again at once.
      }
      if (Date.now() - started > LOCK_WAIT_MS) throw new StoreError(ct('error.cannotWrite', { reason: `${lock} is held` }))
      await sleep(5 + Math.floor(Math.random() * Math.min(40, 5 + attempt * 2)))
    }
  }
  try {
    return await fn()
  } finally {
    // Held longer than STALE_LOCK_MS, another may have taken it since: that one's is left (T-113).
    const held = await readFile(lock, 'utf8').catch((err: NodeJS.ErrnoException) => (err.code === 'ENOENT' ? null : mine))
    if (held === mine) await unlink(lock).catch(() => {})
  }
}

/**
 * Clears a lock found to be older than STALE_LOCK_MS (T-113). Another waiter may have cleared it and taken a new one
 * since it was looked at, so it is moved aside first, which only one waiter can do, and looked at again: a new one goes
 * back in its place.
 */
async function clearStale(lock: string) {
  const aside = `${lock}.${process.pid}.${randomBytes(4).toString('hex')}`
  await rename(lock, aside)
  const isOld = await stat(aside).then(found => Date.now() - found.mtimeMs > STALE_LOCK_MS, () => false)
  if (!isOld) await link(aside, lock).catch(() => {})
  await unlink(aside).catch(() => {})
}

/** Renames `from` over `to`. Windows refuses it while another process has either open for a moment: tried a few times. */
export async function renameOver(from: string, to: string) {
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(from, to)

      return
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if (attempt >= 20 || (code !== 'EPERM' && code !== 'EACCES' && code !== 'EBUSY')) throw err
      await sleep(10 + attempt * 5)
    }
  }
}

/** Has the system put a file's bytes on the disk; a file system that has no such call goes without, as before. */
export async function flush(handle: { sync: () => Promise<void> }) {
  await handle.sync().catch((err: NodeJS.ErrnoException) => {
    if (!['EINVAL', 'ENOSYS', 'ENOTSUP'].includes(err.code ?? '')) throw err
  })
}

/**
 * Writes `text` to a temporary file beside `file` and renames it over `file`: a reader sees the old file or the new
 * one. The bytes are on the disk before the rename, so a power cut just after it does not leave an empty file (T-113).
 * It and the folders made for it are closed to other accounts from the start (macOS, Linux), unless `isPrivate` is
 * false: a file of the project's or of Claude Code's takes the usual access.
 */
export async function writeAtomic(file: string, text: string | Uint8Array, { isPrivate = true }: { isPrivate?: boolean } = {}) {
  await mkdir(dirname(file), { recursive: true, mode: isPrivate ? 0o700 : 0o777 })
  const temp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  try {
    const handle = await open(temp, 'wx', isPrivate ? 0o600 : 0o666)
    try {
      await handle.writeFile(text, 'utf8')
      await flush(handle)
    } finally {
      await handle.close()
    }
    await renameOver(temp, file)
  } catch (err) {
    await unlink(temp).catch(() => {})
    throw new StoreError(ct('error.cannotWrite', { reason: (err as Error).message }))
  }
}

/** A JSON file, or null when there is none; a file that is not JSON is a StoreError (it is never overwritten). */
export async function readJsonFile<T>(file: string): Promise<T | null> {
  return ((await parsedFile(file)) as { value: T } | null)?.value ?? null
}

/** What a JSON file holds, or null when there is no such file. */
async function parsedFile(file: string): Promise<{ value: unknown } | null> {
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw new StoreError(ct('error.corrupt', { file, reason: (err as Error).message }), { cause: err })
  }
  try {
    return { value: JSON.parse(text.replace(/^﻿/, '')) as unknown }
  } catch (err) {
    throw new DamagedError(ct('error.corrupt', { file, reason: (err as Error).message }))
  }
}

async function mtimeOf(file: string): Promise<number> {
  try {
    return (await stat(file)).mtimeMs
  } catch {
    return 0
  }
}

/** A project file with every field it must have, whatever an old or partial file left out. */
function filled(ref: ProjectRef, file: Partial<CoreProject> | null): CoreProject {
  const base = emptyProject(ref.key, ref.name, ref.path) as CoreProject

  return file ? { ...base, ...file, ledger: Array.isArray(file.ledger) ? file.ledger : [] } : base
}

export { mergeLegacy }

/** One copy of a project, or null when there is none. Throws DamagedError when what it holds is not a project. */
async function readProjectFile(file: string): Promise<CoreProject | null> {
  const found = await parsedFile(file)
  if (!found) return null
  if (!found.value || typeof found.value !== 'object' || Array.isArray(found.value)) throw new DamagedError(ct('error.corrupt', { file, reason: 'not a JSON object' }))

  return found.value as CoreProject
}

/** The project's file: the core's own, merged with the mod's (E1); the mod's alone while the core has none, or its own is damaged. */
export async function loadProject(ref: ProjectRef, env: NodeJS.ProcessEnv = process.env): Promise<CoreProject> {
  return (await readProject(ref, env)).project
}

/** loadProject, and whether the core's copy is damaged and the mod's stood in for it (T-113). Nothing is written here. */
async function readProject(ref: ProjectRef, env: NodeJS.ProcessEnv): Promise<{ project: CoreProject; isDamaged: boolean }> {
  const p = paths(env)
  const coreFile = p.project(ref)
  const legacyFile = p.legacyProject(ref)
  let core: CoreProject | null = null
  let isDamaged = false
  try {
    core = await readProjectFile(coreFile)
  } catch (err) {
    // One that cannot be opened (another program has it for a moment) may be sound: never passed over for the mod's.
    if (!(err instanceof DamagedError)) throw new StoreError(ct('error.projectClosed', { project: ref.name, file: coreFile, reason: reasonOf(err) }))
    isDamaged = true
  }
  let legacy: CoreProject | null = null
  let isLegacyDamaged = false
  try {
    legacy = await readProjectFile(legacyFile)
  } catch {
    // Beside a sound copy of the core's it is passed over: it is the mod's to write.
    isLegacyDamaged = true
  }
  // Nothing to go on with: said, never taken for an empty project, which the next write would put in its place.
  if (!core && (isLegacyDamaged || (isDamaged && !Array.isArray(legacy?.ledger)))) {
    throw new StoreError(unreadableText(ref.name, [...(isDamaged ? [coreFile] : []), ...(isLegacyDamaged ? [legacyFile] : [])]))
  }
  if (!core) return { project: filled(ref, legacy), isDamaged }
  if (!legacy) return { project: filled(ref, core), isDamaged }

  return { project: mergeLegacy(filled(ref, core), filled(ref, legacy), (await mtimeOf(legacyFile)) > (await mtimeOf(coreFile))), isDamaged }
}

const reasonOf = (err: unknown) => (((err as StoreError).cause as Error | undefined) ?? (err as Error)).message

/** Why a project cannot be read, and what the person can do about it. */
const unreadableText = (name: string, files: string[]) => ct('error.projectUnreadable', { project: name, files: files.join(ct('error.projectUnreadableAnd')) })

/** What comes after a damaged file's name when it is kept, before the time it was put aside. */
const DAMAGED = '.damaged-'

/** How long the board says that a damaged file was put aside. */
const DAMAGED_SHOWN_MS = 7 * 24 * 60 * 60 * 1000

/** Keeps a damaged file under a name of its own, beside where it was: nothing writes over it or removes it after that. */
async function putAside(file: string) {
  try {
    await renameOver(file, `${file}${DAMAGED}${Date.now()}-${randomBytes(3).toString('hex')}`)
  } catch (err) {
    throw new StoreError(ct('error.cannotWrite', { reason: (err as Error).message }))
  }
}

/**
 * The damaged files of the core's copy of a project, for the board (T-113): one still in its place (`kept` null: the
 * next change puts it aside), and those put aside in the last week.
 */
export async function damagedFiles(ref: ProjectRef, env: NodeJS.ProcessEnv = process.env, now = Date.now()): Promise<{ file: string; used: string; kept: string | null }[]> {
  const p = paths(env)
  const file = p.project(ref)
  const used = p.legacyProject(ref)
  const start = `${basename(file)}${DAMAGED}`
  const names = (await readdir(dirname(file)).catch(() => [] as string[])).filter(name => name.startsWith(start) && now - (Number.parseInt(name.slice(start.length), 10) || 0) < DAMAGED_SHOWN_MS)
  const isInPlace = await readProjectFile(file).then(() => false, err => err instanceof DamagedError)

  return [...names.sort().map(name => ({ file, used, kept: join(dirname(file), name) })), ...(isInPlace ? [{ file, used, kept: null }] : [])]
}

/**
 * Every project the core keeps: the core's projects and the mod's (a desktop user's ledger may be in the mod's folder
 * alone, T-47), each read as the board reads it, both merged (loadProject). Read only: nothing is written here.
 */
export async function keptProjects(env: NodeJS.ProcessEnv = process.env): Promise<CoreProject[]> {
  return (await allProjects(env)).kept
}

/** A project whose data cannot be read: `file` as projectRefOf names it, its name as far as it is known, and why, in words. */
export type UnreadableProject = { file: string; name: string; message: string }

/** Every project the core keeps (keptProjects), and those whose data cannot be read (T-113), so that none is left out without a word. */
export async function allProjects(env: NodeJS.ProcessEnv = process.env): Promise<{ kept: CoreProject[]; unreadable: UnreadableProject[] }> {
  const p = paths(env)
  const found = new Map<string, string>()
  const damaged = new Map<string, string[]>()
  for (const dir of [join(p.home, 'projects'), join(p.legacy, 'projects')]) {
    const names = (await readdir(dir).catch(() => [] as string[])).filter(name => name.endsWith('.json'))
    for (const name of names) {
      const one = await readProjectFile(join(dir, name)).catch(() => {
        damaged.set(name, [...(damaged.get(name) ?? []), join(dir, name)])

        return null
      })
      // A folder on this computer's own disks only, as everywhere a path is taken in.
      const path = typeof one?.path === 'string' ? plainLocalPath(one.path, one.path) : null
      if (!path || typeof one?.key !== 'string') continue
      const ref = projectRefOf(path)
      if (!found.has(ref.key)) found.set(ref.key, path)
    }
  }
  const kept: CoreProject[] = []
  const unreadable: UnreadableProject[] = []
  for (const path of found.values()) {
    const ref = projectRefOf(path)
    damaged.delete(`${ref.file}.json`)
    try {
      kept.push(await loadProject(ref, env))
    } catch (err) {
      unreadable.push({ file: ref.file, name: ref.name, message: (err as Error).message })
    }
  }
  // No copy says where the project is: its name is in the file's (keyFile).
  for (const [name, files] of damaged) {
    const file = name.replace(/\.json$/, '')
    const project = file.replace(/-[0-9a-f]+$/, '')
    unreadable.push({ file, name: project, message: unreadableText(project, files) })
  }

  return { kept, unreadable }
}

/**
 * Changes the project under its lock: `change` gets it as it stands now (read again inside the lock) and returns it
 * changed, with what the caller wants back. A damaged file of the core's is put aside first, never written over (T-113).
 * The project is written to the core's folder with `revision` one higher,
 * and to the mod's folder too while the mod keeps one (E1). `change` returning null writes nothing. `isUpkeep` (T-76):
 * a change that is not one of the work, as fillClosedAt's: the revision and the galaxy's phase stay as they were.
 */
export async function changeProject<R>(
  ref: ProjectRef,
  change: (project: CoreProject) => { project: CoreProject; result: R } | null | Promise<{ project: CoreProject; result: R } | null>,
  env: NodeJS.ProcessEnv = process.env,
  { isUpkeep = false }: { isUpkeep?: boolean } = {},
): Promise<{ project: CoreProject; result: R } | null> {
  const p = paths(env)
  const coreFile = p.project(ref)

  return withLock(coreFile, async () => {
    const { project: current, isDamaged } = await readProject(ref, env)
    const changed = await change(current)
    if (!changed) return null
    if (isDamaged) await putAside(coreFile)
    // The galaxy's phase follows the ledger (T-73): the write that opens the first item or closes the last begins a new one.
    const next: CoreProject = isUpkeep
      ? { ...changed.project, schema: 2 }
      : { ...changed.project, schema: 2, revision: (current.revision ?? 0) + 1, cosmos: cosmosAfter(current.cosmos, current.ledger, changed.project.ledger, Date.now()) }
    await writeAtomic(coreFile, `${JSON.stringify(next, null, 2)}\n`)
    if (existsSync(p.legacy)) await writeAtomic(p.legacyProject(ref), JSON.stringify(next, null, 2), { isPrivate: false })

    return { project: next, result: changed.result }
  })
}

/** The work items an older core or mod closed without keeping when (T-59): done or dropped, and no closedAt. */
function lacksClosedAt(item: CoreItem): boolean {
  return item.status !== 'open' && item.closedAt === undefined
}

/** How many of this project's work items are closed without closedAt and not filled in yet (T-74); 0 once filled. */
export async function closedAtMissing(ref: ProjectRef, env: NodeJS.ProcessEnv = process.env): Promise<number> {
  const project = await loadProject(ref, env)

  return project.closedAtFilledAt === undefined ? project.ledger.filter(lacksClosedAt).length : 0
}

/**
 * Gives each of this project's items closed without closedAt (by a core before v1.2.3) its last update as the time it
 * closed (T-74), once: the project then records when it was done (closedAtFilledAt), and it is never done there again.
 * Only the project given (the one init runs in) is touched: another the core keeps is filled when init runs there.
 * Both copies of the project are copied into `<data>/backups/<now>/` first; nothing but closedAt changes on an item.
 * Returns how many items it filled.
 */
export async function fillClosedAt(ref: ProjectRef, env: NodeJS.ProcessEnv = process.env, now = Date.now()): Promise<number> {
  const p = paths(env)
  const backups = join(p.home, 'backups', String(now))
  const out = await changeProject(
    ref,
    async current => {
      if (current.closedAtFilledAt !== undefined || !current.ledger.some(lacksClosedAt)) return null
      for (const [file, folder] of [[p.project(ref), 'projects'], [p.legacyProject(ref), 'legacy-projects']] as const) {
        if (!existsSync(file)) continue
        await mkdir(join(backups, folder), { recursive: true, mode: 0o700 })
        await copyFile(file, join(backups, folder, `${ref.file}.json`))
      }

      return { project: { ...current, closedAtFilledAt: now, ledger: current.ledger.map(item => (lacksClosedAt(item) ? { ...item, closedAt: item.updatedAt } : item)) }, result: current.ledger.filter(lacksClosedAt).length }
    },
    env,
    // Not a change of the work (T-76): no new revision, and the galaxy's phase is not written for it.
    { isUpkeep: true },
  )

  return out?.result ?? 0
}

/** An actor's record, or null. */
export async function loadActor(id: string, env: NodeJS.ProcessEnv = process.env): Promise<Actor | null> {
  return readJsonFile<Actor>(paths(env).actor(id))
}

/** Changes an actor's record under its lock (a hook and the MCP server of one session may write at once). */
export async function changeActor(id: string, change: (actor: Actor | null) => Actor, env: NodeJS.ProcessEnv = process.env): Promise<Actor> {
  const file = paths(env).actor(id)

  return withLock(file, async () => {
    const next = change(await readJsonFile<Actor>(file).catch(() => null))
    await writeAtomic(file, `${JSON.stringify(next, null, 2)}\n`)

    return next
  })
}

/** Every actor record; one that cannot be read is skipped and named in `errors`. */
export async function loadActors(env: NodeJS.ProcessEnv = process.env): Promise<{ actors: Actor[]; errors: string[] }> {
  const dir = paths(env).actors
  let names: string[]
  try {
    names = (await readdir(dir)).filter(name => name.endsWith('.json'))
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { actors: [], errors: [] }

    return { actors: [], errors: [(err as Error).message] }
  }
  const actors: Actor[] = []
  const errors: string[] = []
  for (const name of names) {
    try {
      const one = await readJsonFile<Actor>(join(dir, name))
      if (one && typeof one.id === 'string') actors.push(one)
    } catch (err) {
      errors.push((err as Error).message)
    }
  }

  return { actors, errors }
}

/** A desktop session's track (the mod's sessions/<id>.json), read only: an owner the core's actors do not hold. */
export async function loadLegacyTrack(id: string, env: NodeJS.ProcessEnv = process.env): Promise<Track | null> {
  if (!/^local_[\w-]+$/.test(id)) return null
  try {
    return await readJsonFile<Track>(paths(env).legacySession(id))
  } catch {
    return null
  }
}
