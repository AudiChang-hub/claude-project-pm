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
import { t } from '../../hooks/messages'
import { isSameId } from '../../hooks/qa'
import { LOOK_AGAIN_MS, allKeptNames, blockedBy, blockedText, damagedName, isTrack, keptNames, projectIn } from '../../hooks/projectfile'
import type { Copy } from '../../hooks/projectfile'
import { emptyProject } from '../../hooks/sessions'
import type { AgentRecord, DamagedFile, Track } from '../../types'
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
/**
 * How long it waits where the lock is refused and none is there to be seen: a folder that takes no new file (T-118). Or
 * one whose old lock may not be cleared: a folder that lets nothing in it be changed (T-122).
 */
const REFUSED_WAIT_MS = 2_000
/**
 * How long one process may take a lock again and again before it leaves it to those that wait, and how long it leaves it
 * then: longer than a waiter's pause between two tries, so that each of them tries meanwhile (T-130).
 */
const TURN_MS = 50

/** The data could not be read (not JSON) or written: the core itself failed, not the caller (isError). */
export class StoreError extends Error {}

/** git or Claude Code gave no answer that was needed (asked.ts, T-278): why, in words for the person. */
export class NoAnswerError extends StoreError {}

/** The write would have put another chat in the place of the PM `pmId` without naming it: nothing was written (T-252). */
export class PmKeptError extends StoreError {
  constructor(
    readonly pmId: string,
    project: string,
  ) {
    super(ct('pm.kept', { project }))
  }
}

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

export const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/**
 * This process's turn at each lock it took: since when, and when it last let go of it. The wait for the
 * lock counts as part of it: one that had to wait for the others gives way to them again after one write.
 */
const turns = new Map<string, { since: number; freedAt: number }>()

/**
 * Leaves a lock alone for a moment where this process has had it for a whole turn (T-130). One that writes again and
 * again took it back within a millisecond of letting go of it, and those that wait, which only look now and then, were
 * kept out for seconds. A few writes in a row wait for nothing.
 */
async function giveWay(lock: string) {
  const turn = turns.get(lock)
  if (!turn || turn.freedAt - turn.since < TURN_MS) return
  const free = Date.now() - turn.freedAt
  // Below 0, the clock was set back.
  if (free >= 0 && free < TURN_MS) await sleep(TURN_MS - free)
}

