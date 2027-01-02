/**
 * The guidelines file, checked after the fact (T-39 2): it only notices and says so, and never writes the file.
 *
 * The lock (hook.ts, PreToolUse) refuses an edit through the writing tools; anything it cannot see (a shell command, a
 * spelling it has no word for) shows here. Putting a change back would need to know, across sessions the person runs
 * at once, who changed the file and whether they had agreed; two rounds of QA found that guess wrong in both
 * directions, and a wrong guess wrote over the person's own change. So nothing is put back: a warning costs nothing
 * when it is wrong (T-39, option A).
 *
 * Each session keeps its own baseline: what the path the guidelines are set to looked like when the person last spoke
 * in it (the file's SHA-256, whether the path is a link and where to, where the file really is). It lives in the
 * person's data folder (~/.project-pm/guidelines/sessions/<hash of the session id>.json, never in the repository) and
 * names the setting it was taken for (the project's file, the person's own, none, or unreadable), so the pair
 * (session, setting) is what is compared. After a tool of the session's that can write, when a notification wakes
 * the session, and when its turn stops, both are looked at again. The setting changed (git rm or git mv of the file,
 * an edit of .project-pm.json, the guidelines turned off or on, a setting that cannot be read), or the file changed,
 * emptied, deleted, made a link or pointed elsewhere, or no longer a plain local path, without the person agreeing to
 * a guidelines change this turn: it is listed on the board, attributed to the session that saw it and worded so as not
 * to say who did it (another session, or the person, may have). A new setting's file is never compared with the old
 * file: the baseline follows the setting.
 *
 * Each warning points at a read-only copy (~/.project-pm/guidelines/copies/<SHA-256>.md) of what the file held when
 * the person last spoke in that session, or later agreed to a change: never of what a stray change left, so a second
 * change in one turn points back to the same copy. The baseline keeps that copy for every file the turn has watched,
 * so the guidelines turned off and on again, or the file given up and taken back (git rm --cached, git add), still
 * point at it (T-39 QA4 2). A file the setting comes to name only during the turn gets a copy of what it held then,
 * and the warning says that is not necessarily something the person agreed to. git is no guide here: a change
 * already added or committed is what `git checkout` would bring back. A project's file is copied only while it really
 * is inside the repository (a link out of it, to a .env say, is not copied).
 *
 * What it cannot catch: a change made on purpose to get past it (running this hook by hand to take a new baseline,
 * deleting the baselines). It is a smoke alarm, not a lock.
 */
import { createHash } from 'node:crypto'
import { chmod, lstat, readFile, readdir, readlink, rm, stat, utimes } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'

import { LOOK_AGAIN_MS } from '../../hooks/projectfile'
import { NotPlainPathError, localRealpath } from './localpath'
import { ct } from './messages'
import type { ProjectRef } from './project'
import { gitPath } from './project'
import { listIn, paths, readJsonFile, readToAdd, sleep, withLock, writeAtomic } from './store'
import type { NoteUnread } from './store'

/** Larger than this, a file's bytes are not read (its size and time are compared) nor copied. */
export const MAX_GUIDELINES_BYTES = 1024 * 1024

/** How long the board lists a warning. */
export const ALERT_SHOWN_MS = 7 * 24 * 60 * 60 * 1000

/** A session's baseline unused this long is let go. */
const BASELINE_KEPT_MS = 30 * 24 * 60 * 60 * 1000

/** A copy no baseline has pointed at this long is let go: past any baseline, and any warning on the board. */
const COPY_KEPT_MS = BASELINE_KEPT_MS + ALERT_SHOWN_MS

/** How often old baselines and copies are looked for. */
const SWEEP_EVERY_MS = 24 * 60 * 60 * 1000

/** The tools after which the file is compared: every one that can write a file (the shells too). */
export const GUARDED_TOOLS: ReadonlySet<string> = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'Bash', 'PowerShell'])

/**
 * Which guidelines file is set, and by whom: the project's .project-pm.json, or the person's own config; none; or a
 * setting that could not be read (`git` did not answer whether the file is tracked, a settings file is `corrupt`, or
 * .project-pm.json is `notPlain`).
 */
export type GuidelinesSetting = { from: 'project' | 'user'; file: string } | { from: 'none' } | { from: 'unreadable'; reason: 'git' | 'corrupt' | 'notPlain' }

