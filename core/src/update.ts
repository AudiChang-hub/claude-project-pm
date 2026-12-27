/**
 * `project-pm update` (docs/design/v1-core.md 5.5, T-125): what the desktop mod runs when the person has turned on
 * automatic updates, and first of all when they press Update (T-137). It is init --yes over an older core's setup, and
 * only where nobody has to be asked:
 *
 * - the project is set up already, by an older core than this program (never a new project, never an older version);
 * - nobody is at work in it that the core can see: Claude Code in a terminal, by its own record. The desktop app's
 *   sessions are the mod's to ask about, right before it runs this. A record that cannot be read counts as at work;
 * - every setting it would change is one the person agreed to for this project: the install log has it (only their own
 *   press or init --yes puts it there), and it still stands as init left it. Anything else is named, nothing is changed.
 *
 * One at a time on this computer (underInstallLock), so of several windows one applies it and the others find it done.
 * One that fails is put back by init itself (T-74).
 */
import { readdir } from 'node:fs/promises'
import { basename, dirname, join, relative } from 'node:path'

import { isOlderVersion } from '../../hooks/coreversion'
import { GONE_MS, QUIET_MS, isActorAtWork } from '../../hooks/sessions'
import { isOfProject } from './actors'
import type { Change, Done, InstallEnv, InstallLog } from './install'
import { BusyInstallError, HOOK_EVENTS, MCP_COPY, SH_START, START, blockText, describe, hookEdits, hookEventsIn, init, installedVersion, isCheckOf, lookedInto, mcpChanges, mcpEdits, mcpNow, planInstall, readLog, textOf, underInstallLock } from './install'
import { ct } from './messages'
import type { ProjectRef } from './project'
import { closedAtMissing, loadActors, paths, readJsonFile } from './store'
import type { Actor } from './types'
import { VERSION } from './version'

export { GONE_MS, QUIET_MS }

export type UpdateResult = {
  /**
   * updated; current (this version or a newer one is set up already); notSetUp; busy (someone is at work, or another
   * update is under way: ask again later; with `notes`, a record nobody can read is all there is, and may stay so);
   * ask (the person has to agree first); failed (put back, `lines` say why).
   */
  state: 'updated' | 'current' | 'notSetUp' | 'busy' | 'ask' | 'failed'
  from: string | null
  version: string
  lines: string[]
  notes: string[]
  /** `busy` for another init, update or uninstall alone: what the person would be asked about was not looked at (T-137). */
  isLocked?: true
}

/** The session records that are sound JSON and name no session (`{}`, say): loadActors leaves them out without a word, and whose they are, or what runs in it, cannot be told. */
async function namelessRecords(env: NodeJS.ProcessEnv): Promise<string[]> {
  const dir = paths(env).actors
  const files = (await readdir(dir).catch(() => [])).filter(name => name.endsWith('.json')).map(name => join(dir, name))
  const isNamed = async (file: string) => {
    // One that cannot be read is loadActors' to say; one that is gone by now is none.
    const one = await readJsonFile<Partial<Actor>>(file).catch(() => null)

    return one === null || typeof one.id === 'string'
  }
  const nameless: string[] = []
  for (const file of files) if (!(await isNamed(file))) nameless.push(file)

  return nameless
}

/** Why it cannot be told who is at work: the session records that cannot be read, or name no session. */
const unsure = async (env: NodeJS.ProcessEnv, errors: string[]) => [...errors, ...(await namelessRecords(env))]

/** Who is at work in the project, as the core's own records say, in words; none when it is idle. */
export async function atWork(ref: ProjectRef, env: NodeJS.ProcessEnv, now: number): Promise<string[]> {
  const { actors, errors } = await loadActors(env)
  const lines = (await unsure(env, errors)).map(reason => ct('update.unsure', { reason }))
  for (const actor of actors) if (isOfProject(actor, ref) && isActorAtWork(actor, now)) lines.push(ct('update.atWork', { title: actor.title || actor.id }))

  return lines
}

/** The settings that start the program: one init leaves out would keep the older one, and the update would never be over. */
const STARTS = ['mcp', 'hooks', 'alias']

/**
 * What the person has to agree to before this version is set up, in words; none when they agreed to all of it. Agreed is
 * what the log holds for this project (or for the whole computer), at the same place, and what is still there: a
 * setting someone took out, or one someone changed, is not put back or written over without asking. Changed is what is
 * neither as the log says it was set up, nor as this version would write it. The notes say which of what was changed is
 * copied to the backups before it is written over, and where that is (T-137).
 */