/** Runs `fn` holding `<file>.lock`, made with the exclusive flag; a lock older than STALE_LOCK_MS is cleared. */
export async function withLock<T>(file: string, fn: () => Promise<T>): Promise<T> {
  const lock = `${file}.lock`
  const mine = `${process.pid} ${randomBytes(8).toString('hex')}\n`
  await mkdir(dirname(file), { recursive: true, mode: 0o700 })
  const started = Date.now()
  let refusedSince: number | null = null
  await giveWay(lock)
  const askedAt = Date.now()
  for (let attempt = 0; ; attempt++) {
    try {
      const handle = await open(lock, 'wx', 0o600)
      // Made but not filled (a full disk): left there, it would stand for a holder that every later write waits for (T-120).
      try {
        await handle.writeFile(mine)
      } catch (err) {
        // It may be empty or cut off, so its file number tells it: no other file can get that before the handle is closed.
        const made = await handle.stat({ bigint: true }).catch(() => null)
        await dropUnfilled(lock, async path => !!made && (await stat(path, { bigint: true })).ino === made.ino)
        await handle.close().catch(() => {})
        throw err
      }
      try {
        await handle.close()
      } catch (err) {
        // Closed perhaps, and its number free for another file: what was written tells it, where all of it is there.
        await dropUnfilled(lock, async path => (await readFile(path, 'utf8')) === mine)
        throw err
      }
      break
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      // Windows answers EPERM (or EACCES, EBUSY) while another process is deleting the lock: it is still held.
      const isHeld = code === 'EEXIST' || code === 'EPERM' || code === 'EACCES' || code === 'EBUSY'
      if (!isHeld || Date.now() - started > LOCK_WAIT_MS) throw new StoreError(ct('error.cannotWrite', { reason: (err as Error).message }), { cause: err })
      let isSeen = false
      // Why a lock found to be stale may not be cleared: nobody is left to take it away (T-122).
      let kept: Error | null = null
      try {
        const age = Date.now() - (await stat(lock)).mtimeMs
        isSeen = true
        if (age > STALE_LOCK_MS) await clearStale(lock)
      } catch (cause) {
        if (isSeen && ['EPERM', 'EACCES', 'EROFS'].includes((cause as NodeJS.ErrnoException).code ?? '')) kept = cause as Error
        // Gone between the open and the stat: try again at once. Or on its way out, held up by a program that still has
        // it open, and not to be looked at: its folder names it until it is gone (T-120).
        if (code === 'EPERM' || code === 'EACCES') isSeen = await isListed(lock)
      }
      // A lock being deleted is refused for a moment only; one refusal after another with no lock to see is the folder's.
      if (!kept && (isSeen || (code !== 'EPERM' && code !== 'EACCES'))) refusedSince = null
      else if (Date.now() - (refusedSince ??= Date.now()) > REFUSED_WAIT_MS) throw new StoreError(ct('error.cannotWrite', { reason: (kept ?? (err as Error)).message }), { cause: kept ?? err })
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
    const turn = turns.get(lock)
    turns.set(lock, { since: turn && askedAt - turn.freedAt < TURN_MS ? turn.since : askedAt, freedAt: Date.now() })
  }
}

/** Whether a file's folder names it; false for a folder that does not say. */
async function isListed(file: string): Promise<boolean> {
  return (await readdir(dirname(file)).catch(() => [] as string[])).includes(basename(file))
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

/**
 * Takes away the lock this process made and could not fill (T-120). The write may have taken longer than STALE_LOCK_MS,
 * and the lock there now be another's: that one is not touched. `isOwn` says whether a file is the one made here, by
 * nothing that a write or a rename changes: a system without birth times gives that of the last change for one. Moved
 * aside and looked at again before it is deleted, as in clearStale, for one that changes hands in between: it goes back
 * in its place.
 */
async function dropUnfilled(lock: string, isOwn: (path: string) => Promise<boolean>) {
  const isMade = (path: string) => isOwn(path).catch(() => false)
  if (!(await isMade(lock))) return
  const aside = `${lock}.${process.pid}.${randomBytes(4).toString('hex')}`
  try {
    await rename(lock, aside)
  } catch {
    return
  }
  if (!(await isMade(aside))) await link(aside, lock).catch(() => {})
  await unlink(aside).catch(() => {})
}

/** Runs `op`, again while it fails as a file does that another process has open for a moment (Windows), `retries` times more at most; each try after `check`, which throws where it may not be any more. */
export async function retryHeld(op: () => Promise<void>, check: () => Promise<void> = async () => {}, retries = 20) {
  for (let attempt = 0; ; attempt++) {
    await check()
    try {
      return await op()
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if (attempt >= retries || (code !== 'EPERM' && code !== 'EACCES' && code !== 'EBUSY')) throw err
      await sleep(10 + attempt * 5)
    }
  }
}

/** Renames `from` over `to`. Windows refuses it while another process has either open for a moment: tried a few times, each after `check`, which throws where it may not be any more. */
export async function renameOver(from: string, to: string, check?: () => Promise<void>) {
  await retryHeld(() => rename(from, to), check)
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
    throw new StoreError(ct('error.cannotWrite', { reason: (err as Error).message }), { cause: err })
  }
}

/**
 * A JSON file, or null when there is none; a file that is not JSON is a StoreError (it is never overwritten), and so is
 * one that cannot be opened, with the system's error as its `cause`.
 */
export async function readJsonFile<T>(file: string): Promise<T | null> {
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw new StoreError(ct('error.corrupt', { file, reason: (err as Error).message }), { cause: err })
  }
  try {
    return JSON.parse(text.replace(/^﻿/, '')) as T
  } catch (err) {
    throw new StoreError(ct('error.corrupt', { file, reason: (err as Error).message }))
  }
}


async function mtimeOf(file: string): Promise<number> {
  try {
    return (await stat(file)).mtimeMs
  } catch {
    return 0
  }
}

/**
 * A session's own record that cannot be opened, or changed, right now (T-118): it is left as it is. `old` is what it
 * holds, where that could be read.
 */
export class RecordShutError extends StoreError {
  constructor(
    message: string,
    readonly old: Actor | null = null,
  ) {
    super(message)
  }
}

/** A project file with every field it must have, whatever an old or partial file left out. */
function filled(ref: ProjectRef, file: Partial<CoreProject> | null): CoreProject {
  const base = emptyProject(ref.key, ref.name, ref.path) as CoreProject

  return file ? { ...base, ...file, ledger: Array.isArray(file.ledger) ? file.ledger : [] } : base
}