/** A setting that names a file. */
type FileSetting = Extract<GuidelinesSetting, { file: string }>

const isFileSetting = (setting: GuidelinesSetting): setting is FileSetting => setting.from === 'project' || setting.from === 'user'

/** Whether two settings are the same: the same file by the same source, none twice, unreadable twice. */
function isSameSetting(a: GuidelinesSetting, b: GuidelinesSetting): boolean {
  if (a.from !== b.from) return false

  return isFileSetting(a) && isFileSetting(b) ? isSamePath(a.file, b.file) : true
}

/** What the set path looked like. `real` and `link` are null where nothing could be (or was) looked up. */
type Look = {
  kind: 'file' | 'missing' | 'unplain' | 'unreadable' | 'large'
  sha256: string | null
  size: number | null
  mtime: number | null
  real: string | null
  link: string | null
}

/**
 * A file's read-only copy (null: nothing to copy) and when it was taken: `start`, when the person last spoke or
 * agreed to a change; `later`, when the turn first watched the file (the setting came to name it, or there was no
 * baseline yet), which is not necessarily something the person agreed to.
 */
type Kept = { copy: string | null; since: 'start' | 'later' }

/**
 * `look` is null when the setting names no file. `copies` holds, for every file this turn has watched (by fileKey),
 * its copy; it is set afresh only when the person speaks or agrees to a change, and never moves with a change nobody
 * agreed to. `promptAt` is when the last prompt known here came (lastPromptAt): only a prompt writes it, and one from
 * before 1.7.1, or made by a tool, has none.
 */
type Baseline = { session: string; setting: GuidelinesSetting; at: number; promptAt?: number; look: Look | null; copies: Record<string, Kept> }

/** What happened to the file, in the words the board uses; `setting` when the setting itself changed. */
export type Change = 'changed' | 'emptied' | 'deleted' | 'linked' | 'unplain' | 'unreadable'

/** A change of the file (`file`, `from`, its copy), or of the setting (`was` and `now`, and the old file's copy). */
export type GuidelinesAlert =
  | { at: number; by: string; repo: string; change: Change; file: string; from: FileSetting['from']; copy: string | null; since?: Kept['since'] }
  | { at: number; by: string; repo: string; change: 'setting'; was: GuidelinesSetting; now: GuidelinesSetting; copy?: string | null; since?: Kept['since'] }

/** A file's key in a baseline's copies: as the system compares paths. */
const fileKey = (file: string) => (process.platform === 'win32' ? file.toLowerCase() : file)

/** A copy a baseline names, if it is one of ours: ~/.project-pm/guidelines/copies/<SHA-256>.md, nothing else. */
function keptOf(kept: unknown, env: NodeJS.ProcessEnv): Kept | null {
  const { copy, since } = (kept ?? {}) as Partial<Kept>
  if (since !== 'start' && since !== 'later') return null
  if (copy === null) return { copy, since }
  if (typeof copy !== 'string') return null
  const folder = join(home(env), 'copies')

  return isSamePath(dirname(copy), folder) && /^[0-9a-f]{64}\.md$/.test(basename(copy)) ? { copy: join(folder, basename(copy)), since } : null
}

const sha256 = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex')

/** Two real paths, as the system compares them: letter case aside on Windows. */
const isSamePath = (a: string | null, b: string | null) => (a === null || b === null ? a === b : process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b)

const home = (env: NodeJS.ProcessEnv) => join(paths(env).home, 'guidelines')

function baselineFile(session: string, env: NodeJS.ProcessEnv): string {
  return join(home(env), 'sessions', `${sha256(session).slice(0, 40)}.json`)
}

/** The last setting the person spoke under in a project that could be read (rememberSetting). */
function knownFile(ref: ProjectRef, env: NodeJS.ProcessEnv): string {
  return join(home(env), 'known', `${ref.file}.json`)
}

/**
 * Keeps the project's guidelines setting as the person's prompt found it, for the lock to go by while a settings file
 * cannot be read (T-280). Written only when it changed; one that cannot be read, or kept, leaves what was kept.
 */