async function toAgree(ref: ProjectRef, ie: InstallEnv, log: InstallLog): Promise<{ asks: string[]; notes: string[] }> {
  const { changes, notes, command } = await planInstall(ref, ie, { ci: false })
  const asks: string[] = []
  const kept: string[] = []
  const agreed = <K extends Done['kind']>(kind: K, isIt: (e: Done & { kind: K }) => boolean) => log.entries.find((e): e is Done & { kind: K } => e.kind === kind && (!e.project || e.project === ref.key) && isIt(e as Done & { kind: K }))
  const isSame = (a: string, b: string) => relative(a, b) === ''
  const why = async (change: Change): Promise<string | null> => {
    if ('link' in change && change.link?.isOutside) return ct('update.askLink')
    switch (change.kind) {
      case 'copy':
        return agreed('copy', e => isSame(dirname(e.file), dirname(change.file))) ? null : ct('update.askNew')
      case 'mcp': {
        const old = agreed('mcp', () => true)
        if (!old) return ct('update.askNew')
        const now = await mcpNow(ie, ref.path)
        if ('unread' in now) return ct('update.askUnread', { reason: now.unread })
        const { entry } = now
        if (!entry) return ct('update.askGone')
        const edits = mcpChanges(entry, ie, log, old.command)
        if (!edits.length || !mcpEdits(entry, change.command).length) return null
        kept.push(MCP_COPY)

        return ct('update.askChanged', { what: edits.join(', ') })
      }
      case 'hooks': {
        const old = agreed('hooks', e => isSame(e.file, change.file))
        if (!old) return ct('update.askNew')
        const text = await textOf(change.file)
        const there = hookEventsIn(change.file, text, command)
        const missing = Object.keys(HOOK_EVENTS).filter(event => !there.includes(event))
        const edits = hookEdits(change.file, text, [old.command, change.command])
        if (edits.length) kept.push(basename(change.file))
        const reasons = [...(missing.length ? [ct('update.askEvents', { events: missing.join(', ') })] : []), ...(edits.length ? [ct('update.askChanged', { what: edits.join('; ') })] : [])]

        return reasons.join(' / ') || null
      }
      case 'text': {
        const old = agreed('text', e => isSame(e.file, change.file))
        if (!old) return ct('update.askNew')
        const now = blockText((await textOf(change.file)) ?? '')
        if (now === null) return ct('update.askGone')

        if (now === old.block || now === change.block) return null
        kept.push(basename(change.file))

        return ct('update.askEdited')
      }
      case 'whole':
        if (!agreed('whole', e => isSame(e.file, change.file))) return ct('update.askNew')

        return (await lookedInto(change.file))?.includes(START) ? null : ct('update.askGone')
      case 'prepush': {
        // Several projects may share a hooks folder (core.hooksPath), and init keeps one record of the file: that of the
        // project set up last. Whichever it names, what is there was agreed to (T-137).
        const olds = log.entries.flatMap(e => (e.kind === 'prepush' && isSame(e.file, change.file) ? [e.command] : []))
        if (!olds.length) return ct('update.askNew')
        const now = await lookedInto(change.file)
        if (!now?.includes(SH_START)) return ct('update.askGone')

        return isCheckOf(now, [...olds, change.command]) ? null : ct('update.askChanged', { what: ct('update.checkLine') })
      }
      case 'alias': {
        const old = agreed('alias', e => e.repo === change.repo)
        if (!old) return ct('update.askNew')
        const now = await ie.run(['git', 'config', '--local', '--get', 'alias.pm'], change.repo)

        return now === old.value || now === change.value ? null : ct(now === null ? 'update.askGone' : 'update.askEdited')
      }
      case 'retire':
        return ct('update.askNew')
    }
  }
  const line = (change: Change, reason: string) => ct('update.ask', { what: describe(change).split('\n')[0]!.replace(/^• /, ''), why: reason })
  for (const change of changes) {
    const reason = await why(change)
    if (reason) asks.push(line(change, reason))
  }
  for (const old of log.entries) {
    if (STARTS.includes(old.kind) && (!old.project || old.project === ref.key) && !changes.some(change => change.kind === old.kind)) asks.push(line(old, ct('update.askLeft')))
  }
  const missing = await closedAtMissing(ref, ie.env)
  if (missing) asks.push(ct('init.fillClosedAt', { items: missing, backups: `${basename(paths(ie.env).home)}/backups` }).replace(/^• /, ''))

  if (kept.length) notes.push(ct('update.keptFirst', { what: kept.join(', '), backups: join(paths(ie.env).home, 'backups') }))

  return { asks, notes }
}

/** Brings a project an older core set up to this version, where nobody has to be asked. Never throws: what stops it is in `lines`. */
export async function update(ref: ProjectRef, ie: InstallEnv): Promise<UpdateResult> {
  let from: string | null = null
  // That the desktop mod uses the core is so on every computer that has it, which is where this runs: no news.
  const as = (state: UpdateResult['state'], lines: string[] = [], notes: string[] = []): UpdateResult => ({ state, from, version: VERSION, lines, notes: notes.filter(note => note !== ct('init.modOnCore')) })
  // Looked at before the lock too: a project nobody set up gets no file of ours, not even for a moment.
  const standing = async (): Promise<{ log: InstallLog } | UpdateResult> => {
    const log = await readLog(ie.env)
    if (!log.entries.some(e => e.project === ref.key)) return as('notSetUp')
    from = await installedVersion(ref, ie, log)

    return from && isOlderVersion(from, VERSION) ? { log } : as('current')
  }
  try {
    const first = await standing()
    if ('state' in first) return first

    return await underInstallLock(ie.env, async () => {
      // Again, now that nobody else changes it: another window may have done it meanwhile.
      const now = await standing()
      if ('state' in now) return now
      const { asks, notes } = await toAgree(ref, ie, now.log)
      if (asks.length) return as('ask', asks, notes)
      // The last thing looked at before anything is changed.
      const working = await atWork(ref, ie.env, ie.now)
      // A record that cannot be read may stay so for good: what to do about it is said too, as a note where nothing else
      // holds it up, and the mod asks less often. Someone at work besides is done sooner: it asks as often as ever.
      if (working.length) {
        const unread = (await unsure(ie.env, (await loadActors(ie.env)).errors)).length
        const how = unread ? [ct('update.unsureHow')] : []

        return working.length > unread ? as('busy', [...working, ...how]) : as('busy', working, how)
      }
      const out = await init(ref, ie, { yes: true, ci: false }, () => undefined)

      return out.failed.length ? as('failed', out.failed, out.notes) : as('updated', [], out.notes)
    })
  } catch (err) {
    const why = [err instanceof Error ? err.message : String(err)]

    return err instanceof BusyInstallError ? { ...as('busy', why), isLocked: true } : as('failed', why)
  }
}
