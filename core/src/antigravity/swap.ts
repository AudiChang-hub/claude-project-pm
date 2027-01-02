/**
 * How an update changes the plugin's folder, so that being killed at any step can be put right (T-202).
 *
 * The folder itself never moves: its files are replaced one at a time, each by one rename, so there is always a
 * program for Antigravity to start. Beside it, a work folder holds the new files (new/), copies of the ones in place
 * (old/), who is at work (owner.json) and, before the first file is changed, what is going from what to what
 * (plan.json). Whoever finds it with its owner gone finishes the change from new/, or else puts old/ back; another
 * whole version that somebody put in the folder since then stays. A plan that says nothing (empty, damaged) is made
 * again from the two versions' own lists of files. A work
 * folder that holds a link is left as it is: nothing is read, written or deleted through one.
 */
import { createHash } from 'node:crypto'
import { chmod, copyFile, lstat, mkdir, readFile, readdir, rm, rmdir, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { performance } from 'node:perf_hooks'

import { askPowerShell } from '../host'
import { renameOver, sleep } from '../store'
import { isPlainName } from './zip'

export const LIST = 'files.json'
export const WORK_PREFIX = '.project-pm-update-'
const WORK = /^\.project-pm-update-[A-Za-z0-9]{6,}$/
/** An update takes seconds: an owner this old is gone, and its number perhaps another program's now. */
const OWNER_LASTS = 10 * 60_000
/** Windows: how long a file that another program holds is tried again; a try that has begun is not cut short. */
const HELD_WAIT = 2_000
/** Windows: how long PowerShell may take to say when a program started. */
const START_WAIT = 5_000
/** How far the time of a file may be off from that of a program's start. */
const FILE_TIME_OFF = 3_000

export type Hashes = Record<string, string>
export type Plan = { from: Hashes; to: Hashes }
/**
 * `rename`: the system's, but for a test that has it fail; `moment`: told of each step, for a test to end there;
 * `startOf`: when a program started, or null where that cannot be had; `heldWait`: another HELD_WAIT.
 */
export type Hooks = { rename?: typeof renameOver; remove?: typeof unlink; moment?: () => Promise<void>; startOf?: (pid: number) => Promise<number | null>; heldWait?: number }
export type List = { version: string; files: Hashes }

export const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

export function listOf(text: string): List | null {
  try {
    const list = JSON.parse(text) as Partial<List> | null
    if (!list || typeof list.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(list.version) || !list.files || typeof list.files !== 'object') return null

    return Object.entries(list.files).every(([name, hash]) => isPlainName(name) && name !== LIST && /^[0-9a-f]{64}$/.test(String(hash))) ? (list as List) : null
  } catch {
    return null
  }
}

/** Whether a file was refused as one is that another program has open for a moment: on Windows only. */
const isHeldNow = (err: unknown) => process.platform === 'win32' && ['EBUSY', 'EPERM', 'EACCES'].includes((err as NodeJS.ErrnoException | null)?.code ?? '')

/** The hash of the file at `path`, '' for something that is not a file, null for nothing. */
async function hashOf(path: string): Promise<string | null> {
  try {
    return (await lstat(path)).isFile() ? sha(await readFile(path)) : ''
  } catch (err) {
    if (['ENOENT', 'ENOTDIR'].includes((err as NodeJS.ErrnoException).code ?? '')) return null
    throw err
  }
}

/** Whether nothing under `dir`, nor `dir` itself, is a link or anything but files and folders. */
async function isPlain(dir: string): Promise<boolean> {
  if (!(await lstat(dir)).isDirectory()) return false
  for (const one of await readdir(dir, { withFileTypes: true })) if (one.isDirectory() ? !(await isPlain(join(dir, one.name))) : !one.isFile()) return false

  return true
}

/** Whether every folder on the way to `name` is a real one, or not there. */
async function isClearWay(root: string, name: string): Promise<boolean> {
  let at = root
  for (const part of name.split('/').slice(0, -1)) {
    const found = await lstat((at = join(at, part))).catch(() => null)
    if (found?.isSymbolicLink()) return false
  }

  return true
}

/** Windows lets nothing take the place of a file marked read-only: the mark goes first. */
async function unlock(path: string) {
  const found = await lstat(path).catch(() => null)
  if (found?.isFile() && !(found.mode & 0o200)) await chmod(path, found.mode | 0o200).catch(() => {})
}

/**
 * Takes away a file of ours that is as `hash` says, and the folders it leaves empty; another one stays. The folders also
 * where the file is gone: a try that ended in between left them, and a file may be to take the place of one.
 */
async function drop(root: string, name: string, hash: string, { remove = unlink, moment }: Hooks) {
  const now = await hashOf(join(root, name))
  if (now !== null && now !== hash) return
  if (now !== null) {
    await remove(join(root, name))
    await moment?.()
  }
  for (let dir = dirname(name); dir !== '.'; dir = dirname(dir)) await rmdir(join(root, dir)).catch(() => {})
}

const clashes = (a: string, b: string) => {
  const [x, y] = [a.toLowerCase(), b.toLowerCase()]

  return x === y || x.startsWith(`${y}/`) || y.startsWith(`${x}/`)
}
/** The program late and the list of files last: until then the version in place calls itself the old one. */
const rank = (name: string) => (name === LIST ? 2 : name === 'server.cjs' ? 1 : 0)

/** Makes the folder's own files those of `to`, from new/; a failure is thrown, with the folder part changed. */
export async function apply(root: string, work: string, { from, to }: Plan, hooks: Hooks = {}) {
  const { rename = renameOver, moment } = hooks
  const names = Object.keys(to).sort((a, b) => rank(a) - rank(b))
  const gone = Object.keys(from).filter(name => !Object.hasOwn(to, name))
  // First what is in the way of a new one: a file where a folder comes, or the other way round.
  for (const name of gone) if (names.some(other => clashes(name, other))) await drop(root, name, from[name]!, hooks)
  for (const name of names) {
    const at = join(root, name)
    if ((await hashOf(at)) === to[name]) continue
    await mkdir(dirname(at), { recursive: true })
    await moment?.()
    await unlock(at)
    try {
      await rename(join(work, 'new', name), at)
    } catch (err) {
      if ((await hashOf(at)) !== to[name]) throw err
    }
    await moment?.()
  }
  for (const name of gone) await drop(root, name, from[name]!, hooks)
}

/** Puts the files of `from` back, from old/, as far as that goes; true when every one is as it was. `refused` is told why one is not. */
export async function restore(root: string, work: string, { from, to }: Plan, hooks: Hooks = {}, refused?: (err: unknown) => void): Promise<boolean> {
  const { rename = renameOver, moment } = hooks
  let isBack = true
  const fail = (err: unknown) => {
    isBack = false
    refused?.(err)
  }
  // One of the new version's that cannot be taken away is not put back either: the plan stays for it.
  for (const name of Object.keys(to).filter(name => !Object.hasOwn(from, name))) await drop(root, name, to[name]!, hooks).catch(fail)
  for (const [name, hash] of Object.entries(from)) {
    try {
      const at = join(root, name)
      if ((await hashOf(at)) === hash) continue
      const temp = join(work, 'tmp')
      await mkdir(dirname(at), { recursive: true })
      // Whole beside it first, then in its place: a kill in between leaves no half of a file.
      // One left from before may be read-only, and could not be written over.
      await rm(temp, { force: true })
      await copyFile(join(work, 'old', name), temp)
      await moment?.()
      await unlock(at)
      await rename(temp, at)
      await moment?.()
    } catch (err) {
      fail(err)
    }
  }

  return isBack
}

/** Takes a work folder away. Who is at work and the plan go last: killed on the way, the next one still knows it. */
export async function clear(work: string, { moment }: Hooks = {}) {
  for (const name of ['new', 'old', 'tmp', 'plan.json', 'owner.json']) {
    await rm(join(work, name), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    await moment?.()
  }
  await dropEmpty(work)
}

/** Takes an empty work folder away; one with something in it stays. */
const dropEmpty = (work: string) =>
  rmdir(work).catch(err => {
    if (isHeldNow(err)) throw err
  })

/** Keeps old/ for good: something in it is the person's, and nothing is to act on it. */
export async function release(work: string) {
  await rm(join(work, 'new'), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  await rm(join(work, 'owner.json'), { force: true })
  await rm(join(work, 'plan.json'), { force: true })
}

/** The file's text, or null where there certainly is none: what cannot be read for now is thrown, not taken as missing. */
const textOf = (file: string) =>
  readFile(file, 'utf8').catch((err: NodeJS.ErrnoException) => {
    if (['ENOENT', 'ENOTDIR'].includes(err.code ?? '')) return null
    throw err
  })

/** When the program of that number started, as Windows' own PowerShell has it (askPowerShell); null where it does not say. */
const startOnWindows = (pid: number) =>
  new Promise<number | null>(done => {
    // .NET alone, no command of a module: looking for one through every module takes longer than START_WAIT where
    // PowerShell has no list of them yet (T-279). The first way is the quicker one; the second also knows of programs
    // this account may not look at.
    const ask = `$PSModuleAutoLoadingPreference='None'; $s=$null; try{$s=[Diagnostics.Process]::GetProcessById(${pid}).StartTime}catch{}; if(!$s){$s=[Management.ManagementDateTimeConverter]::ToDateTime(([wmi]"Win32_Process.Handle='${pid}'").CreationDate)}; if($s){([DateTimeOffset]$s).ToUnixTimeMilliseconds()}`
    askPowerShell(ask, START_WAIT, (err, out) => done(!err && /^\d+$/.test(out.trim()) ? Number(out) : null))
  })

/** Whether a program of that number runs, also one this account has no right to. */
const isRunning = (pid: number) => {
  try {
    return process.kill(pid, 0)
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
 * Whether the one that made this work folder runs still; thrown where its note cannot be read, which says nothing of it.
 * Windows soon gives the number of a program that ended to another: one that started after the note was written is not
 * the one that wrote it. Where that cannot be told, it is at work.
 */
async function isAtWork(work: string, { startOf = startOnWindows }: Hooks): Promise<boolean> {
  const file = join(work, 'owner.json')
  const written = (await lstat(file).catch(() => null))?.mtimeMs
  if (written !== undefined && Date.now() - written > OWNER_LASTS) return false
  const text = await textOf(file)
  if (text === null) return false
  let owner: { pid?: unknown; at?: unknown } | null
  try {
    owner = JSON.parse(text) as typeof owner
  } catch {
    return false
  }
  const pid = owner?.pid
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return false
  if (!isRunning(pid)) return false
  if (process.platform !== 'win32') return true
  const started = pid === process.pid ? performance.timeOrigin : await startOf(pid)
  // It may have ended while it was asked for.
  if (started === null) return isRunning(pid)
  const since = typeof owner?.at === 'number' ? owner.at : written === undefined ? Infinity : written + FILE_TIME_OFF

  return started <= since
}

/**
 * What a work folder without a plan was doing, where the folder is half changed: version 1.15.1 changed files one by
 * one where Windows held the folder, with copies in old/ and the rest of the new version, its list last, in new/.
 */
async function planOfOld(root: string, work: string): Promise<Plan | null> {
  const [before, after] = await Promise.all(['old', 'new'].map(dir => textOf(join(work, dir, LIST))))
  const [old, next, now] = [listOf(before ?? ''), listOf(after ?? ''), listOf((await textOf(join(root, LIST))) ?? '')]
  if (!old || !next) return null
  // Whole as its own list says: not half changed, and what differs since is the person's.
  if (now && (await Promise.all(Object.entries(now.files).map(async ([name, hash]) => (await hashOf(join(root, name))) === hash))).every(Boolean)) return null

  return { from: { ...old.files, [LIST]: sha(Buffer.from(before!)) }, to: { ...next.files, [LIST]: sha(Buffer.from(after!)) } }
}

/**
 * What an update was doing whose plan says nothing, from the lists in old/ and new/; the folder's own stands in for one
 * that is not there (it is the last file to be replaced). A version without a list is left empty: it cannot be put in
 * place. Without any list, what was `written`, if it names all there is in both; null where that is not so, or the folder
 * is another version's that is not whole.
 */
async function planOfTorn(root: string, work: string, written: Plan | null): Promise<Plan | null> {
  const [before, after, now] = await Promise.all(
    [join(work, 'old'), join(work, 'new'), root].map(async dir => {
      const text = await textOf(join(dir, LIST))

      return text !== null && listOf(text) ? text : null
    }),
  )
  const old = before ?? (now !== after ? now : null)
  const next = after ?? (now !== old ? now : null)
  if (!old && !next) {
    if (!written) return null
    const [olds, news] = await Promise.all(['old', 'new'].map(dir => filesIn(join(work, dir))))

    return olds!.every(name => Object.hasOwn(written.from, name)) && news!.every(name => Object.hasOwn(written.to, name)) ? written : null
  }
  if (now && now !== old && now !== next && !(await wholeIn(root))) return null
  const filesBy = (text: string | null | undefined): Hashes => (text ? { ...listOf(text)!.files, [LIST]: sha(Buffer.from(text)) } : {})

  return { from: filesBy(old), to: filesBy(next) }
}

/** The plan as it was written, where it names files of both versions; else null. */
function planIn(text: string): Plan | null {
  try {
    const plan = JSON.parse(text) as Plan
    const isSound = (hashes: Hashes) => !!hashes && Object.keys(hashes).length > 0 && Object.entries(hashes).every(([name, hash]) => isPlainName(name) && /^[0-9a-f]{64}$/.test(String(hash)))

    return isSound(plan.from) && isSound(plan.to) ? plan : null
  } catch {
    return null
  }
}

/** The list of the version in the folder, where every file it names is as it says; else null. */
async function wholeIn(root: string): Promise<{ list: List; hash: string } | null> {
  const text = (await textOf(join(root, LIST))) ?? ''
  const list = listOf(text)
  if (!list) return null
  for (const [name, hash] of Object.entries(list.files)) if (!(await isClearWay(root, name)) || (await hashOf(join(root, name))) !== hash) return null

  return { list, hash: sha(Buffer.from(text)) }
}

/** Every file under `dir`, which holds no link, by its path with /; a folder that cannot be listed is thrown, not taken as empty. */
async function filesIn(dir: string): Promise<string[]> {
  const found = await readdir(dir, { withFileTypes: true }).catch((err: NodeJS.ErrnoException) => {
    if (['ENOENT', 'ENOTDIR'].includes(err.code ?? '')) return []
    throw err
  })

  return (await Promise.all(found.map(async one => (one.isDirectory() ? (await filesIn(join(dir, one.name))).map(inner => `${one.name}/${inner}`) : [one.name])))).flat()
}

/**
 * What old/ or new/ hold that the change never wrote is the person's (1.15.1 moved the whole folder into old/): copied
 * back into the folder, beside another one of that name. Else the work folder is to stay: 'held' when one cannot be for
 * now, 'kept' when one cannot be at all.
 */
async function bringBack(root: string, work: string, { from, to }: Plan, { rename = renameOver, moment }: Hooks): Promise<'all' | 'held' | 'kept'> {
  let back: 'all' | 'held' | 'kept' = 'all'
  for (const [dir, ours] of [['old', from], ['new', to]] as const) {
    for (const name of await filesIn(join(work, dir))) {
      if (Object.hasOwn(ours, name)) continue
      try {
        if (!(await isClearWay(root, name))) {
          if (back === 'all') back = 'kept'
          continue
        }
        const source = join(work, dir, name)
        const hash = await hashOf(source)
        let at = join(root, name)
        for (let n = 1; ![null, hash].includes(await hashOf(at)); n++) at = `${join(root, name)}.yours${n > 1 ? n : ''}`
        if ((await hashOf(at)) === hash) continue
        const temp = join(work, 'tmp')
        await mkdir(dirname(at), { recursive: true })
        await rm(temp, { force: true })
        await copyFile(source, temp)
        await rename(temp, at)
      } catch (err) {
        if (isHeldNow(err)) back = 'held'
        else if (back === 'all') back = 'kept'
        continue
      }
      await moment?.()
    }
  }

  return back
}

/** Takes a settled work folder away, unless something in old/ is the person's. */
async function finish(root: string, work: string, from: Hashes, isTorn: boolean, hooks: Hooks) {
  if (isTorn) {
    // No plan says what was copied: one that is neither as shipped nor in the folder too may be the only one.
    for (const name of await filesIn(join(work, 'old'))) {
      const copy = await hashOf(join(work, 'old', name))
      if (copy !== from[name] && copy !== (await hashOf(join(root, name)))) return release(work)
    }
    // Ended from here on, the lists may be gone: with an owner and no plan, the next one clears the rest.
    if ((await hashOf(join(work, 'owner.json'))) === null) await writeFile(join(work, 'owner.json'), '{"pid":0}')
    await rm(join(work, 'plan.json'), { force: true })
    await hooks.moment?.()

    return clear(work, hooks)
  }
  for (const [name, hash] of Object.entries(from)) if (![null, hash].includes(await hashOf(join(work, 'old', name)))) return release(work)
  await clear(work, hooks)
}

/**
 * `stuck`: where the old version is whole, but could not be put back; `broken`: neither version is all there; `held`:
 * a file cannot be read or changed for now, and the folder is not one whole version meanwhile.
 */
export type Unsettled = { stuck: string } | { broken: true } | { held: true }

/** What one try came to; `isForNow`: something was refused that another try may get. */
type Outcome = { left?: Unsettled; isForNow?: boolean }

/**
 * Finishes the change a plan speaks of, or else undoes it; with neither possible, everything stays as it is. `isTorn`:
 * the plan was made again from the lists.
 */
async function settle(root: string, work: string, plan: Plan, isTorn: boolean, hooks: Hooks): Promise<Outcome> {
  const { from, to } = plan
  const names = [...new Set([...Object.keys(from), ...Object.keys(to)])]
  for (const name of names) if (!(await isClearWay(root, name))) return {}
  // The person's own first: once the folder is whole again, nothing would come back to this work folder for them.
  // Not where the plan is torn: this version's work folder never holds any, and its own files may be missing in a list.
  const back = isTorn ? 'all' : await bringBack(root, work, plan, hooks)
  const end = async (): Promise<Outcome> => {
    if (back === 'all') await finish(root, work, from, isTorn, hooks)

    return { isForNow: back === 'held' }
  }
  // A whole version that is neither of this change's: the person's choice since. What this change left goes.
  const there = await wholeIn(root)
  if (there && there.hash !== from[LIST] && there.hash !== to[LIST]) {
    const theirs = [LIST, ...Object.keys(there.list.files)]
    for (const name of names.filter(name => !theirs.some(other => clashes(name, other)))) {
      for (const hash of [from[name], to[name]]) if (hash) await drop(root, name, hash, hooks)
    }

    return end()
  }
  const every = async (hashes: Hashes, dir: string) => Object.keys(hashes).length > 0 && (await Promise.all(Object.entries(hashes).map(async ([name, hash]) => (await hashOf(join(root, name))) === hash || (await hashOf(join(work, dir, name))) === hash))).every(Boolean)
  let isForward = await every(to, 'new')
  if (!isForward && !(await every(from, 'old'))) return { left: { broken: true } }
  // Neither the old nor the new: written since, by the person. Kept beside ours.
  for (const name of names) {
    const now = await hashOf(join(root, name))
    if (!now || now === from[name] || now === to[name]) continue
    let at = `${join(root, name)}.yours`
    for (let n = 2; (await hashOf(at)) !== null && (await hashOf(at)) !== now; n++) at = `${join(root, name)}.yours${n}`
    // Kept already, by a run that was ended: read-only as the file was, it is not to be written over.
    if ((await hashOf(at)) === null) await copyFile(join(root, name), at)
  }
  if (isForward) {
    try {
      await apply(root, work, plan, hooks)
    } catch (err) {
      // It cannot be finished: back to the old one, where that is all there.
      if (!(await every(from, 'old'))) return { left: { broken: true }, isForNow: isHeldNow(err) }
      isForward = false
    }
  }
  let isForNow = false
  if (!isForward && !(await restore(root, work, plan, hooks, err => (isForNow ||= isHeldNow(err))))) return { left: { stuck: join(work, 'old') }, isForNow }

  return end()
}

/** One try at a work folder nobody is at work in; what it throws leaves everything as it is, for another one. */
async function putRight(root: string, work: string, hooks: Hooks): Promise<Outcome> {
  const planText = await textOf(join(work, 'plan.json'))
  const isOurs = (await hashOf(join(work, 'owner.json'))) !== null
  const written = planText !== null ? planIn(planText) : isOurs ? null : await planOfOld(root, work)
  // A version's files without its list are not all of them: done by those alone, the rest would be lost.
  const isTorn = planText !== null && !(written && [written.from, written.to].every(hashes => Object.hasOwn(hashes, LIST)))
  const plan = isTorn ? await planOfTorn(root, work, written) : written
  if (plan) return settle(root, work, plan, isTorn, hooks)
  if (isTorn) return { left: { broken: true } }
  // Ended before the first file of the folder was to change.
  if (planText === null && isOurs) await clear(work, hooks)
  else await dropEmpty(work)

  return {}
}

/**
 * Puts right what updates that were killed left beside `root`. 'busy': one is running now, or may be for all that can be
 * seen, and nothing of it was touched. Else what could not be put right, if anything. A file that another program holds
 * (Windows) is tried again until HELD_WAIT is over, for all work folders together: each try goes on from wherever the one
 * before ended, as after a kill. What cannot be done by then is done the next time.
 */
export async function recoverUpdate(root: string, hooks: Hooks = {}): Promise<'busy' | Unsettled | void> {
  const plugins = dirname(root)
  const found = (await readdir(plugins).catch(() => [] as string[])).filter(name => WORK.test(name))
  if (!found.length || !(await lstat(root).then(one => one.isDirectory(), () => false))) return
  let isBusy = false
  let isHeld = false
  let left: Unsettled | void = undefined
  let until = Date.now() + (hooks.heldWait ?? HELD_WAIT)
  for (const name of found) {
    const work = join(plugins, name)
    // Asked once: one that is gone does not come back.
    let isLeft = false
    let isAsking = false
    for (let attempt = 1; ; attempt++) {
      const isLast = Date.now() >= until
      try {
        if (!(await isPlain(work))) break
        if (!isLeft) {
          const asked = Date.now()
          isAsking = true
          if (await isAtWork(work, hooks)) {
            isBusy = true
            break
          }
          isLeft = true
          isAsking = false
          until += Date.now() - asked
        }
        const out = await putRight(root, work, hooks)
        if (!out.isForNow || isLast) {
          left = out.left ?? left
          break
        }
      } catch (err) {
        if (!isHeldNow(err) || isLast) {
          // Left as it is, for the next time; said where the folder is not one whole version meanwhile.
          if (!(await wholeIn(root).catch(() => null))) isHeld = true
          // Who is at work could not be read: somebody may be.
          else if (isAsking && (isHeldNow(err) || (err as NodeJS.ErrnoException).code === 'EPERM')) isBusy = true
          break
        }
      }
      await sleep(Math.min(attempt * 50, 250))
    }
  }

  // Said of one work folder, and put right from another.
  if (left && 'broken' in left && (await wholeIn(root).catch(() => null))) left = undefined

  return isBusy ? 'busy' : (left ?? (isHeld ? { held: true } : undefined))
}

/** Says this process is at work in `work`, and since when: never before it started, were the clock set back since. */
export const own = (work: string) => writeFile(join(work, 'owner.json'), JSON.stringify({ pid: process.pid, at: Math.ceil(Math.max(Date.now(), performance.timeOrigin)) }))