export async function rememberSetting(ref: ProjectRef, setting: GuidelinesSetting, env: NodeJS.ProcessEnv): Promise<void> {
  if (setting.from === 'unreadable') return
  const known = await knownSetting(ref, env)
  if (known && isSameSetting(known, setting)) return
  await writeAtomic(knownFile(ref, env), `${JSON.stringify(setting)}\n`).catch(() => {})
}

/** The setting rememberSetting kept last; null when none is known, or that cannot be read. */
export async function knownSetting(ref: ProjectRef, env: NodeJS.ProcessEnv): Promise<Exclude<GuidelinesSetting, { from: 'unreadable' }> | null> {
  const kept = await readJsonFile<{ from?: unknown; file?: unknown }>(knownFile(ref, env)).catch(() => null)
  if (kept?.from === 'none') return { from: 'none' }

  return (kept?.from === 'project' || kept?.from === 'user') && typeof kept.file === 'string' ? { from: kept.from, file: kept.file } : null
}

/** The warnings for a project, for its board. */
function alertsFile(ref: ProjectRef, env: NodeJS.ProcessEnv): string {
  return join(home(env), `${ref.file}.json`)
}

/**
 * What `file` looks like now, read only. Nothing is asked about a path that is not a plain local path, or that a link
 * on the way leads off this machine's disks from (localRealpath throws before asking).
 */
async function lookAt(file: string): Promise<{ look: Look; bytes: Buffer | null }> {
  const none = { sha256: null, size: null, mtime: null }
  let real: string | null
  try {
    real = await localRealpath(file)
  } catch (err) {
    return { look: { kind: err instanceof NotPlainPathError ? 'unplain' : 'unreadable', ...none, real: null, link: null }, bytes: null }
  }
  if (!real) return { look: { kind: 'missing', ...none, real: null, link: null }, bytes: null }
  // Every link on the way was checked above: the path itself may now be looked at, not followed.
  const self = await lstat(file).catch(() => null)
  const link = self?.isSymbolicLink() ? await readlink(file).catch(() => '?') : null
  const base = { real, link }
  try {
    const stats = await stat(real)
    if (!stats.isFile()) return { look: { kind: 'unreadable', ...none, ...base }, bytes: null }
    if (stats.size > MAX_GUIDELINES_BYTES) return { look: { kind: 'large', sha256: null, size: stats.size, mtime: stats.mtimeMs, ...base }, bytes: null }
    const bytes = await readFile(real)

    return { look: { kind: 'file', sha256: sha256(bytes), size: bytes.length, mtime: null, ...base }, bytes }
  } catch (err) {
    const kind = (err as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'unreadable'

    return { look: { kind, ...none, ...base }, bytes: null }
  }
}

/** What changed between two looks at one path, or null when nothing did. */
function changeOf(was: Look, now: Look): Change | null {
  const isSame = was.kind === now.kind && was.sha256 === now.sha256 && was.size === now.size && was.mtime === now.mtime && was.link === now.link && isSamePath(was.real, now.real)
  if (isSame) return null
  if (now.kind === 'unplain') return 'unplain'
  if (now.link !== was.link) return 'linked'
  if (now.kind === 'missing') return 'deleted'
  if (now.kind === 'unreadable') return 'unreadable'
  // The file really is somewhere else now (a folder on the way made a link). From a share or an unreadable path back
  // to a readable one (no real path before) is a change of its text.
  if (was.real !== null && !isSamePath(was.real, now.real)) return 'linked'
  if (now.size === 0) return 'emptied'

  return 'changed'
}

/**
 * A read-only copy of the guidelines, named by its SHA-256, in the person's data folder: what they can copy back by
 * hand. Never written over once there; touched when used again, so the sweep keeps it.
 */
async function keepCopy(bytes: Buffer, sha: string, env: NodeJS.ProcessEnv, now: number): Promise<string | null> {
  const copy = join(home(env), 'copies', `${sha}.md`)
  const isThere = () => stat(copy).then(() => true, () => false)
  try {
    if (await isThere()) {
      await utimes(copy, now / 1000, now / 1000).catch(() => {})

      return copy
    }
    await writeAtomic(copy, bytes)
    await chmod(copy, 0o400)

    return copy
  } catch {
    // Another session wrote the same copy at the same moment, or the folder cannot be written: it is there or it is not.
    return (await isThere()) ? copy : null
  }
}

/** Whether `real` is inside the repository's folder as it really is, and not in .git. */
async function isInRepo(real: string, repo: string): Promise<boolean> {
  const where = await localRealpath(repo).catch(() => null)
  if (!where) return false
  const rel = relative(where, real)
  const first = (rel.split(/[\\/]/)[0] ?? '').toLowerCase()

  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel) && first !== '.git'
}