export { mergeLegacy }

/** The text of each file found damaged, so that it is not looked at again and again while it stays as it is. */
const foundDamaged = new Map<string, string>()

/**
 * One copy of a project. One that holds no project is looked at again a few times before it is called damaged: the
 * mod does not write its copy in one step (LOOK_AGAIN_MS). `waits`: none for a file only ever renamed into place.
 */
export async function readCopy(file: string, waits = LOOK_AGAIN_MS): Promise<Copy> {
  for (let look = 0; ; look++) {
    let text: string
    try {
      text = await readFile(file, 'utf8')
    } catch (err) {
      return (err as NodeJS.ErrnoException).code === 'ENOENT' ? { state: 'none' } : { state: 'closed', reason: (err as Error).message }
    }
    const found = projectIn(text)
    if ('value' in found) {
      foundDamaged.delete(file)

      return { state: 'sound', file: found.value }
    }
    if (look === waits.length || foundDamaged.get(file) === text) {
      foundDamaged.set(file, text)

      return { state: 'damaged', text }
    }
    await sleep(waits[look]!)
  }
}

/** The project's file: the core's own, merged with the mod's (E1); one alone while the other is not there, or is damaged. */
export async function loadProject(ref: ProjectRef, env: NodeJS.ProcessEnv = process.env): Promise<CoreProject> {
  return (await readProject(ref, env)).project
}

/** loadProject, and how each copy was found (T-113). Nothing is written here. */
async function readProject(ref: ProjectRef, env: NodeJS.ProcessEnv): Promise<{ project: CoreProject; core: Copy; mods: Copy }> {
  const p = paths(env)
  const coreFile = p.project(ref)
  const legacyFile = p.legacyProject(ref)
  const core = await readCopy(coreFile)
  const mods = await readCopy(legacyFile)
  // Nothing to go on with: said, never taken for an empty project, which the next write would put in its place.
  const blocked = blockedBy({ path: coreFile, copy: core }, { path: legacyFile, copy: mods })
  if (blocked) throw new StoreError(blockedText(ref.name, blocked))
  const own = core.state === 'sound' ? filled(ref, core.file as Partial<CoreProject>) : null
  const theirs = mods.state === 'sound' ? filled(ref, mods.file as Partial<CoreProject>) : null
  const project = own && theirs ? mergeLegacy(own, theirs, (await mtimeOf(legacyFile)) > (await mtimeOf(coreFile))) : (own ?? theirs ?? filled(ref, null))

  return { project, core, mods }
}

/** Keeps a damaged file under a name of its own, beside where it was: nothing writes over it or removes it after that. */
async function putAside(file: string) {
  try {
    await renameOver(file, damagedName(file, Date.now(), randomBytes(3).toString('hex')))
  } catch (err) {
    throw new StoreError(ct('error.cannotWrite', { reason: (err as Error).message }), { cause: err })
  }
}

/**
 * The file that holds the core's list `name`, read under its lock to be written again with one more in it (T-120): null
 * when there is none. A damaged one, or one that holds no such list (T-127), is kept under another name first; one that
 * cannot be opened may be sound, so it is a StoreError and nothing is written. Looked at once more only, a moment later,
 * as a session's own record is (changeActor).
 */
export async function readToAdd<T>(file: string, name: keyof T & string): Promise<T | null> {
  let copy = await readCopy(file, [])
  if (copy.state === 'closed') {
    await sleep(LOOK_AGAIN_MS[0]!)
    copy = await readCopy(file, [])
  }
  if (copy.state === 'closed') throw new StoreError(ct('error.corrupt', { file, reason: copy.reason }))
  if (copy.state === 'none') return null
  if (copy.state === 'sound' && Array.isArray((copy.file as T)[name])) return copy.file as T
  await putAside(file)

  return null
}

/**
 * The damaged files of a project's two copies, for the board (T-113): one still in its place (`kept` null: the next
 * change puts it aside), and those put aside in the last week.
 */