/** What a file's copy is: the person's own file always; a project's only while it really is in the repository. */
async function copyOf(setting: GuidelinesSetting, seen: Awaited<ReturnType<typeof lookAt>> | null, ref: ProjectRef, env: NodeJS.ProcessEnv, now: number): Promise<string | null> {
  if (!seen?.bytes || !seen.look.sha256 || !seen.look.real || !isFileSetting(setting)) return null
  if (setting.from === 'project' && !(await isInRepo(seen.look.real, ref.path))) return null

  return keepCopy(seen.bytes, seen.look.sha256, env, now)
}

/** Once a day: baselines no session has used in a month (the sessions are long gone), and copies none points at. */
async function sweep(env: NodeJS.ProcessEnv, now: number): Promise<void> {
  const mark = join(home(env), 'sessions', '.swept')
  const last = await stat(mark).then(s => s.mtimeMs, () => 0)
  if (now - last < SWEEP_EVERY_MS && last <= now) return
  await writeAtomic(mark, `${now}\n`)
  await utimes(mark, now / 1000, now / 1000).catch(() => {})
  for (const [folder, keep] of [[join(home(env), 'sessions'), BASELINE_KEPT_MS], [join(home(env), 'copies'), COPY_KEPT_MS]] as const) {
    for (const name of await readdir(folder).catch(() => [] as string[])) {
      if (!/\.(json|md)$/.test(name)) continue
      const at = await stat(join(folder, name)).then(s => s.mtimeMs, () => now)
      if (now - at > keep) await rm(join(folder, name), { force: true })
    }
  }
}

/**
 * Looks at the guidelines for `session` (the actor id). `isStart`: the person has just spoken, so the setting and the
 * file as they are now are what the session's turn starts from; nothing is judged. Otherwise they are compared with
 * the session's baseline, which then moves on: a setting changed since (none set, another file, the project's file
 * given up for the person's own, one that cannot be read) is a change of its own, and the new file is not compared
 * with the old one; the same file is compared with how it looked. A change the person did not agree to this turn
 * (`isAsked` false) becomes a warning on the project's board, and is returned. No baseline yet: nothing to judge.
 * Nothing here writes, renames or deletes the guidelines file. `isUnlisted`: the board's list could not take the
 * warning in, so the baseline stays where it was: the next look finds the change again, and lists it then (T-120).
 * The same where the baseline's own lock cannot be had (a full disk, a folder this account may not write to): the two
 * are compared without it, and nothing at all is written.
 */
export async function watchGuidelines(ref: ProjectRef, session: string, setting: GuidelinesSetting, isStart: boolean, isAsked: boolean, env: NodeJS.ProcessEnv, now: number): Promise<(GuidelinesAlert & { isUnlisted?: true }) | null> {
  const file = baselineFile(session, env)
  const judge = async (isLocked: boolean): Promise<(GuidelinesAlert & { isUnlisted?: true }) | null> => {
    const kept = isStart ? null : await readJsonFile<Baseline>(file).catch((err: Error) => (err.cause ? 'shut' : null))
    // One that cannot be opened now may be sound: left as it is, with the last prompt's time in it, for the next look.
    if (kept === 'shut') return null
    // A baseline from before the setting was kept in it (or another session's, were two ids to share a hash) is none.
    const was = kept && kept.session === session && kept.setting && typeof kept.setting.from === 'string' ? kept : null
    const seen = isFileSetting(setting) ? await lookAt(setting.file) : null
    const look = seen?.look ?? null
    const isSame = !!was && isSameSetting(was.setting, setting)
    const change = isSame && was.look && look ? changeOf(was.look, look) : null
    if (isSame && !change) return null
    // The copies move on only with what the person let stand: their word, or their agreement, sets them afresh. A
    // stray change keeps them; a file the turn had not watched yet gets one of what it holds now, marked as later.
    const copies: Record<string, Kept> = {}
    if (was && !isAsked) {
      for (const [key, kept] of Object.entries(was.copies ?? {})) {
        const ok = keptOf(kept, env)
        if (ok) copies[key] = ok
      }
    }
    if (isLocked && isFileSetting(setting) && !copies[fileKey(setting.file)]) {
      copies[fileKey(setting.file)] = { copy: await copyOf(setting, seen, ref, env, now), since: isStart || isAsked ? 'start' : 'later' }
    }
    const next: Baseline = { session, setting, at: now, promptAt: isStart ? now : kept?.promptAt, look, copies }
    const warning = (): GuidelinesAlert | null => {
      if (!was || isAsked) return null
      if (!isSame) {
        const old = isFileSetting(was.setting) ? copies[fileKey(was.setting.file)] : undefined

        return { at: now, by: session, repo: ref.path, change: 'setting', was: was.setting, now: setting, copy: old?.copy ?? null, since: old?.since }
      }
      if (!change || !isFileSetting(setting)) return null
      const mine = copies[fileKey(setting.file)]

      return { at: now, by: session, repo: ref.path, change, file: setting.file, from: setting.from, copy: mine?.copy ?? null, since: mine?.since }
    }
    const found = warning()
    if (!isLocked) return found && { ...found, isUnlisted: true }
    if (found) {
      try {
        await listAlert(ref, found, was!.at, env)
      } catch {
        return { ...found, isUnlisted: true }
      }
    }
    await writeAtomic(file, `${JSON.stringify(next, null, 2)}\n`).catch((err: unknown) => {
      // Listed already: it is told too, and the next look finds the change again.
      if (!found) throw err
    })

    return found
  }
  let isLocked = false
  const alert = await withLock(file, () => {
    isLocked = true

    return judge(true)
  }).catch((err: unknown) => {
    // Refused before it was held: told all the same, with no further wait. The person speaking has nothing judged.
    if (isLocked || isStart) throw err

    return judge(false)
  })
  if (isStart) await sweep(env, now).catch(() => {})
  if (!alert) return null
  // The copy a warning names is in use for as long as the board shows it: touched, so the sweep keeps it.
  if (isLocked && alert.copy) await utimes(alert.copy, now / 1000, now / 1000).catch(() => {})

  return alert
}

/**
 * Adds a warning to the project's list, for its board. The same one from this session since its baseline was taken
 * (`since`) makes way for it: the baseline could not move on after that one was listed (T-120).
 */
async function listAlert(ref: ProjectRef, alert: GuidelinesAlert, since: number, env: NodeJS.ProcessEnv): Promise<void> {
  const list = alertsFile(ref, env)
  const words = (one: GuidelinesAlert) => JSON.stringify({ ...one, at: 0 })
  await withLock(list, async () => {
    const kept = (await readToAdd<{ alerts?: GuidelinesAlert[] }>(list, 'alerts')) ?? {}
    const others = (kept.alerts ?? []).filter(one => !(!!one && one.at > since && words(one) === words(alert)))
    await writeAtomic(list, `${JSON.stringify({ alerts: [...others, alert].slice(-10) }, null, 2)}\n`)
  })
}

/**
 * Notes that a prompt came to `session` at `now`, whoever sent it, for one its own record could not take in (T-118).
 * A file that cannot be opened may be sound: it is looked at again for half a second, then left as it is, with a
 * StoreError (T-120). The person's own words start a new baseline all the same (watchGuidelines), this mark included.
 */
export async function markPrompt(session: string, env: NodeJS.ProcessEnv, now: number): Promise<void> {
  const file = baselineFile(session, env)
  const look = (waits: readonly number[]): Promise<Baseline | null> =>
    readJsonFile<Baseline>(file).catch(async (err: Error) => {
      if (!err.cause) return null
      if (!waits.length) throw err
      await sleep(waits[0]!)

      return look(waits.slice(1))
    })
  await withLock(file, async () => {
    const kept = await look(LOOK_AGAIN_MS)
    await writeAtomic(file, `${JSON.stringify({ ...kept, session, promptAt: now }, null, 2)}\n`)
  })
}