export async function damagedFiles(ref: ProjectRef, env: NodeJS.ProcessEnv = process.env, now = Date.now()): Promise<DamagedFile[]> {
  const p = paths(env)
  const [own, theirs] = [p.project(ref), p.legacyProject(ref)]
  const found: DamagedFile[] = []
  for (const [file, used, isMods] of [[own, theirs, false], [theirs, own, true]] as const) {
    const names = await readdir(dirname(file)).catch(() => [] as string[])
    for (const name of keptNames(names, basename(file), now)) found.push({ file, used, kept: join(dirname(file), name), isMods })
    if ((await readCopy(file)).state === 'damaged') found.push({ file, used, kept: null, isMods })
  }

  return found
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
  const closed = new Map<string, { file: string; reason: string }>()
  for (const dir of [join(p.home, 'projects'), join(p.legacy, 'projects')]) {
    const names = (await readdir(dir).catch(() => [] as string[])).filter(name => name.endsWith('.json'))
    for (const name of names) {
      const copy = await readCopy(join(dir, name))
      if (copy.state === 'damaged') damaged.set(name, [...(damaged.get(name) ?? []), join(dir, name)])
      if (copy.state === 'closed') closed.set(name, { file: join(dir, name), reason: copy.reason })
      const one = copy.state === 'sound' ? (copy.file as Partial<CoreProject>) : null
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
    closed.delete(`${ref.file}.json`)
    try {
      kept.push(await loadProject(ref, env))
    } catch (err) {
      unreadable.push({ file: ref.file, name: ref.name, message: (err as Error).message })
    }
  }
  // No copy says where the project is: its name is in the file's (keyFile).
  for (const name of new Set([...damaged.keys(), ...closed.keys()])) {
    const file = name.replace(/\.json$/, '')
    const project = file.replace(/-[0-9a-f]+$/, '')
    const shut = closed.get(name)
    unreadable.push({ file, name: project, message: blockedText(project, shut ? { why: 'closed', ...shut } : { why: 'damaged', files: damaged.get(name)! }) })
  }

  return { kept, unreadable }
}

/**
 * Changes the project under its lock: `change` gets it as it stands now (read again inside the lock) and returns it
 * changed, with what the caller wants back. A damaged copy, the core's or the mod's, is put aside first, never written
 * over; a copy of the mod's that cannot be opened right now is left as it is, and merged once it can (T-113).
 * The project is written to the core's folder with `revision` one higher,
 * and to the mod's folder too while the mod keeps one (E1). `change` returning null writes nothing. `isUpkeep` (T-76):
 * a change that is not one of the work, as fillClosedAt's: the revision and the galaxy's phase stay as they were.
 *
 * The one gate for the PM (T-252): whatever the caller, a PM is replaced or let go only by a write that names it in
 * `pmFrom`, looked at under the lock. Else a PmKeptError, and nothing is written: a caller that forgets replaces nobody.
 */
export async function changeProject<R>(
  ref: ProjectRef,
  change: (project: CoreProject) => { project: CoreProject; result: R } | null | Promise<{ project: CoreProject; result: R } | null>,
  env: NodeJS.ProcessEnv = process.env,
  { isUpkeep = false, pmFrom }: { isUpkeep?: boolean; pmFrom?: string } = {},
): Promise<{ project: CoreProject; result: R } | null> {
  const p = paths(env)
  const coreFile = p.project(ref)

  return withLock(coreFile, async () => {
    const { project: current, core, mods } = await readProject(ref, env)
    const changed = await change(current)
    if (!changed) return null
    if (changed.project.pmId !== current.pmId) {
      if (current.pmId && pmFrom !== current.pmId) throw new PmKeptError(current.pmId, ref.name)
      // The mod's copy may name a PM this one does not.
      if (mods.state === 'closed') throw new StoreError(blockedText(ref.name, { why: 'closed', file: p.legacyProject(ref), reason: mods.reason }))
    }
    if (core.state === 'damaged') await putAside(coreFile)
    if (mods.state === 'damaged') await putAside(p.legacyProject(ref))
    // The galaxy's phase follows the ledger (T-73): the write that opens the first item or closes the last begins a new one.
    const next: CoreProject = isUpkeep
      ? { ...changed.project, schema: 2 }
      : { ...changed.project, schema: 2, revision: (current.revision ?? 0) + 1, cosmos: cosmosAfter(current.cosmos, current.ledger, changed.project.ledger, Date.now()) }
    await writeAtomic(coreFile, `${JSON.stringify(next, null, 2)}\n`)
    if (existsSync(p.legacy) && mods.state !== 'closed') await writeAtomic(p.legacyProject(ref), JSON.stringify(next, null, 2), { isPrivate: false })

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

/**
 * Changes an actor's record under its lock (a hook and the MCP server of one session may write at once). A damaged one
 * is kept under another name first, as a project's file is, and the session goes on with a new one; one that cannot be
 * opened may be sound, so it is left as it is, with a RecordShutError (T-118). It is looked at once more only, a moment
 * later: a hook waits on this, and each tool call of a session whose record stays shut would. One that can be read but
 * not written over, or a damaged one that cannot be put aside, is a RecordShutError too, with what it holds.
 */
export async function changeActor(id: string, change: (actor: Actor | null) => Actor, env: NodeJS.ProcessEnv = process.env): Promise<Actor> {
  const file = paths(env).actor(id)
  const refused = (key: 'error.recordUnwritten' | 'error.recordStuck', err: unknown, old: Actor | null) => {
    const { cause, message } = err as Error

    return new RecordShutError(ct(key, { file, reason: cause instanceof Error ? cause.message : message }), old)
  }

  return withLock(file, async () => {
    let copy = await readCopy(file, [])
    if (copy.state === 'closed') {
      await sleep(LOOK_AGAIN_MS[0]!)
      copy = await readCopy(file, [])
    }
    if (copy.state === 'closed') throw new RecordShutError(ct('error.recordShut', { file, reason: copy.reason }))
    const old = copy.state === 'sound' ? (copy.file as Actor) : null
    const next = change(old)
    if (copy.state === 'damaged') {
      await putAside(file).catch((err: unknown) => {
        throw refused('error.recordStuck', err, null)
      })
    }
    await writeAtomic(file, `${JSON.stringify(next, null, 2)}\n`).catch((err: unknown) => {
      throw refused('error.recordUnwritten', err, old)
    })

    return next
  }).catch(async (err: unknown) => {
    // Its lock could not be made (a full disk, a folder that takes no new file): nothing was read or written yet.
    if (err instanceof RecordShutError || !(err instanceof StoreError || (err as NodeJS.ErrnoException).code)) throw err
    throw refused('error.recordUnwritten', err, await loadActor(id, env).catch(() => null))
  })
}

/** Why a session's record cannot be read, in words, for the name its owner goes by (T-122). */
export type UnreadTrack = (title: string) => string

/**
 * Every actor record; one that cannot be read is skipped and named in `errors`. One of `owners`, sessions that own work
 * items, is looked at again first, and `unread` says why, by its id, where it is there and still cannot be read: what
 * it reported is not known then, which is not that it reported nothing (T-126).
 */
export async function loadActors(env: NodeJS.ProcessEnv = process.env, owners: string[] = []): Promise<{ actors: Actor[]; errors: string[]; unread: Record<string, UnreadTrack> }> {
  const dir = paths(env).actors
  const actors: Actor[] = []
  const errors: string[] = []
  const unread: Record<string, UnreadTrack> = {}
  const lookAgain = async (owner: string, file: string) => {
    const copy = await readCopy(file)
    if (copy.state === 'closed') unread[owner] = title => t('blocker.sessionShut', { title, file, reason: copy.reason })
    else if (copy.state === 'sound' && typeof (copy.file as Partial<Actor>).id === 'string') actors.push(copy.file as Actor)
    else if (copy.state !== 'none') unread[owner] = title => t('blocker.reportDamaged', { title, file })
  }
  let names: string[]
  try {
    names = (await readdir(dir)).filter(name => name.endsWith('.json'))
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { actors, errors, unread }
    for (const owner of owners) await lookAgain(owner, paths(env).actor(owner))

    return { actors, errors: [(err as Error).message], unread }
  }
  for (const name of names) {
    const file = join(dir, name)
    const owner = owners.find(id => isSameId(`${actorFile(id)}.json`, name))
    let failed: string | null = null
    try {
      const one = await readJsonFile<Actor>(file)
      if (one && typeof one.id === 'string') {
        actors.push(one)
        continue
      }
    } catch (err) {
      failed = (err as Error).message
    }
    if (owner !== undefined) await lookAgain(owner, file)
    if (failed !== null && (owner === undefined || unread[owner])) errors.push(failed)
  }

  return { actors, errors, unread }
}

/**
 * A desktop session's track (the mod's sessions/<id>.json), read only: an owner the core's actors do not hold. `unread`
 * where there is one that cannot be opened, is damaged or is no such record (isTrack): that is not a session without one
 * (T-122, T-134).
 */
export async function loadLegacyTrack(id: string, env: NodeJS.ProcessEnv = process.env): Promise<{ track: Track | null; unread?: UnreadTrack }> {
  if (!/^local_[\w-]+$/.test(id)) return { track: null }
  const file = paths(env).legacySession(id)
  const copy = await readCopy(file)
  if (copy.state === 'closed') return { track: null, unread: title => t('blocker.sessionShut', { title, file, reason: copy.reason }) }
  if (copy.state === 'damaged' || (copy.state === 'sound' && !isTrack(copy.file))) return { track: null, unread: title => t('blocker.sessionDamaged', { title, file }) }

  return { track: copy.state === 'sound' ? (copy.file as Track) : null }
}

/** Told of a file with something to warn of that cannot be read, and why; `isDamaged` where it was read and holds no such thing. */
export type NoteUnread = (file: string, reason: string, isDamaged: boolean) => void

/**
 * The entries of the list `name` in a file the board looks through for something to warn of (T-122): none where there is
 * no file, nor where it cannot be read, or holds no such list, which `note` is told of (as of an entry that is none):
 * nothing to warn of is not certain then. One that cannot be opened is looked at once more a moment later.
 */
export async function listIn<T extends object>(file: string, name: string, note: NoteUnread = () => {}): Promise<T[]> {
  let copy = await readCopy(file)
  if (copy.state === 'closed') {
    await sleep(LOOK_AGAIN_MS[0]!)
    copy = await readCopy(file)
  }
  if (copy.state === 'none') return []
  if (copy.state === 'closed') {
    note(file, copy.reason, false)

    return []
  }
  const list = copy.state === 'sound' ? (copy.file as Record<string, unknown>)[name] : undefined
  if (!Array.isArray(list)) {
    note(file, ct('install.logDamaged'), true)

    return []
  }
  const sound = list.filter((one): one is T => !!one && typeof one === 'object')
  // The sound ones still count, but what the others were to warn of is lost (T-126).
  if (sound.length < list.length) note(file, ct('install.logDamaged'), true)

  return sound
}

/**
 * The agents the PM keeps in its own record (a desktop PM's is the mod's, one's in a terminal the core's, T-126), and why
 * that record may not hold them all, in words, or null: it cannot be opened, is damaged, or was damaged once and began
 * anew (the damaged one is kept beside it, T-118), however long ago (T-120). That last goes for a desktop PM alone:
 * nothing writes agents into the record of a PM in a terminal, so a damaged one kept beside one that reads lost none,
 * and it would hold every agent's item of that PM for good (T-126).
 */
export async function agentsKept(pmId: string | null, env: NodeJS.ProcessEnv = process.env): Promise<{ agents: AgentRecord[]; unread: string | null }> {
  if (!pmId) return { agents: [], unread: null }
  const isDesktop = /^local_[\w-]+$/.test(pmId)
  const file = isDesktop ? paths(env).legacySession(pmId) : paths(env).actor(pmId)
  const copy = await readCopy(file)
  if (copy.state === 'closed') return { agents: [], unread: t('blocker.recordShut', { file, reason: copy.reason }) }
  // One without its id is no record either, as loadActors has it, and the mod (T-134); nor a desktop PM's with no list of steps (T-135).
  const isIts = isDesktop ? isTrack : (one: object) => typeof (one as Partial<Actor>).id === 'string'
  if (copy.state === 'damaged' || (copy.state === 'sound' && !isIts(copy.file))) return { agents: [], unread: t('blocker.recordDamaged', { file }) }
  const kept = isDesktop ? allKeptNames(await readdir(dirname(file)).catch(() => [] as string[]), basename(file)).at(-1) : undefined

  return { agents: copy.state === 'sound' ? ((copy.file as Track).agents ?? []) : [], unread: kept ? t('blocker.recordDamaged', { file: join(dirname(file), kept) }) : null }
}

/**
 * The record of agent `id` that some desktop session keeps, or null (T-122): the PM before this one started it. The
 * sessions' records are looked through from the latest written on; one that cannot be read is passed over.
 */
export async function formerAgent(id: string, env: NodeJS.ProcessEnv = process.env): Promise<AgentRecord | null> {
  const dir = dirname(paths(env).legacySession('local_'))
  const names = (await readdir(dir).catch(() => [] as string[])).filter(name => /^local_[\w-]+\.json$/.test(name))
  const files = await Promise.all(names.map(async name => ({ file: join(dir, name), at: await mtimeOf(join(dir, name)) })))
  for (const { file } of files.sort((a, b) => b.at - a.at)) {
    const found = (await readJsonFile<Track>(file).catch(() => null))?.agents
    const one = Array.isArray(found) ? found.find(a => isSameId(a.id, id)) : undefined
    if (one) return one
  }

  return null
}