/** When the last prompt known here came to `session`: 0 when none is known, or that cannot be read. */
export async function lastPromptAt(session: string, env: NodeJS.ProcessEnv): Promise<number> {
  return readJsonFile<Baseline>(baselineFile(session, env)).then(kept => kept?.promptAt ?? 0, () => 0)
}

/** The warnings of the last week, for the board's attention section. `note` is told where their list cannot be read (T-122). */
export async function guidelinesAlerts(ref: ProjectRef, env: NodeJS.ProcessEnv, now: number, note?: NoteUnread): Promise<GuidelinesAlert[]> {
  const kept = await listIn<GuidelinesAlert>(alertsFile(ref, env), 'alerts', note)
  const isAlert = (a: GuidelinesAlert) =>
    typeof a?.at === 'number' && typeof a.by === 'string' && typeof a.repo === 'string' && (a.change === 'setting' ? !!a.was?.from && !!a.now?.from : typeof a.file === 'string')

  return kept.filter(a => isAlert(a) && now - a.at < ALERT_SHOWN_MS)
}

/**
 * The characters a name may have to be put into a command the person or the model might run: none that PowerShell or
 * a POSIX shell reads inside double quotes ($ ` " \), ends a command with (; & |), or groups with ( ). A repository
 * chooses its file names, so `$(Start-Process calc).md` is one (T-39 QA4 1).
 */
const PLAIN_NAME = /^[A-Za-z0-9._/ -]+$/

/** Where to see a project's file in git: a command to run only for a plain name, else the words alone. */
function historyOf(repo: string, file: string): string {
  // As git names it: on Linux and macOS a backslash stays in the name, which then is not plain (T-39 QA6).
  const rel = gitPath(repo, file)

  return PLAIN_NAME.test(rel) && !rel.startsWith('-') ? ct('guidelines.fix.history', { repo, rel }) : ct('guidelines.fix.historyPlain')
}

/** A setting in plain words. */
function settingWords(setting: GuidelinesSetting): string {
  if (isFileSetting(setting)) return ct(setting.from === 'project' ? 'guidelines.setting.project' : 'guidelines.setting.user', { file: setting.file })
  if (setting.from === 'none') return ct('guidelines.setting.none')
  const reason = setting.reason === 'git' ? 'guidelines.reason.git' : setting.reason === 'notPlain' ? 'guidelines.reason.notPlain' : 'guidelines.reason.corrupt'

  return ct('guidelines.setting.unreadable', { reason: ct(reason) })
}

/**
 * A warning in plain words, for the model, or with `when` for the board: what happened, and how the person can see
 * or undo it themselves.
 */
/**
 * `who` names the session that noticed it: by its id for the model, by its name for people (T-43). One the board does
 * not list (`isUnlisted`) does not say that it does (T-120).
 */
export function alertText(alert: GuidelinesAlert & { isUnlisted?: true }, when?: string, who: (id: string) => string = id => id): string {
  if (alert.change === 'setting') {
    const old = isFileSetting(alert.was) ? alert.was.file : ''
    const copy = alert.copy ? ct(alert.since === 'later' ? 'guidelines.fix.settingCopyLater' : 'guidelines.fix.settingCopy', { copy: alert.copy, file: old }) : ''
    const fix = ct('guidelines.fix.setting', { repo: alert.repo }) + copy
    const words = { was: settingWords(alert.was), now: settingWords(alert.now), fix }

    return when === undefined ? ct(alert.isUnlisted ? 'guidelines.settingAlertUnlisted' : 'guidelines.settingAlert', words) : ct('board.guidelinesSettingAlert', { ...words, when, by: who(alert.by) })
  }
  // The copy from when the person last let the file stand; for a project's file, also where to see its history in git.
  let fix = alert.copy ? ct(alert.since === 'later' ? 'guidelines.fix.copyLater' : 'guidelines.fix.copy', { copy: alert.copy, file: alert.file }) : ct('guidelines.fix.noCopy')
  // Each language's sentence carries its own spacing (the English one starts with a space).
  if (alert.from === 'project') fix += historyOf(alert.repo, alert.file)
  const words = { file: alert.file, what: ct(`guidelines.what.${alert.change}`), fix }

  return when === undefined ? ct(alert.isUnlisted ? 'guidelines.alertUnlisted' : 'guidelines.alert', words) : ct('board.guidelinesAlert', { ...words, when, by: who(alert.by) })
}
