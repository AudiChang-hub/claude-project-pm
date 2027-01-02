// What the PM does: who this session is, reading the other sessions, the
// files each session and project keep, claiming a project, and the PM's tools.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, McpToolResult } from 'claude-code'

import type { AgentRecord, CiCheck, HeldOwner, KeyState, LastWord, LedgerItem, LostCheck, Me, ProjectFile, ProjectTrouble, PushCheck, Scope, Session, Sessions, Track } from '../types'
import {
  AGENTS_KEPT,
  READ_ONLY_TYPES,
  agentBlocker,
  agentMarkRefusal,
  agentName,
  agentOfRecipient,
  agentToMark,
  commitOfLine,
  firstLine,
  formerAgentBlocker,
  isReadFromWorktree,
  isSettledAgent,
  itemOf,
  markedAgents,
  noticeOfCall,
  keptReply,
  noticesOf,
  resumedAgent,
  settledAgentState,
  shortNotices,
  stateOf,
  withMark,
} from './agents'
import type { Notice as AgentNotice } from './agents'
import {
  HELD_MS,
  QUOTE,
  boardText,
  betterCi,
  ciTargets,
  ciVerdict,
  ciWords,
  clip,
  deliveryText,
  emptyProject,
  errorEndOf,
  goneBlocker,
  goneOwnerOf,
  goneSessionOf,
  groupProjects,
  hasDelivered,
  hasReport,
  heldKey,
  heldStatusOf,
  isBehind,
  isCiPending,
  isEndUnread,
  isErrorReply,
  isHandedOff,
  isPushedContent,
  isScratch,
  itemCode,
  keyFile,
  keyStateOf,
  latestWords,
  leftOf,
  ledgerRow,
  limitOf,
  updatedFields,
  ledgerText,
  liveTracks,
  needsTranscript,
  quoteOf,
  settledAt,
  closeTimeOf,
  closedAt,
  openSteps,
  openWhy,
  ownCommitOf,
  ownSessionOf,
  parseLastWord,
  parseSessions,
  ownFolder,
  projectKey,
  projectName,
  projectPath,
  reportOf,
  sessionName,
  shortId,
  openQuestionOf,
  statusOf,
  undeliveredOf,
  withOrigin,
} from './sessions'
import { cosmosAfter } from './galaxy'
import { isAgentId, isSameId, qaKeptText, qaUpdate } from './qa'
import { modelOfResult, nextRoundLine } from './lean'
import { CoreRefusal, callCore, coreHome, hasCore, mergedProject, trackWithReport } from './core'
import { LOOK_AGAIN_MS, allKeptNames, blockedBy, blockedText, damagedName, isTrack, keptNames, modStepsLost, projectIn, stepsLost } from './projectfile'
import type { Copy } from './projectfile'
import { checkSetup } from './setup'
import type { CoreActor } from './core'
import type { CiRun, GoneOwner, Project, Status } from './sessions'
import { withAnswer } from '../core/src/question'
import { t } from './messages'
import { say, unsay } from './notice'
import { getThresholds } from './context'
import { findRepo, isRepoKnown, repoIs } from './repo'
import { isOnRemote, newerTips } from './trybranch'
import { noteListAsked, readTurns } from './turns'
import { gitMissing, mayTakeOver, namePm, pmName, unnameIfReplaced, unnamePm } from './pmrole'

// The engine reads each module's state refs from its own source: these name the same values as the other modules'.
const me = atom({ plugin: 'project-pm', key: 'me' } as const, null as Me | null)
const sessions = atom({ plugin: 'project-pm', key: 'sessions' } as const, { list: [], fetchedAt: 0, error: null } as Sessions)
const tracks = atom({ plugin: 'project-pm', key: 'tracks' } as const, {} as Record<string, Track>)
const lastWords = atom({ plugin: 'project-pm', key: 'lastWords' } as const, {} as Record<string, LastWord>)
const ciChecks = atom({ plugin: 'project-pm', key: 'ciChecks' } as const, {} as Record<string, CiCheck>)
const pushChecks = atom({ plugin: 'project-pm', key: 'pushChecks' } as const, {} as Record<string, PushCheck>)
const projects = atom({ plugin: 'project-pm', key: 'projects' } as const, {} as Record<string, ProjectFile>)
const troubles = atom({ plugin: 'project-pm', key: 'troubles' } as const, {} as Record<string, ProjectTrouble>)
const lostChecks = atom({ plugin: 'project-pm', key: 'lostChecks' } as const, {} as Record<string, LostCheck>)
const confirm = atom({ plugin: 'project-pm', key: 'confirm' } as const, null as string | null)
const busy = atom({ plugin: 'project-pm', key: 'busy' } as const, null as string | null)
const isBandHidden = atom({ plugin: 'project-pm', key: 'isBandHidden' } as const, false)
const scope = atom({ plugin: 'project-pm', key: 'scope' } as const, 'project' as Scope)
const agents = atom({ plugin: 'project-pm', key: 'agents' } as const, [] as AgentRecord[])
const isAgentsUnsure = atom({ plugin: 'project-pm', key: 'isAgentsUnsure' } as const, false)
const heldOwners = atom({ plugin: 'project-pm', key: 'heldOwners' } as const, {} as Record<string, HeldOwner>)
const liveContext = atom({ plugin: 'project-pm', key: 'liveContext' } as const, {} as Record<string, { tokens: number; at: number }>)
const goneOwners = atom({ plugin: 'project-pm', key: 'goneOwners' } as const, {} as Record<string, GoneOwner>)

export const MGMT = 'ccd_session_mgmt'
export const STARTER = 'ccd_session'
/** The desktop app's server that shows a chat beside this one. */
const WINDOWS = 'ccd_window'
export const PANE = 'project-pm'
export const POLL_MS = 30_000
export const STUCK_MS = 20_000
export const WORDS_PER_ROUND = 8
/** GitHub lookups per refresh, and how long each command may take: the board waits on them. */
export const CI_CHECKS_PER_ROUND = 3
export const GIT_TIMEOUT_MS = 4_000
export const GH_TIMEOUT_MS = 8_000
/**
 * How soon an answer is asked again: a pass stands, a failure may be re-run, a running CI moves on. Unknown (no run
 * GitHub knows of, no gh, no network) seldom changes by the minute: asked every minute, it cost a `gh` or three each
 * time for as long as the words stood.
 */
const CI_RECHECK_MS: Record<CiCheck['state'], number> = { success: Infinity, failure: 5 * 60_000, pending: 60_000, unknown: 10 * 60_000 }
/** Put in a new PM session's brief: the session that reads it claims its project. */
export const CLAIM = '[project-pm:claim]'
export const BOARD_TOOL = 'mcp__project-pm__board'
export const LEDGER_TOOL = 'mcp__project-pm__ledger'

export function textOf(result: McpToolResult): string {
  return result.content
    .map(block => (block.type === 'text' && typeof block.text === 'string' ? block.text : ''))
    .join('\n')
    .trim()
}

export function reason(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

// ── Files: one per session (written by that session alone) and one per project ──

export async function dataDir($: EngineInterface): Promise<string> {
  const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? '.'

  return `${home.replace(/\\/g, '/')}/.claude/project-pm`
}

export async function readJson<T>($: EngineInterface, path: string): Promise<T | null> {
  try {
    if (!(await $.fs.exists(path))) return null

    return JSON.parse(await $.fs.read(path)) as T
  } catch {
    return null
  }
}

/** A file's mtime, 0 when it cannot be told. */
async function mtimeOf($: EngineInterface, path: string): Promise<number> {
  try {
    return (await $.fs.stat(path)).mtimeMs
  } catch {
    return 0
  }
}

/** The text of each file found damaged, so that it is not looked at again and again while it stays as it is. */
const foundDamaged = new Map<string, string>()

/**
 * One copy of a project (T-113). One that does not read, or holds no project, is looked at again a few times before it
 * is called so: this mod's writes are not made in one step (saveProject), so another session may be in the middle of one.
 * `isIts` says whether what it holds is what the file is for.
 */
export async function readCopy($: EngineInterface, path: string, isIts: (file: object) => boolean = () => true): Promise<Copy> {
  for (let look = 0; ; look++) {
    const isLast = look === LOOK_AGAIN_MS.length
    try {
      if (!(await $.fs.exists(path))) return { state: 'none' }
      const text = await $.fs.read(path)
      const found = projectIn(text)
      if ('value' in found && isIts(found.value)) {
        foundDamaged.delete(path)

        return { state: 'sound', file: found.value }
      }
      if (isLast || foundDamaged.get(path) === text) {
        foundDamaged.set(path, text)

        return { state: 'damaged', text }
      }
    } catch (err) {
      if (isLast) return { state: 'closed', reason: reason(err) }
    }
    await $.clock.sleep(LOOK_AGAIN_MS[look]!)
  }
}

/** A project's two copies: the core's (~/.project-pm) and the mod's own (~/.claude/project-pm). */
async function copiesOf($: EngineInterface, key: string) {
  const name = `${keyFile(key)}.json`
  const mods = { path: `${await dataDir($)}/projects/${name}`, copy: { state: 'none' } as Copy }
  const core = { path: `${await coreHome($)}/projects/${name}`, copy: { state: 'none' } as Copy }
  mods.copy = await readCopy($, mods.path)
  core.copy = await readCopy($, core.path)

  return { core, mods, blocked: blockedBy(core, mods) }
}

/**
 * Keeps what is wrong with a project's files for the band and the pane to say. `kept`: the damaged ones put aside in
 * the last week, where the caller looked for them; else those known stay.
 */
async function noteTrouble($: EngineInterface, key: string, found: Awaited<ReturnType<typeof copiesOf>>, kept?: ProjectTrouble['damaged']) {
  const { core, mods, blocked } = found
  const before = (await read($, troubles))[key]
  const inPlace = blocked ? [] : [{ one: core, used: mods, isMods: false }, { one: mods, used: core, isMods: true }].filter(({ one }) => one.copy.state === 'damaged').map(({ one, used, isMods }) => ({ file: one.path, used: used.path, kept: null, isMods }))
  const damaged = [...(kept ?? (before?.damaged ?? []).filter(one => one.kept !== null)), ...inPlace]
  const now = blocked || damaged.length ? { blocked, damaged } : undefined
  // A project that can no longer be read is said, also where the band was put away before.
  if (blocked && !before?.blocked) await update($, isBandHidden, () => false)
  if (sameJson(before, now)) return
  await update($, troubles, all => {
    const { [key]: _was, ...rest } = all

    return now ? { ...rest, [key]: now } : rest
  })
}

/**
 * The project as both its copies hold it: the core's (~/.project-pm, where the ledger lives since v1.1) and the mod's
 * own (~/.claude/project-pm, which the core writes back and v1.0 still reads), merged as the core merges them (E2).
 * Without the core, the mod's copy alone, as before. One damaged copy beside a sound one is passed over. `blocked`
 * (T-113): neither gives anything to go on with, and why, in words: nothing may be written then, and `project` is only
 * what this session last read of it, or an empty one, to draw.
 */
export async function openProject($: EngineInterface, key: string, name: string, path: string, kept?: ProjectTrouble['damaged']): Promise<{ project: ProjectFile; blocked: string | null }> {
  const found = await copiesOf($, key)
  const { core, mods, blocked } = found
  await noteTrouble($, key, found, kept)
  const base = emptyProject(key, name, path)
  if (blocked) return { project: (await read($, projects))[key] ?? base, blocked: blockedText(name, blocked) }
  const [own, theirs] = [core, mods].map(one => (one.copy.state === 'sound' ? (one.copy.file as ProjectFile) : null)) as [ProjectFile | null, ProjectFile | null]
  const isLegacyNewer = !!own && !!theirs && (await mtimeOf($, mods.path)) > (await mtimeOf($, core.path))

  return { project: mergedProject(base, own, theirs, isLegacyNewer), blocked: null }
}

/** The name each file's damaged text is being put aside under, until its copy is confirmed. */
const asides = new Map<string, { text: string; aside: string }>()

/**
 * Keeps a damaged file's text under a name of its own beside it, and says which: only then may the file be written
 * over. The engine has no rename, so it is copied and read back; it throws when that does not hold the same, and the
 * next try for the same text goes to the same name: tries that fail leave one file, not one each. Once it holds, the
 * name is let go: the same text damaged again later (an empty file, say) is another time's, with a notice of its own.
 */
async function keepAside($: EngineInterface, file: string, text: string): Promise<string> {
  const now = await $.clock.now()
  const known = asides.get(file)
  const aside = known?.text === text ? known.aside : damagedName(file, now, Math.floor(Math.random() * 0x1000000).toString(16).padStart(6, '0'))
  asides.set(file, { text, aside })
  await $.fs.write(aside, text)
  if ((await $.fs.read(aside)) !== text) throw new Error(aside)
  asides.delete(file)

  return aside
}

/**
 * Writes the mod's copy of a project; null, or why nothing was written, in words for the person (T-113). The file is
 * looked at once more first: nothing is written while the project cannot be read, and a damaged copy (the core's stands
 * in for it) is kept under a name of its own before this one takes its place. The engine this mod is tested with has no
 * rename and writes over a file in place, so it is copied there, read back, and only then written over; and a session
 * that reads a file while it is being written looks again (readCopy).
 *
 * The one gate for the PM on the mod's side (T-252): the PM written is the one the files name now, whatever `project`
 * says, unless `pm` is given; and then another PM is replaced only where `pm.from` names it. The core's: changeProject.
 */
export async function saveProject($: EngineInterface, given: ProjectFile, pm?: { from: string | null | undefined }): Promise<string | null> {
  const { project: now } = await openProject($, given.key, given.name, given.path)
  const isOther = !!now.pmId && now.pmId !== given.pmId && now.pmId !== pm?.from && !isSelf(now.pmId, await read($, me))
  if (pm && isOther) return t('claim.kept', { project: given.name, pm: await pmName($, now.pmId!) })
  const project = pm ? given : { ...given, pmId: now.pmId, isDismissed: now.pmId ? now.isDismissed : given.isDismissed }
  const found = await copiesOf($, project.key)
  const { mods, blocked } = found
  if (blocked) {
    await noteTrouble($, project.key, found)

    return blockedText(project.name, blocked)
  }
  // The core's copy stands, but this one may hold what the core never got.
  if (mods.copy.state === 'closed') return blockedText(project.name, { why: 'closed', file: mods.path, reason: mods.copy.reason })
  if (mods.copy.state === 'damaged') {
    let aside: string
    try {
      aside = await keepAside($, mods.path, mods.copy.text)
    } catch (err) {
      return t('data.cannotKeep', { file: mods.path, reason: reason(err) })
    }
    const kept = { file: mods.path, used: found.core.path, kept: aside, isMods: true }
    await update($, troubles, all => ({ ...all, [project.key]: { blocked: null, damaged: [...(all[project.key]?.damaged ?? []).filter(one => one.kept !== null || !one.isMods), kept] } }))
  }
  await $.fs.write(mods.path, JSON.stringify(project, null, 2))
  await update($, projects, all => ({ ...all, [project.key]: project }))

  return null
}

/** This session's own track, kept in the module and mirrored to its file. */
let mine: Track | null = null

/** What this session's file held when it was found damaged (T-118), until it is kept under another name: nothing is written over it before. */
let damagedMine: string | null = null
/** The keeping of it under way: writes that come together share one. */
let keepingMine: Promise<void> | null = null
/** Why this session's record could not be opened, when it last could not be: that is logged once. */
let shutMine: string | null = null

export function getMine(): Track | null {
  return mine
}

/** This session's record, loaded now where it was not yet; else why there is none, in words for what it was wanted for (T-122): what the compaction button keeps in it (`set`), or has kept (`undo`). */
export async function askMine($: EngineInterface, use: 'set' | 'undo'): Promise<{ track: Track } | { unread: string }> {
  const self = mine ? null : await identify($).catch(() => null)
  const track = getMine()
  if (track) return { track }

  if (shutMine === null || !self?.id) return { unread: t(use === 'set' ? 'context.buttonNoRecordYet' : 'context.buttonNoRecord') }

  return { unread: t(use === 'set' ? 'context.buttonRecordShutYet' : 'context.buttonRecordShut', { file: `${await dataDir($)}/sessions/${self.id}.json`, reason: shutMine }) }
}

export async function saveMine($: EngineInterface) {
  if (!mine) return
  const file = `${await dataDir($)}/sessions/${mine.id}.json`
  try {
    // Kept first; while that fails, the session goes on with what it holds in memory, and each change tries again.
    if (damagedMine !== null) {
      keepingMine ??= keepAside($, file, damagedMine)
        .then(kept => {
          damagedMine = null
          $.ui.toast(t('data.recordDamaged', { file, kept: t('data.damagedKept', { kept }) }))
        })
        .finally(() => {
          keepingMine = null
        })
      await keepingMine
    }
    await $.fs.write(file, JSON.stringify(mine))
  } catch (err) {
    $.ui.log(t('log.cannotWrite', { reason: reason(err) }))
  }
}

/** When this session last asked the app who it is, so an unknown session asks again at most every 30 s. */
let identifiedAt = 0

/**
 * This session's Claude Code session id as the core names it when it cannot see the desktop one (claude-code:<id>):
 * the core's MCP server takes the desktop app's local_… id from its environment, and this covers one that did not.
 */
let coreAlias: string | null = null

/** Whether an id (a project's PM, an owner) is this session: its desktop id, or the core's name for it. */
export function isSelf(id: string | null | undefined, self: { id: string | null } | null): boolean {
  return !!id && ((!!self?.id && id === self.id) || (!!coreAlias && id === coreAlias))
}

export async function changeMine($: EngineInterface, change: (track: Track) => Track) {
  if (!mine) {
    // A session the app did not know yet at its start (or a module that just reloaded) asks again.
    const now = await $.clock.now()
    if (now - identifiedAt >= 30_000) {
      identifiedAt = now
      try {
        await identify($)
      } catch (err) {
        $.ui.log(`project-pm: ${reason(err)}`)
      }
    }
  }
  if (!mine) return
  mine = change(mine)
  await saveMine($)
}

// ── Who this session is ──

/** A session's record of the mod's; null where there is none, or what is there cannot be read or is no record (T-134): unreadOwner says which. */
async function readRecord($: EngineInterface, id: string): Promise<Track | null> {
  const found = await readJson<Track>($, `${await dataDir($)}/sessions/${id}.json`)

  return found && isTrack(found) ? found : null
}

/**
 * Loads this session's track into the module. `me` is the host's and outlives a
 * reload of the module; `mine` does not, so each reload loads it again. A damaged record is never taken for none
 * (T-118), nor is one that names no session or has no list of steps (isTrack, T-127): the session goes on with an empty one, written once the
 * damaged one is kept (saveMine). One that cannot be opened right now may be sound: nothing is taken or written until
 * it can be, and changeMine asks again.
 */
async function loadMine($: EngineInterface, id: string, title: string, cwd: string) {
  if (mine?.id === id) return
  const file = `${await dataDir($)}/sessions/${id}.json`
  const copy = await readCopy($, file, isTrack)
  // Another call may have loaded it while this one looked again.
  if (getMine()?.id === id) return
  if (copy.state === 'closed') {
    if (shutMine === null) $.ui.log(t('log.recordShut', { file, reason: copy.reason }))
    shutMine = copy.reason
    return
  }
  damagedMine = copy.state === 'damaged' ? copy.text : null
  const base = copy.state === 'sound' ? (copy.file as Track) : { id, title, cwd, plan: [], recap: null, ask: null, lastPrompt: '', lastAnswer: '', turnAt: 0, planAt: 0 }
  // `inbox`: this copy takes in update messages (session.receive), so other sessions may send it them.
  mine = { ...base, title: title || base.title, cwd: cwd || base.cwd, inbox: INBOX_VERSION }
  await saveMine($)
}

// ── Sessions tell the PM at once (session.send), the PM takes it in without a turn (session.receive) ──

/** A desktop session's id, as the app and the mod name it. */
const SESSION_ID = /^local_[\w-]+$/

/** The version of the update message: a PM whose track says less than this does not take it in, and is not sent it. */
export const INBOX_VERSION = 1
/** Opens an update message: `[project-pm:update] {"id":"local_…"}`. */
export const UPDATE_MARK = '[project-pm:update]'

/** The session an update message is about, or null when the text is no update message. */
export function updateOf(text: string): string | null {
  const at = text.indexOf(UPDATE_MARK)
  if (at < 0) return null
  const json = /\{[^{}]*\}/.exec(text.slice(at + UPDATE_MARK.length))?.[0]
  try {
    const id = json ? (JSON.parse(json) as { id?: unknown }).id : undefined

    return typeof id === 'string' && /^local_[\w-]+$/.test(id) ? id : null
  } catch {
    return null
  }
}

/**
 * Whether a PM takes in update messages, as its own track says; asked again after INBOX_RECHECK_MS. `shutAt`: when an
 * update reached that PM's model instead of its mod (notifyPm), so it stays shut until its mod writes again.
 */
const inboxOf = new Map<string, { isOpen: boolean; at: number; shutAt?: number }>()
const INBOX_RECHECK_MS = 5 * 60_000
/** A failed send is logged once per PM. */
const notifyFailedFor = new Set<string>()
/** A PM found not taking updates in is logged once, until it takes them again. */
const notTakingFor = new Set<string>()

/**
 * Tells this project's PM that this session's track changed, so its board is redrawn now rather than at its next
 * poll; called only on entering a key state (noteKeyState). Only to a PM whose mod takes the message in without a
 * turn (its track's `inbox`); never from the PM itself, a scratch folder or a project without a PM. The track itself
 * is already on disk: the message only names the session. A send that fails is not tried again: the PM's poll reads
 * the track all the same.
 */
export async function notifyPm($: EngineInterface) {
  const self = await read($, me)
  const own = getMine()
  if (!self?.id || !own || self.isPm || self.isScratch) return
  const project = (await read($, projects))[self.projectKey] ?? (await openProject($, self.projectKey, self.projectName, self.projectPath)).project
  const pmId = project.pmId
  if (!pmId || pmId === self.id || project.isDismissed) return
  const now = await $.clock.now()
  let inbox = inboxOf.get(pmId)
  if (!inbox || now - inbox.at >= INBOX_RECHECK_MS) {
    const pm = await readJson<Track>($, `${await dataDir($)}/sessions/${pmId}.json`)
    // A PM shut for not taking an update in opens again once its mod ran a turn's end after that (it writes turnAt):
    // a mod whose hooks stopped writes nothing, however long, and a fixed wait would only wake it again and again.
    const shutAt = inbox?.shutAt !== undefined && (pm?.turnAt ?? 0) <= inbox.shutAt ? inbox.shutAt : undefined
    inbox = { isOpen: (pm?.inbox ?? 0) >= INBOX_VERSION && shutAt === undefined, at: now, ...(shutAt !== undefined ? { shutAt } : {}) }
    inboxOf.set(pmId, inbox)
    if (shutAt === undefined) notTakingFor.delete(pmId)
  }
  if (!inbox.isOpen) return
  try {
    const sent = await $.session.send({ to: pmId, text: `${UPDATE_MARK} ${JSON.stringify({ id: self.id })}` })
    // A PM whose mod took the update in (session.receive `consumed`) reads to the sender as "did not accept it":
    // that is the update arriving, not a failure.
    if (!sent.isDelivered && !/did not accept/i.test(sent.reason)) throw new Error(sent.reason)
    notifyFailedFor.delete(pmId)
    // Delivered is the update queued for the PM's model: its mod did not take it in (its hooks not running, T-57), and
    // each one more would start a turn there. No more updates go to it until its mod runs again (above).
    if (sent.isDelivered) {
      inboxOf.set(pmId, { isOpen: false, at: now, shutAt: now })
      if (!notTakingFor.has(pmId)) $.ui.log(t('log.pmNotTaking'))
      notTakingFor.add(pmId)
    }
  } catch (err) {
    if (!notifyFailedFor.has(pmId)) $.ui.log(t('log.notifyFailed', { reason: reason(err) }))
    notifyFailedFor.add(pmId)
  }
}

/** The main conversation's turn now running (turn.start), so a report knows the turn it belongs to. */
let turnNow: string | null = null

/** Notes the main conversation's turn that starts (turn.start). */
export function startTurn(turnId: string) {
  turnNow = turnId
}

/**
 * Keeps where this session stands for its PM (keyStateOf) and sends the PM an update only when it enters a key state
 * (T-57): work done for QA, stuck or waiting on the user's decision, hand-over notes written. Staying in one sends
 * nothing again, and every other change (in progress, waiting on CI or a release, the task list) waits for the PM's
 * next round: its board reads the track from disk all the same. `isReport`: a report set it, kept with the turn it was
 * made in, so that turn's end keeps it (turn.complete) and any other turn's end, without a report of its own, leaves
 * it: a process that ended before its turn did leaves nothing that holds the state on.
 */
export async function noteKeyState($: EngineInterface, state: KeyState | null, isReport: boolean) {
  const own = getMine()
  if (!own) return
  const before = own.keyState?.state ?? null
  const turnId = isReport ? (turnNow ?? undefined) : undefined
  if (before !== state || own.keyState?.turnId !== turnId) {
    await changeMine($, (track): Track => ({ ...track, keyState: turnId !== undefined ? { state, turnId } : { state } }))
  }
  if (state !== null && state !== before) await notifyPm($)
}

// ── The report tool, for the sessions of a project with a PM ──

export const REPORT_TOOL = 'mcp__project-pm__report'

/** Whether this session is asked to report: a session of a project with a PM, not the PM itself. */
export async function isReporter($: EngineInterface): Promise<boolean> {
  return (await deliveryAsk($)) !== null
}

export async function registerReportTool($: EngineInterface) {
  await $.tool.register({
    name: 'report',
    description: t('tool.report.description'),
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['done', 'in_progress', 'blocked', 'waiting_user', 'waiting_ci', 'waiting_release'], description: t('tool.report.status') },
        summary: { type: 'string', description: t('tool.report.summary') },
        delivery: { type: 'string', enum: ['not_needed', 'released', 'pending'], description: t('tool.report.delivery') },
        commit: { type: 'string', description: t('tool.report.commit') },
        ci: { type: 'string', description: t('tool.report.ci') },
        next: { type: 'string', description: t('tool.report.next') },
        detail: { type: 'string', description: t('tool.report.detail') },
      },
      required: ['status', 'summary'],
    },
    isDeferred: false,
  })
}

/**
 * Serves the report tool: keeps the report in this session's track and tells the PM. Its `detail`, the full telling,
 * goes to a file of its own (reports/<session id>/<time>.md) for people to read from the board; the report keeps
 * only the path, so the PM reads one line, not the telling.
 */
export async function report($: EngineInterface, input: Record<string, unknown>): Promise<string> {
  const self = await identify($)
  // The report is kept in this session's own record, whatever became of the project's file; the answer says that too.
  const { blocked } = self ? await openProject($, self.projectKey, self.projectName, self.projectPath) : { blocked: null }
  if (!(await isReporter($))) return blocked ?? t('report.noProject')
  const made = reportOf(input)
  if (!made) return t('report.badStatus')
  // Its record cannot be opened right now (loadMine): there is nowhere to keep the report.
  if (self?.id && !getMine()) return t('report.recordShut', { file: `${await dataDir($)}/sessions/${self.id}.json` })
  const now = await $.clock.now()
  const detail = typeof input.detail === 'string' ? input.detail.trim() : ''
  if (detail && self?.id) {
    const path = `${await dataDir($)}/reports/${self.id}/${new Date(now).toISOString().replace(/[:.]/g, '-')}.md`
    try {
      await $.fs.write(path, `${detail}\n`)
      made.detail = path
    } catch (err) {
      $.ui.log(t('log.cannotWrite', { reason: reason(err) }))
    }
  }
  await changeMine($, track => ({ ...track, report: made, reportAt: now }))
  await noteKeyState($, keyStateOf(made), true)

  const saved = made.detail ? t('report.savedDetail', { status: made.status, path: made.detail }) : t('report.saved', { status: made.status })

  return blocked ? `${saved}\n${blocked}` : saved
}

/** Who this session is, and which project's. `isFresh`: its folder's repository is asked for again (hooks/repo.ts). */
export async function identify($: EngineInterface, isFresh = false): Promise<Me | null> {
  const known = await read($, me)
  let cwd = mine?.cwd || (await $.session.cwd())
  await findRepo($, cwd, isFresh)
  if (known?.id && known.projectKey === projectKey(cwd)) {
    await loadMine($, known.id, known.title, cwd)

    return known
  }
  let id: string | null = null
  let title = ''
  try {
    const result = await $.mcp.call(MGMT, 'get_session', { session_id: 'self' })
    if (!result.isError) {
      const o = JSON.parse(textOf(result)) as Record<string, unknown>
      if (typeof o.sessionId === 'string') id = o.sessionId
      if (typeof o.title === 'string') title = o.title
      if (typeof o.cwd === 'string' && o.cwd) cwd = o.cwd
    }
  } catch {
    // Outside the desktop app there is no session id: this session is not tracked.
  }
  if (id) await rememberTranscript($, id)
  // A session the app has just resumed gets its tools only once the person looks at it: its transcript says who it is.
  else id = await transcriptOwner($)
  try {
    coreAlias = `claude-code:${await $.session.id()}`
  } catch {
    coreAlias = null
  }
  await findRepo($, cwd)
  const key = projectKey(cwd)
  const { project } = await openProject($, key, projectName(cwd), projectPath(cwd))
  if (!sameJson((await read($, projects))[key], project)) await update($, projects, all => ({ ...all, [key]: project }))
  const found: Me = {
    id,
    title,
    projectKey: key,
    projectName: projectName(cwd),
    projectPath: projectPath(cwd),
    isScratch: isScratch(cwd),
    isPm: !!id && isSelf(project.pmId, { id }),
  }
  if (!sameJson(known, found)) await update($, me, () => found)
  if (id) await loadMine($, id, title, cwd)

  return found
}

/**
 * The work items a mod before 1.17.0 kept for this chat's folder alone, now that the folder belongs to its repository's
 * project (T-252): how many, and the file they are still in; '' where there are none. Nothing of them is moved by itself.
 * Said as the chat takes the role, and then alone: Claude reads that answer too, so it knows which file is meant.
 */
async function leftBehind($: EngineInterface, self: Me): Promise<string> {
  const folder = ownFolder(await folderHere($))
  const key = folder.replace(/\//g, '\\').toLowerCase()
  if (self.isScratch || key === self.projectKey || (await $.fs.exists(`${folder}/.git/HEAD`).catch(() => false))) return ''
  const file = `${await dataDir($)}/projects/${keyFile(key)}.json`
  const count = (await readJson<ProjectFile>($, file).catch(() => null))?.ledger?.length

  return count ? t('claim.leftBehind', { count, folder: folder.split(/[\\/]/).at(-1)!, project: self.projectName, file }) : ''
}

/** Whether two values hold the same data: a write of the same value would redraw the board for nothing. */
export function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/** How many transcripts the file of desktop ids keeps, the latest last. */
const TRANSCRIPTS_KEPT = 300

/** The file that says which desktop session each transcript (`$.session.id()`) belongs to. */
async function transcriptsFile($: EngineInterface): Promise<string> {
  return `${await dataDir($)}/transcripts.json`
}

/** Keeps this process's transcript under its desktop id, so a later process of the same session knows it at once. */
async function rememberTranscript($: EngineInterface, id: string) {
  try {
    const transcript = await $.session.id()
    const path = await transcriptsFile($)
    const all = (await readJson<Record<string, string>>($, path)) ?? {}
    if (all[transcript] === id) return
    delete all[transcript]
    const kept = Object.entries({ ...all, [transcript]: id }).slice(-TRANSCRIPTS_KEPT)
    await $.fs.write(path, JSON.stringify(Object.fromEntries(kept)))
  } catch {
    // Knowing it sooner is a nicety: the app's tools still say who this is.
  }
}

/** The desktop id this process's transcript was last seen under, or null. */
async function transcriptOwner($: EngineInterface): Promise<string | null> {
  try {
    return (await readJson<Record<string, string>>($, await transcriptsFile($)))?.[await $.session.id()] ?? null
  } catch {
    return null
  }
}

// ── Reading the other sessions ──

/**
 * A round under way (refresh): when something it asked last answered, and its end, which never fails. One without an
 * answer for STUCK_MS is stuck: another may take its place, and it stops there should it come back (T-111).
 */
type RunningRound = { answeredAt: number; ended: Promise<void> }
let running: RunningRound | null = null
/** The one round that follows the one under way, for every caller who waits for it: as wide as the widest asked for. */
let next: { isWide: boolean; ended: Promise<void> } | null = null

/** Something the round under way asked has answered: it goes on. */
async function noteAnswer($: EngineInterface) {
  if (running) running.answeredAt = await $.clock.now()
}

const trackSeen = new Map<string, string>()
/** The question each chat was last said to wait with (T-256): it outlasts many turns, and is told of once. */
const toldQuestions = new Map<string, string>()
/** Each session's status at the last refresh, so the PM hears about a change once. */
let statusesBefore: Map<string, Status> | null = null

export async function readLastWord($: EngineInterface, one: Session): Promise<LastWord> {
  try {
    const result = await $.mcp.call(MGMT, 'list_events', { session_id: one.id, limit: 12 })
    const text = textOf(result)
    if (result.isError) return { said: '', isAsking: false, isWaiting: false, activity: one.lastActivityAt, error: text || t('error.noTranscript') }

    return parseLastWord(text, one.lastActivityAt)
  } catch (err) {
    return { said: '', isAsking: false, isWaiting: false, activity: one.lastActivityAt, error: reason(err) }
  }
}

/** A folder's files by name, with their mtimes; none when it is not there. */
async function mtimesIn($: EngineInterface, dir: string): Promise<Map<string, number>> {
  try {
    return (await $.fs.exists(dir)) ? new Map((await $.fs.list(dir)).map(entry => [entry.name, entry.mtimeMs])) : new Map()
  } catch {
    return new Map()
  }
}

export async function readTracks($: EngineInterface, list: Session[]) {
  const dir = `${await dataDir($)}/sessions`
  const entries = await mtimesIn($, dir)
  // What a session reported through the core's report tool (E2) is in the core's record of it.
  const actorsDir = `${await coreHome($)}/actors`
  const reported = await mtimesIn($, actorsDir)
  const wanted = new Set(list.map(s => s.id))
  const held = await read($, tracks)
  const fresh: Record<string, Track> = {}
  const emptied = new Set<string>()
  for (const id of wanted) {
    const own = entries.get(`${id}.json`)
    const core = reported.get(`${encodeURIComponent(id)}.json`)
    if (own === undefined && core === undefined) continue
    const seen = `${own ?? ''}:${core ?? ''}`
    if (trackSeen.get(id) === seen) continue
    const kept = own === undefined ? null : await readRecord($, id)
    const actor = core === undefined ? null : await readJson<CoreActor>($, `${actorsDir}/${encodeURIComponent(id)}.json`)
    // Not read (a file half written, or held open), either of them: asked again next round, and what is held of it
    // stands until then (T-126).
    const isUnread = (own !== undefined && !kept) || (core !== undefined && !actor)
    const track = trackWithReport(kept ?? (own === undefined ? null : (held[id] ?? null)), actor ?? (core === undefined ? null : (held[id] ?? null)))
    if (!track) continue
    if (!isUnread) trackSeen.set(id, seen)
    // An empty track would hide the transcript's last word: leave it out until it holds a report, and with it the older
    // one held, whose turn is no longer the newest (T-111).
    if (hasReport(track)) fresh[id] = track
    else emptied.add(id)
  }
  const isStale = Object.entries(held).some(([id, track]) => !wanted.has(id) || emptied.has(id) || !hasReport(track))
  if (Object.keys(fresh).length === 0 && !isStale) return
  await update($, tracks, all => {
    // Held values outlive a reload of the module: an empty track kept from before goes too.
    const kept = Object.fromEntries(Object.entries(all).filter(([id, track]) => wanted.has(id) && !emptied.has(id) && hasReport(track)))

    return { ...kept, ...fresh }
  })
}

/**
 * How many times the transcript of a turn that ended in error was read, by session and its last activity (T-96): read
 * up to END_READS times while it does not tell which error ended the turn, its status held back from the PM meanwhile.
 */
const endReads = new Map<string, number>()
const END_READS = 3
const endKey = (one: Session) => `${one.id}@${one.lastActivityAt}`
const endReadsOf = (one: Session) => endReads.get(endKey(one)) ?? 0

/** Whether a session's status waits to be announced: its last turn ended in error, not yet told which (isEndUnread). */
function isEndPending(one: Session, track: Track | undefined, word: LastWord | undefined): boolean {
  return isEndUnread(one, track, word) && endReadsOf(one) < END_READS
}

/**
 * How many reads of a session's last word failed (list_events erred, or the transcript could not be read), by session
 * and its last activity (T-98): one whose status needs those words is read again in the next rounds, without waiting
 * for it to do more, until READ_TRIES reads of it have failed. A turn that ended in error is T-96's (endReads) instead.
 */
const failedReads = new Map<string, number>()
const READ_TRIES = 3
const failedReadsOf = (one: Session) => failedReads.get(endKey(one)) ?? 0

/** Whether a session's status goes by its transcript's last word: untracked, tracked but behind, or a track that leaves it. */
const needsWord = (one: Session, track: Track | undefined) => !track || isBehind(one, track) || needsTranscript(track)

/**
 * Whether a session's last word, which its status goes by, failed to be read at its last activity and will be read
 * again (T-98). Its status waits to be announced meanwhile: what a failed read leaves is no word at all. Not while it
 * runs: running does not go by its words, and its next stop is a new activity, read anew.
 */
function isReadRetried(one: Session, track: Track | undefined, word: LastWord | undefined): boolean {
  if (one.isRunning || track?.endedInError === true || !needsWord(one, track)) return false

  return !!word?.error && word.activity === one.lastActivityAt && failedReadsOf(one) < READ_TRIES
}

/** Whether a session's status waits for its transcript to be read again: T-96's or T-98's reads of it still open. */
function isRereadPending(one: Session, track: Track | undefined, word: LastWord | undefined): boolean {
  return isEndPending(one, track, word) || isReadRetried(one, track, word)
}

/**
 * Each listed session's status as the boards last showed it for certain (T-100): as of the last round in which its
 * transcript was not being read again. While it is, the boards keep this status (LastWord.held, heldStatusOf): what
 * the unread transcript leaves is no status to show, as it is none to announce (T-96, T-98).
 */
const shownStatuses = new Map<string, Status>()

/** A last word without the status held on it. */
function unheld(word: LastWord): LastWord {
  const { held, ...rest } = word

  return held ? rest : word
}

/** A word that only holds a status: for a session whose transcript no round has read yet. */
const NO_WORD: LastWord = { said: '', isAsking: false, isWaiting: false, activity: '', error: null }

/**
 * The last words whose held status changes this round (T-100), by session: held anew for each session asked about whose
 * transcript is read again (the status it was held at, else the one the boards last showed for certain), and let go for
 * every other. A session never shown for certain has nothing to keep: it shows as its unread transcript leaves it.
 */
function heldWords(list: Session[], asked: Session[], tracked: Record<string, Track>, known: Record<string, LastWord>, fresh: Record<string, LastWord>, now: number): Record<string, LastWord> {
  const words = { ...known, ...fresh }
  // As the PM's notice reads them (announce): a track behind its session takes the transcript's word.
  const live = liveTracks(list, tracked, words)
  const changed: Record<string, LastWord> = {}
  for (const one of list) {
    const word = words[one.id]
    const before = known[one.id]?.held
    const kept = before && before.activity === one.lastActivityAt && now - before.at < HELD_MS ? before.status : shownStatuses.get(one.id)
    if (kept && asked.includes(one) && isRereadPending(one, live[one.id], word)) changed[one.id] = { ...(word ?? NO_WORD), held: { status: kept, activity: one.lastActivityAt, at: now } }
    else if (word?.held) changed[one.id] = unheld(word)
  }

  return changed
}

/**
 * Holds the status the boards last showed for each session asked about that the list just fetched shows stopped after
 * it did more (T-100), before that list is written. From the list on, a board would see it stopped with a transcript
 * this round has yet to read, and say what that leaves ("which error could not be read" of a turn that ended at a usage
 * limit) until catchUp held it. Held here first, with the list not yet written, no board is asked in between; catchUp
 * then keeps the hold for a transcript it reads again and lets every other go, in the same write as the words it read.
 * A session never shown for certain (new to the list, or the mod just loaded) has nothing to keep.
 */
async function holdActed($: EngineInterface, before: Session[], asked: Session[]) {
  const acted = asked.filter(one => {
    const was = before.find(s => s.id === one.id)

    return !one.isRunning && !!was && (was.isRunning || was.lastActivityAt !== one.lastActivityAt) && shownStatuses.has(one.id)
  })
  if (acted.length === 0) return
  const now = await $.clock.now()
  await update($, lastWords, all => ({
    ...all,
    ...Object.fromEntries(acted.map(one => [one.id, { ...(all[one.id] ?? NO_WORD), held: { status: shownStatuses.get(one.id)!, activity: one.lastActivityAt, at: now } }])),
  }))
}

/** Keeps each listed session's status as this round shows it for certain (shownStatuses), for a later round to hold. */
async function rememberShown($: EngineInterface, list: Session[], asked: Session[]) {
  const words = await read($, lastWords)
  const all = liveTracks(list, await read($, tracks), words)
  const ci = await read($, ciChecks)
  const push = await read($, pushChecks)
  const files = await read($, projects)
  const items = Object.values(files).flatMap(file => file.ledger)
  const now = await $.clock.now()
  for (const id of [...shownStatuses.keys()]) if (!list.some(one => one.id === id)) shownStatuses.delete(id)
  for (const one of list) {
    const word = words[one.id]
    if (asked.includes(one) && isRereadPending(one, all[one.id], word)) continue
    const own = files[projectKey(one.cwd)]?.ledger ?? []
    shownStatuses.set(one.id, statusOf(one, all[one.id], word && unheld(word), now, ci[one.id], push[one.id], settledAt(one.id, items), isHandedOff(one.id, items), closedAt(one.id, all[one.id], items, own)))
  }
}

/**
 * When a session's last word was last read, and how many slow reads of it there were, by session and its last activity
 * (T-100). Once the reads T-96 and T-98 allow are used up, a transcript that still does not say is read again without
 * waiting for the session to do more, but seldom: SLOW_READ_MS after its last read, the wait doubling with each slow
 * read up to SLOW_READ_MAX_MS. A read that asks the person for access to a folder, or an app that cannot answer, is
 * then not asked every round, yet a session is not left unread for good.
 */
const lastReadAt = new Map<string, number>()
const slowReads = new Map<string, number>()
const SLOW_READ_MS = 15 * 60_000
const SLOW_READ_MAX_MS = 2 * 3_600_000

/**
 * Lets go of what is kept by session and last activity (`id@lastActivityAt`) for a session no longer listed, or for an
 * activity it has moved on from (T-100): neither is asked about again, and each activity of each session would
 * otherwise leave an entry for as long as the mod runs.
 */
export function forgetReads(kept: Map<string, unknown>[], list: Session[]) {
  const current = new Set(list.map(endKey))
  for (const one of kept) for (const key of [...one.keys()]) if (!current.has(key)) one.delete(key)
}

/**
 * Whether a session's quick reads are used up and its transcript still does not say (T-100): a turn that ended in error
 * not yet told which (T-96's reads), or words its status goes by that failed to be read (T-98's reads).
 */
function isReadUsedUp(one: Session, track: Track | undefined, word: LastWord | undefined): boolean {
  if (one.isRunning || !needsWord(one, track)) return false
  if (track?.endedInError === true) return isEndUnread(one, track, word) && endReadsOf(one) >= END_READS

  return !!word?.error && word.activity === one.lastActivityAt && failedReadsOf(one) >= READ_TRIES
}

/** Whether such a session's next slow read is due (T-100). */
function isSlowReadDue(one: Session, track: Track | undefined, word: LastWord | undefined, now: number): boolean {
  if (!isReadUsedUp(one, track, word)) return false
  const wait = Math.min(SLOW_READ_MS * 2 ** (slowReads.get(endKey(one)) ?? 0), SLOW_READ_MAX_MS)

  return now - (lastReadAt.get(endKey(one)) ?? 0) >= wait
}

/**
 * Reads the last word of sessions untracked, tracked but behind, or whose track leaves how its last turn ended to the
 * transcript (a usage limit's words are there alone), that did something since they were last read. `goesOn`: whether
 * the round it is part of still has its place (refresh); without it, what was read is kept and nothing more is read.
 */
export async function catchUp($: EngineInterface, list: Session[], asked = list, goesOn: () => Promise<boolean> = async () => true) {
  const known = await read($, lastWords)
  const tracked = await read($, tracks)
  const now = await $.clock.now()
  // Kept by activity: gone with a session that left the list or did more (T-100).
  forgetReads([lastReadAt, slowReads], list)
  const isUnread = (one: Session) => needsWord(one, tracked[one.id])
  // A turn that ended in error is read first, and read again (a few times) while its transcript does not yet tell which
  // error ended it (T-96): until then its status is not announced.
  const isEndOpen = (one: Session) => isEndUnread(one, tracked[one.id], known[one.id]) && endReadsOf(one) < END_READS
  // A read that failed is tried again, a few times, without waiting for the session to do more (T-98).
  const isRetried = (one: Session) => isReadRetried(one, tracked[one.id], known[one.id])
  // Those reads used up, it is read again seldom (T-100): after every other read, inside the same share of a round.
  const isSlow = (one: Session) => isSlowReadDue(one, tracked[one.id], known[one.id], now)
  const rank = (one: Session) => (isEndOpen(one) ? 0 : isSlow(one) ? 2 : 1)
  const stale = asked
    .filter(one => isUnread(one) && (known[one.id]?.activity !== one.lastActivityAt || isEndOpen(one) || isRetried(one) || isSlow(one)))
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, WORDS_PER_ROUND)
  const fresh: Record<string, LastWord> = {}
  for (const one of stale) {
    if (isSlow(one)) slowReads.set(endKey(one), (slowReads.get(endKey(one)) ?? 0) + 1)
    lastReadAt.set(endKey(one), now)
    if (tracked[one.id]?.endedInError === true) endReads.set(endKey(one), endReadsOf(one) + 1)
    fresh[one.id] = await readLastWord($, one)
    if (fresh[one.id]!.error && tracked[one.id]?.endedInError !== true) failedReads.set(endKey(one), failedReadsOf(one) + 1)
    if (await goesOn()) continue
    // Read too slowly for its round, but read: kept, unless the round in its place read of something later.
    await update($, lastWords, all => ({ ...all, ...Object.fromEntries(Object.entries(fresh).filter(([id, word]) => !word.error && (all[id]?.activity ?? '') <= word.activity)) }))

    return
  }
  // While a transcript is read again, the boards keep the status they last showed (T-100): held on its last word, in
  // the same write as the words just read, so no board shows what an unread transcript leaves in between.
  const held = heldWords(list, asked, tracked, known, fresh, now)
  if (stale.length === 0 && Object.keys(held).length === 0) return
  const isWanted = await wantedIds($, list)
  await update($, lastWords, all => {
    const kept = Object.fromEntries(Object.entries(all).filter(([id]) => isWanted(id)))

    return { ...kept, ...fresh, ...held }
  })
}

// ── Asking GitHub about CI a session left running ──

async function run($: EngineInterface, argv: string[], cwd: string, timeoutMs: number): Promise<string | null> {
  try {
    const out = await $.process.run(argv, { cwd, timeoutMs })

    return out.exitCode === 0 ? out.stdout.trim() : null
  } catch {
    // No such folder, no git or gh, or too slow: GitHub stays unasked.
    return null
  } finally {
    await noteAnswer($)
  }
}

/**
 * What GitHub says about the CI `text` left running in `cwd`: the run it names, else the commit it
 * names, else the folder's HEAD when that commit is no newer than the words (`saidAt`).
 */
/** How many named runs and commits one check tries before it falls back to the folder's HEAD. */
const CI_CANDIDATES = 3

/** A named run's answer and the commit it ran on (a failed or called-off run hands its commit over). */
async function askRun($: EngineInterface, cwd: string, id: string): Promise<{ state: CiCheck['state']; sha: string | null }> {
  const out = await run($, ['gh', 'run', 'view', id, '--json', 'status,conclusion,workflowName,headSha'], cwd, GH_TIMEOUT_MS)
  try {
    const one = out === null ? null : (JSON.parse(out) as CiRun & { headSha?: string })
    const runs = one && (await withOrigin([one], `/${id}`, argv => run($, argv, cwd, GH_TIMEOUT_MS)))

    return one ? { state: ciVerdict(runs ?? []), sha: typeof one.headSha === 'string' ? one.headSha : null } : { state: 'unknown', sha: null }
  } catch {
    return { state: 'unknown', sha: null }
  }
}

async function askCommit($: EngineInterface, cwd: string, sha: string): Promise<CiCheck['state']> {
  const out = await run($, ['gh', 'run', 'list', '--commit', sha, '--limit', '20', '--json', 'status,conclusion,workflowName'], cwd, GH_TIMEOUT_MS)
  try {
    const runs: unknown = out === null ? null : JSON.parse(out)

    return Array.isArray(runs) ? ciVerdict((await withOrigin(runs as CiRun[], `?head_sha=${sha}&per_page=100`, argv => run($, argv, cwd, GH_TIMEOUT_MS))) ?? []) : 'unknown'
  } catch {
    return 'unknown'
  }
}

/** How many remote branch tips holding a commit are asked about with it. */
const CI_TIPS = 2

/**
 * A commit's answer, with that of each remote branch tip that holds it: newer work on the same branch
 * (a fix pushed after it, someone's later commit) answers for it too, the better answer standing (betterCi).
 */
async function askCommitOrNewer($: EngineInterface, cwd: string, sha: string): Promise<{ target: string; state: CiCheck['state'] }> {
  let best = { target: `commit ${sha.slice(0, 7)}`, state: await askCommit($, cwd, sha) }
  if (best.state === 'success') return best
  const tips = await newerTips(args => run($, ['git', ...args], cwd, GIT_TIMEOUT_MS), sha)
  for (const tip of tips.slice(0, CI_TIPS)) {
    const state = await askCommit($, cwd, tip)
    if (betterCi(state, best.state) === state && state !== best.state) best = { target: `commit ${tip.slice(0, 7)}`, state }
  }

  return best
}

/**
 * What GitHub says about the CI `text` left running in `cwd`.
 *
 * A named run that passed or still runs answers. Otherwise the commits the words name (likeliest first,
 * only those in this repository; a failed or called-off run's own commit among them) are asked, each with
 * the remote branch tips that hold it, skipping one that another named commit holds: when the words tell
 * of commit A and then its fix B, B is the newer word. When none answers, the folder's HEAD, when committed
 * no later than the words.
 */
export async function askCi($: EngineInterface, cwd: string, text: string, saidAt: number): Promise<Omit<CiCheck, 'words' | 'checkedAt'>> {
  if (!cwd) return { target: '', state: 'unknown' }
  const named = ciTargets(text)
  let first = ''
  const handed: string[] = []
  for (const id of named.runs.slice(0, CI_CANDIDATES)) {
    const { state, sha } = await askRun($, cwd, id)
    if (state === 'success' || state === 'pending') return { target: `run ${id}`, state }
    if (sha) handed.push(sha)
    else if (state !== 'unknown') return { target: `run ${id}`, state }
    first ||= `run ${id}`
  }
  const commits: string[] = []
  for (const short of [...handed, ...named.shas.slice(0, CI_CANDIDATES)]) {
    const sha = await run($, ['git', 'rev-parse', '--verify', '--quiet', `${short}^{commit}`], cwd, GIT_TIMEOUT_MS)
    if (sha && !commits.includes(sha)) commits.push(sha)
  }
  // `merge-base --is-ancestor` answers by its exit code alone: run's '' is yes, null is no.
  const isHeldBy = async (older: string, newer: string) => (await run($, ['git', 'merge-base', '--is-ancestor', older, newer], cwd, GIT_TIMEOUT_MS)) !== null
  const latest: string[] = []
  for (const sha of commits) {
    let isOlder = false
    for (const other of commits) if (other !== sha && (await isHeldBy(sha, other))) isOlder = true
    if (!isOlder) latest.push(sha)
  }
  let failed: { target: string; state: CiCheck['state'] } | null = null
  for (const sha of latest) {
    const answer = await askCommitOrNewer($, cwd, sha)
    if (answer.state === 'success' || answer.state === 'pending') return answer
    if (answer.state === 'failure') failed ??= answer
    first ||= answer.target
  }
  if (failed) return failed
  const head = await run($, ['git', 'log', '-1', '--format=%H %ct'], cwd, GIT_TIMEOUT_MS)
  const [full, at] = head?.split(' ') ?? []
  // A HEAD committed after the words is not the commit they waited on.
  if (full && Number(at) * 1000 <= saidAt) {
    const state = await askCommit($, cwd, full)
    if (state !== 'unknown') return { target: `commit ${full.slice(0, 7)}`, state }
    first ||= `commit ${full.slice(0, 7)}`
  }

  return { target: first, state: 'unknown' }
}

/** The check standing for these words, asking GitHub again when the last answer is too old to stand. */
export async function checkCi($: EngineInterface, id: string, cwd: string, text: string, saidAt: number): Promise<CiCheck> {
  const now = await $.clock.now()
  const held = (await read($, ciChecks))[id]
  if (held && held.words === text && now - held.checkedAt < CI_RECHECK_MS[held.state]) return held
  const check: CiCheck = { ...(await askCi($, cwd, text, saidAt)), words: text, checkedAt: now }
  await update($, ciChecks, all => ({ ...all, [id]: check }))

  return check
}

let isCheckingCi = false

/** This very chat with its record, for what is asked about each chat (T-308); null where the app's list holds it after all. */
async function ownListed($: EngineInterface, list: Session[]): Promise<{ one: Session; track: Track } | null> {
  const self = await read($, me)
  const track = getMine()
  if (!self?.id || track?.id !== self.id || list.some(one => one.id === self.id)) return null

  return { one: ownSessionOf({ ...self, id: self.id }, track, (await readTurns($))(self.id)), track }
}

/** Asks GitHub about the CI each idle session's latest words left running, a few per refresh. */
export async function verifyCi($: EngineInterface, list: Session[], candidates = list) {
  if (isCheckingCi) return
  isCheckingCi = true
  try {
    const all = liveTracks(list, await read($, tracks), await read($, lastWords))
    const words = await read($, lastWords)
    const held = await read($, ciChecks)
    const now = await $.clock.now()
    const own = await ownListed($, list)
    if (own) all[own.one.id] = own.track
    let asked = 0
    for (const one of own ? [own.one, ...candidates] : candidates) {
      if (one.isRunning) continue
      const text = ciWords(all[one.id], words[one.id])
      if (!isCiPending(text)) continue
      const known = held[one.id]
      if (known && known.words === text && now - known.checkedAt < CI_RECHECK_MS[known.state]) continue
      if (asked >= CI_CHECKS_PER_ROUND) break
      asked += 1
      await checkCi($, one.id, one.cwd, text, all[one.id]?.turnAt || Date.parse(one.lastActivityAt) || now)
    }
    // Checks for sessions gone from the list go too.
    const isWanted = await wantedIds($, list)
    if (Object.keys(held).some(id => !isWanted(id))) {
      await update($, ciChecks, c => Object.fromEntries(Object.entries(c).filter(([id]) => isWanted(id))))
    }
  } finally {
    isCheckingCi = false
  }
}

// ── Asking git about the commit and push the words leave ──

/**
 * What git says of the commit and push the words leave, read-only in `cwd`, no fetch: whether the folder has
 * uncommitted changes, and whether the commit the words name (or its content, rebased or squashed) or, with none
 * named, a clean folder's HEAD is on a remote-tracking branch. Facts only settle: a dirty folder adds nothing the
 * words did not say (a shared folder holds other sessions' changes).
 */
export async function checkPush($: EngineInterface, id: string, cwd: string, text: string): Promise<PushCheck | undefined> {
  const left = undeliveredOf(text)
  const own = ownCommitOf(text)
  if (!cwd || (!own && !left?.kinds.some(kind => kind === 'commit' || kind === 'push'))) return undefined
  const now = await $.clock.now()
  const held = (await read($, pushChecks))[id]
  // Settled stays settled; not yet is asked again after a minute.
  if (held && held.words === text && ((held.isPushed && held.isClean) || now - held.checkedAt < 60_000)) return held
  const git = (args: string[]) => run($, ['git', ...args], cwd, GIT_TIMEOUT_MS)
  // No index refresh: another session's folder is read, never written.
  const isClean = (await git(['--no-optional-locks', 'status', '--porcelain'])) === ''
  const sha = own ?? left?.sha ?? null
  // A hash of another repository, or none at all, says nothing here.
  const isHere = !!sha && !!(await git(['rev-parse', '--verify', '--quiet', `${sha}^{commit}`]))
  const isPushed = isHere ? await isPushedContent(git, sha) : !sha && isClean && (await isOnRemote(git, 'HEAD'))
  const check: PushCheck = { words: text, sha: sha ?? '', isPushed, isClean, isOwn: isHere && sha === own, checkedAt: now }
  await update($, pushChecks, all => ({ ...all, [id]: check }))

  return check
}

/** Asks git about each idle session whose latest words leave a commit or a push. */
export async function verifyPushes($: EngineInterface, list: Session[], asked = list) {
  const words = await read($, lastWords)
  const all = liveTracks(list, await read($, tracks), words)
  const own = await ownListed($, list)
  if (own) all[own.one.id] = own.track
  for (const one of own ? [own.one, ...asked] : asked) {
    if (!one.isRunning) await checkPush($, one.id, one.cwd, ciWords(all[one.id], words[one.id]))
  }
  const held = await read($, pushChecks)
  const isWanted = await wantedIds($, list)
  if (Object.keys(held).some(id => !isWanted(id))) {
    await update($, pushChecks, c => Object.fromEntries(Object.entries(c).filter(([id]) => isWanted(id))))
  }
}

// ── Owners the app no longer lists (T-114) ──

/** The sessions that own open work items and are not in the list, but for this session itself, which the list leaves out. */
async function goneOwnerIds($: EngineInterface, list: Session[]): Promise<string[]> {
  const self = await read($, me)
  const owners = Object.values(await read($, projects)).flatMap(file => file.ledger.filter(item => item.status === 'open' && item.owner?.trim() && !isAgentId(item.owner)).map(item => item.owner!.trim()))

  return [...new Set(owners)].filter(id => !isSelf(id, self) && !list.some(one => isSameId(one.id, id)))
}

/** Whether what is kept of a session (its last word, its CI and push) is still wanted: it is listed, owns an open work item, or is this very one. */
async function wantedIds($: EngineInterface, list: Session[]): Promise<(id: string) => boolean> {
  const gone = await goneOwnerIds($, list)
  const self = await read($, me)

  return id => id === self?.id || list.some(one => one.id === id) || gone.some(one => isSameId(one, id))
}

/** Where an owner no longer listed last stood: by its record (the mod's and the core's), its last word, git and GitHub. */
async function readGone($: EngineInterface, id: string): Promise<GoneOwner | null> {
  const own = await readRecord($, id)
  const actor = await readJson<CoreActor>($, `${await coreHome($)}/actors/${encodeURIComponent(id)}.json`)
  const gone = goneSessionOf(id, trackWithReport(own, actor), (await read($, lastWords))[id])
  if (!gone) return null
  const { session, track, word } = gone
  const said = ciWords(track, word)
  const ci = isCiPending(said) ? await checkCi($, id, session.cwd, said, track?.turnAt || Date.parse(session.lastActivityAt) || 0) : undefined

  return goneOwnerOf(gone, ci, await checkPush($, id, session.cwd, said))
}

/** Keeps where each of them stood for the boards to draw. None while the list is empty: that says nothing of who is gone. */
async function noteGone($: EngineInterface, list: Session[]) {
  const found: Record<string, GoneOwner> = {}
  for (const id of list.length ? await goneOwnerIds($, list) : []) {
    const gone = await readGone($, id)
    if (gone) found[id] = gone
  }
  if (!sameJson(await read($, goneOwners), found)) await update($, goneOwners, () => found)
}

/** Each project file's mtimes when it was last read, in the mod's folder and the core's (`<mine>:<core>`): an unchanged pair is not read again. */
const projectSeen = new Map<string, string>()

/** The damaged files of project file `name` put aside in the last week (T-113), by the core or by this mod, among those the two folders hold. */
async function putAsideOf($: EngineInterface, name: string, mine: Map<string, number>, cores: Map<string, number>): Promise<ProjectTrouble['damaged']> {
  const now = await $.clock.now()
  const [modsDir, coreDir] = [`${await dataDir($)}/projects`, `${await coreHome($)}/projects`]

  return [
    ...keptNames(cores.keys(), name, now).map(one => ({ file: `${coreDir}/${name}`, used: `${modsDir}/${name}`, kept: `${coreDir}/${one}`, isMods: false })),
    ...keptNames(mine.keys(), name, now).map(one => ({ file: `${modsDir}/${name}`, used: `${coreDir}/${name}`, kept: `${modsDir}/${one}`, isMods: true })),
  ]
}

export async function readProjects($: EngineInterface, list: Session[]) {
  const seen = new Map<string, { name: string; path: string }>()
  for (const one of list) seen.set(projectKey(one.cwd), { name: projectName(one.cwd), path: projectPath(one.cwd) })
  const self = await read($, me)
  if (self) seen.set(self.projectKey, { name: self.projectName, path: self.projectPath })
  // The mod's copies and the core's (E2): a project is read again when either changed.
  const mine = await mtimesIn($, `${await dataDir($)}/projects`)
  const cores = await mtimesIn($, `${await coreHome($)}/projects`)
  const held = await read($, projects)
  const loaded: Record<string, ProjectFile> = {}
  for (const [key, at] of seen) {
    const name = `${keyFile(key)}.json`
    const isListed = mine.has(name) || cores.has(name)
    const mtime = isListed ? `${mine.get(name) ?? ''}:${cores.get(name) ?? ''}` : undefined
    const kept = held[key]
    if (kept && mtime !== undefined && projectSeen.get(name) === mtime) loaded[key] = kept
    // No file yet: a project nobody has claimed. One that could not be read a moment ago is looked at, not assumed gone.
    else if (mine.size + cores.size > 0 && mtime === undefined && !(await read($, troubles))[key]) loaded[key] = emptyProject(key, at.name, at.path)
    else {
      const { project, blocked } = await openProject($, key, at.name, at.path, await putAsideOf($, name, mine, cores))
      loaded[key] = project
      // One that cannot be read is asked again every round: what keeps it shut may leave no trace on the file.
      if (blocked) projectSeen.delete(name)
      else if (mtime !== undefined) projectSeen.set(name, mtime)
    }
  }
  if (!sameJson(held, loaded)) await update($, projects, () => loaded)
  if (self) {
    const isPm = !!self.id && isSelf(loaded[self.projectKey]?.pmId, self)
    if (isPm !== self.isPm) await update($, me, m => (m ? { ...m, isPm } : m))
  }
}

/** Reads this session's project again into the state: its PM, and whether that is this session. */
async function takeProject($: EngineInterface, self: Me, kept?: ProjectTrouble['damaged']): Promise<{ project: ProjectFile; blocked: string | null }> {
  const { project, blocked } = await openProject($, self.projectKey, self.projectName, self.projectPath, kept)
  if (!sameJson((await read($, projects))[self.projectKey], project)) await update($, projects, all => ({ ...all, [self.projectKey]: project }))
  const isPm = !!self.id && isSelf(project.pmId, self)
  if (isPm !== self.isPm) await update($, me, m => (m ? { ...m, isPm } : m))
  // Another chat is the PM by now: the name this one got for it goes (T-230). Not waited for.
  if (self.isPm && !isPm) void unnameIfReplaced($).catch(() => undefined)

  return { project, blocked }
}

/**
 * Takes in who this session's project has as its PM by now (T-111): only a PM and a session with its board open run the
 * rounds that read the projects, so any other kept what it read at its start, a PM that came later or took over unseen.
 * Asked on each prompt, and on the poll (`isPoll`) only while the band offers the role: the project's two files are
 * looked at (their mtimes), and read only when one changed.
 */
export async function noticeProject($: EngineInterface, isPoll = false) {
  const self = await read($, me)
  if (!self || self.isScratch) return
  const held = (await read($, projects))[self.projectKey]
  // One that could not be read is asked about again until it can (T-113).
  const isBlocked = !!(await read($, troubles))[self.projectKey]?.blocked
  if (isPoll && !isBlocked && (self.isPm || held?.pmId || held?.isDismissed)) return
  const name = `${keyFile(self.projectKey)}.json`
  const mtime = `${(await mtimeOf($, `${await dataDir($)}/projects/${name}`)) || ''}:${(await mtimeOf($, `${await coreHome($)}/projects/${name}`)) || ''}`
  // Neither file is there: a project nobody has claimed.
  if (!isBlocked && (mtime === ':' || projectSeen.get(name) === mtime)) return
  // The rounds do not read it again until it changes: what was put aside is looked for here too (T-118).
  const kept = await putAsideOf($, name, await mtimesIn($, `${await dataDir($)}/projects`), await mtimesIn($, `${await coreHome($)}/projects`))
  const { blocked } = await takeProject($, self, kept)
  if (blocked) projectSeen.delete(name)
  else projectSeen.set(name, mtime)
}

/** Tells the PM, once, when one of its project's sessions starts waiting on the person or stops with steps left. */
export async function announce($: EngineInterface) {
  const self = await read($, me)
  if (!self?.isPm) return
  const state = await read($, sessions)
  const words = await read($, lastWords)
  const all = liveTracks(state.list, await read($, tracks), words)
  const ci = await read($, ciChecks)
  const push = await read($, pushChecks)
  const files = await read($, projects)
  const items = Object.values(files).flatMap(file => file.ledger)
  const own = files[self.projectKey]?.ledger ?? []
  const now = await $.clock.now()
  const now_ = new Map<string, Status>()
  const before = statusesBefore
  for (const one of state.list) {
    if (projectKey(one.cwd) !== self.projectKey) continue
    // A turn an error ended, the transcript not yet read for which (T-96): its task list or report would say it stopped
    // with work left, where a usage limit may have stopped it. It keeps the status it had until the transcript says.
    // Likewise a session whose words failed to be read and will be read again (T-98): what it held stands until then.
    if (isEndPending(one, all[one.id], words[one.id]) || isReadRetried(one, all[one.id], words[one.id])) {
      const held = before?.get(one.id)
      if (held !== undefined) now_.set(one.id, held)
      continue
    }
    if (!openQuestionOf(all[one.id])) toldQuestions.delete(one.id)
    now_.set(one.id, statusOf(one, all[one.id], words[one.id], now, ci[one.id], push[one.id], settledAt(one.id, items), isHandedOff(one.id, items), closedAt(one.id, all[one.id], items, own)))
  }
  statusesBefore = now_
  if (!before) return
  for (const [id, status] of now_) {
    if (before.get(id) === status) continue
    const one = state.list.find(s => s.id === id)
    const title = one ? sessionName(one, all[id]) : shortId(id)
    const asked = openQuestionOf(all[id])
    if (status === 'asking' && (asked === null || toldQuestions.get(id) !== asked)) $.ui.toast(t('toast.asking', { title }))
    if (status === 'asking' && asked !== null) toldQuestions.set(id, asked)
    if (status === 'failed') $.ui.toast(t('toast.failed', { title }))
    if (status === 'limit') {
      // When it can go on, as the limit's own words give it (T-96).
      const resets = one ? limitOf(one, all[id], words[id])?.resets : null
      $.ui.toast(resets ? t('toast.limitResumes', { title, time: resets }) : t('toast.limit', { title }))
    }
    if (status === 'unreleased') $.ui.toast(t('toast.unreleased', { title }))
    // An error other than a usage limit ended its turn (T-98): interrupted, with the error's words when they were read.
    // Not once its work items have all left it: its status does not go by the error then, nor do the words (T-100).
    const error = status === 'open' && one && !isHandedOff(id, items) ? errorEndOf(one, all[id], words[id]) : null
    if (error) $.ui.toast(error.said ? t('toast.interrupted', { title, said: clip(error.said, QUOTE) }) : t('toast.interruptedUnread', { title }))
    else if (status === 'open') {
      // Unfinished by its own report (in progress, blocked) with every step ticked: no count of steps to give (T-96).
      const left = openSteps(all[id]).length
      $.ui.toast(left > 0 ? t('toast.open', { title, n: left }) : t('toast.reportedOpen', { title }))
    }
  }
}

/** How soon a refresh the app's tools could not answer tries again, and how many times: a resumed session gets them once the person looks at it. */
const RETRY_MS = 3_000
const RETRIES = 20
let retriesLeft = RETRIES

/**
 * The name a hook waits under for a round another hook runs (T-111), as if it were an MCP server of its own: this mod's
 * mcp.call hook answers it (pause), and nothing leaves the process. The engine gives a hook 10 to 40 seconds of its own
 * time and then drops it, a board or a close with it; a `$` call in flight is free, a plain wait or a $.clock one is not.
 */
export const PAUSE = 'project-pm-pause'
/** One pause at most: well inside the time the engine gives the hook that answers it. */
const PAUSE_MS = 5_000
const pauses = new Map<string, Promise<unknown>>()
let pauseNo = 0

/** Waits for `ended`, `ms` at most. */
async function within($: EngineInterface, ended: Promise<unknown>, ms: number) {
  let wake: () => void = () => undefined
  const isUp = new Promise<void>(resolve => {
    wake = resolve
  })
  const timer = $.clock.after(ms, () => wake())
  await Promise.race([ended, isUp])
  timer.cancel()
}

/** Answers a pause (PAUSE): once what it waits for has ended, or its time is up. */
export async function pause($: EngineInterface, args: Record<string, unknown> | undefined) {
  await within($, pauses.get(String(args?.id)) ?? Promise.resolve(), Number(args?.ms) || 0)
}

/**
 * Waits for `ended` until nothing has answered for `patience` (`answeredAt` says when something last did): whether it
 * ended. `isOwn`: this hook runs the round itself, whose `$` calls are in flight meanwhile: no pause is needed.
 */
async function waitFor($: EngineInterface, ended: Promise<unknown>, answeredAt: () => number, patience: number, isOwn = false): Promise<boolean> {
  let isEnded = false
  const end = ended.then(() => void (isEnded = true))
  const id = String(++pauseNo)
  pauses.set(id, end)
  let before = -Infinity
  try {
    while (!isEnded) {
      const now = await $.clock.now()
      // Timers that no longer wait (a copy of the module that is gone): never round and round without time passing.
      if (now <= before) return false
      before = now
      const ms = Math.min(answeredAt() + patience - now, isOwn ? patience : PAUSE_MS)
      if (ms <= 0) return false
      // Where the engine does not hand the pause to this mod it answers at once, in error: waited here then.
      const isPaused = !isOwn && (await $.mcp.call(PAUSE, 'wait', { id, ms }).then(out => !out.isError, () => false))
      if (!isPaused && !isEnded) await within($, end, ms)
    }
  } finally {
    pauses.delete(id)
  }

  return true
}

/**
 * Lets this hook read what the round it waited for wrote: every read of one dispatch is of one moment, until a write of
 * its own. This one is meant to miss (no value stands at that version), so it changes nothing and redraws nothing.
 */
async function readAnew($: EngineInterface) {
  await $.state.set({ plugin: 'project-pm', key: 'confirm' } as const, null, { ifVersion: Number.MAX_SAFE_INTEGER })
}

/** Starts a round in the place of any before it, and waits for it unless it is stuck. */
async function startRound($: EngineInterface, isWide: boolean, now: number) {
  const one: RunningRound = { answeredAt: now, ended: Promise.resolve() }
  running = one
  // A failure outside what the round itself reports: a copy of the module that is gone.
  one.ended = runRound($, one, isWide)
    .catch(() => undefined)
    .then(() => {
      if (running === one) running = null
    })
  await waitFor($, one.ended, () => one.answeredAt, STUCK_MS, true)
}

/**
 * Brings the board up to date with a round (runRound). The poll's stands aside for one under way. A forced one (the
 * board tool, a close, an archive) answers from a round begun after it was asked for (T-111): while one is under way
 * it waits for that one's end and runs the next, which every caller waiting meanwhile shares. Two rounds never run
 * side by side, but for a stuck one, which nobody waits on past STUCK_MS.
 */
export async function refresh($: EngineInterface, isForced = false, isWide = false) {
  const self = await read($, me)
  const pane = (await $.ui.panes()).find(one => one.id === PANE)
  const isPaneOpen = pane !== undefined
  if (!isForced && !self?.isPm && !isPaneOpen) return
  // One-click setup (T-51): with the board open, whether this project is set up, and if not what 設定 would change.
  // Left to run on its own: getting the program may take minutes.
  if (isPaneOpen && self && !self.isScratch) void checkSetup($, self.projectPath, self.projectKey).catch(err => $.ui.log(`project-pm: setup: ${reason(err)}`))
  await ensureTools($)
  const now = await $.clock.now()
  if (!isForced && (next || (running && now - running.answeredAt < STUCK_MS))) return
  if (next) {
    const shared = next
    shared.isWide ||= isWide
    // The hook that runs it may be gone (its turn stopped): not waited for past the wait for each of the two rounds.
    if (!(await waitFor($, shared.ended, () => Math.max(now, running?.answeredAt ?? 0), 2 * STUCK_MS)) && next === shared) next = null
    await readAnew($)

    return
  }
  if (!isForced || !running) return startRound($, isWide, now)
  const before = running
  const mine = { isWide, ended: Promise.resolve() }
  next = mine
  mine.ended = (async () => {
    try {
      await waitFor($, before.ended, () => before.answeredAt, STUCK_MS)
      await readAnew($)
      const at = await $.clock.now()
      next = null
      await startRound($, mine.isWide, at)
    } catch {
      // A copy of the module, or a hook, that is gone.
    } finally {
      if (next === mine) next = null
    }
  })()

  return mine.ended
}

/** The app did not answer since this process began: as where it answers with an error. */
async function noteUnanswered($: EngineInterface) {
  await update($, sessions, s => (s.isOld && !s.error ? { ...s, error: t('error.listFailed') } : s))
}

/**
 * One round: the sessions the app lists, their files and last words, and what git and GitHub say about the
 * work their words left. Only this session's project is asked about, unless `isWide` (the board tool's every
 * project, a ledger owner's work) or the board shows every project: each PM asks about its own.
 */
async function runRound($: EngineInterface, one: RunningRound, isWide: boolean) {
  /** Whether this round still has its place, asked between its steps: one that was stuck and replaced stops. */
  const goesOn = async () => {
    if (running !== one) return false
    await noteAnswer($)

    return running === one
  }
  const self = await read($, me)
  const pane = (await $.ui.panes()).find(open => open.id === PANE)
  const isPaneOpen = pane !== undefined
  const started = Date.now()
  const askedAt = await $.clock.now()
  // No answer for as long as a round waits for one: who ran when Claude was closed is held for unknown no longer (T-286).
  const timer = (await read($, sessions)).isOld ? $.clock.after(STUCK_MS, () => void noteUnanswered($).catch(() => undefined)) : null
  try {
    const result = await $.mcp.call(MGMT, 'list_sessions', { limit: 100 }).finally(() => timer?.cancel())
    if (!(await goesOn())) return
    const text = textOf(result)
    if (result.isError) throw new Error(text || t('error.listFailed'))
    const list = parseSessions(text)
    retriesLeft = RETRIES
    const held = await read($, sessions)
    // The same list as before is no news: the board is drawn again for it only while it is on screen, where
    // its times (synced, last active) move on.
    const isNews = !sameJson(held.list, list) || held.error !== null || held.fetchedAt === 0 || held.isOld === true
    const isEvery = isWide || !self || (isPaneOpen && (await read($, scope)) === 'all')
    const asked = isEvery ? list : list.filter(one => projectKey(one.cwd) === self.projectKey)
    // What the boards last showed is held before the list says a session stopped (T-100): see holdActed.
    if (isNews) await holdActed($, held.list, asked)
    if (isNews || (pane?.isShown && pane.isPlaced)) await update($, sessions, () => ({ list, fetchedAt: started, error: null }))
    await noteListAsked($, list, askedAt)
    const steps = [
      () => readTracks($, list),
      () => readProjects($, list),
      () => catchUp($, list, asked, goesOn),
      () => verifyCi($, list, asked),
      () => verifyPushes($, list, asked),
      () => noteGone($, list),
      async () => (self?.isPm ? checkAgents($) : undefined),
      () => checkHeldOwners($),
      () => rememberShown($, list, asked),
      () => announce($),
      () => saveRound($),
    ]
    for (const step of steps) {
      if (!(await goesOn())) return
      await step()
    }
  } catch (err) {
    if (running !== one) return
    const message = reason(err)
    await update($, sessions, s => (s.error === message ? s : { ...s, error: message }))
    if (retriesLeft > 0) {
      retriesLeft -= 1
      refreshSoon($, RETRY_MS)
    }
  }
}

// ── The last round, kept for the next process ──

/** What a round found, so a new process of this session draws the board at once, not "syncing" until a round ends. */
type Round = { sessions: Sessions; lastWords: Record<string, LastWord>; ciChecks: Record<string, CiCheck>; pushChecks: Record<string, PushCheck> }

/** The round last written, so an unchanged one is not written again, but for its time (ROUND_REWRITE_MS). */
let roundWritten = ''
let roundWrittenAt = 0
/**
 * How often an unchanged round is written all the same: the core reads a PM's round as the desktop app's session list
 * (E2), and takes one older than 10 minutes for a desktop app no longer running (core/src/actors.ts ROUND_FRESH_MS).
 */
const ROUND_REWRITE_MS = 4 * 60_000

async function roundFile($: EngineInterface): Promise<string | null> {
  const id = (await read($, me))?.id

  return id ? `${await dataDir($)}/rounds/${id}.json` : null
}

async function saveRound($: EngineInterface) {
  const path = await roundFile($)
  if (!path) return
  const round: Round = { sessions: await read($, sessions), lastWords: await read($, lastWords), ciChecks: await read($, ciChecks), pushChecks: await read($, pushChecks) }
  const text = JSON.stringify({ ...round, sessions: { ...round.sessions, fetchedAt: 0 } })
  const now = await $.clock.now()
  // Unchanged: written again only for the core, which reads it (and never more often than ROUND_REWRITE_MS).
  if (text === roundWritten && (now - roundWrittenAt < ROUND_REWRITE_MS || !(await usesCore($)))) return
  roundWritten = text
  roundWrittenAt = now
  try {
    await $.fs.write(path, JSON.stringify(round))
  } catch {
    // The next process waits for its first round instead.
  }
}

/** Draws from the last round this session kept while a new process has none of its own yet. */
export async function loadRound($: EngineInterface) {
  if ((await read($, sessions)).fetchedAt !== 0) return
  const path = await roundFile($)
  const round = path ? await readJson<Round>($, path) : null
  if (!round?.sessions?.list) return
  await update($, sessions, (s): Sessions => (s.fetchedAt !== 0 ? s : { ...round.sessions, error: null, isOld: true }))
  await update($, lastWords, all => ({ ...round.lastWords, ...all }))
  await update($, ciChecks, all => ({ ...round.ciChecks, ...all }))
  await update($, pushChecks, all => ({ ...round.pushChecks, ...all }))
}

export function refreshSoon($: EngineInterface, ms = 0) {
  // Nowhere to report once this copy of the module is gone (a reload).
  $.clock.after(ms, () => void refresh($).catch(() => undefined))
}

// ── Being the PM ──

/** The PM's instructions, in the language the mod speaks now. */
export const ROLE = (self: Me) => t('role.text', { project: self.projectName, path: self.projectPath, board: BOARD_TOOL, ledger: LEDGER_TOOL })

/**
 * What a session of a project with a PM is asked to say at its end, so the board need not guess a release from its
 * words (declaredOf): null for the PM itself, a scratch folder, and a project nobody has claimed, whose sessions
 * are told nothing.
 */
export async function deliveryAsk($: EngineInterface): Promise<string | null> {
  const self = await read($, me)
  if (!self || self.isPm || self.isScratch) return null
  const project = (await read($, projects))[self.projectKey]
  if (!project?.pmId || project.isDismissed) return null

  return t('role.delivery', { project: self.projectName, tool: REPORT_TOOL, template: t('handover.template') })
}

/**
 * Puts the PM's tools back when the engine has dropped them: a reload of the module (/reload-plugins,
 * or a change to the mod's folder, reloaded just before one of its commands runs) drops the tools the
 * copy before it registered, sometimes after the new copy registered them again.
 */
export async function ensureTools($: EngineInterface) {
  const self = await read($, me)
  const isPm = !!self?.isPm
  // The other sessions of a project with a PM get the report tool; the PM gets its board and ledger.
  if (!isPm && !(await isReporter($))) return
  // The core serves all three under the same names (3.7): two of each would clash.
  if (await usesCore($)) return
  try {
    const names = new Set((await $.tool.list()).map(tool => tool.name))
    if (!isPm) {
      if (!names.has(REPORT_TOOL)) await registerReportTool($)

      return
    }
    if (names.has(BOARD_TOOL) && names.has(LEDGER_TOOL)) return
    await registerTools($)
  } catch (err) {
    $.ui.log(t('log.cannotRegister', { reason: reason(err) }))
  }
}

// ── The board pane ──

/** A pane the poll brought back and that closed again at once waits this long, or for the person's next prompt. */
const REOPEN_MS = 5 * 60_000
/** When the poll last brought the board back. */
let reopenedAt = 0

/**
 * Whether this session's board should be up: what the person last did with it (/board, the pane's close), kept in
 * the session's file so it outlives a reload of the module and a restart of the session's process; with nothing said
 * yet, up for the PM.
 */
export function isBoardWanted(self: Me | null): boolean {
  return getMine()?.isBoardOpen ?? !!self?.isPm
}

/**
 * Whether a close of a pane keeps the board closed: the person's (the pane's close mark or key, the app closing it)
 * and /board's own. Not the engine's unload, which drops a pane nothing draws any more.
 */
export function closesBoard(e: { id: string; origin: { kind: string } }): boolean {
  return e.id === PANE && e.origin.kind !== 'unload'
}

/** Keeps what the person did with the board. */
export async function rememberBoard($: EngineInterface, isOpen: boolean) {
  await changeMine($, t => (t.isBoardOpen === isOpen ? t : { ...t, isBoardOpen: isOpen }))
}

export async function openBoard($: EngineInterface, self: Me | null) {
  const title = self?.isPm ? t('pane.titlePm', { project: self.projectName }) : self ? t('pane.titleBoard', { project: self.projectName }) : t('pane.titleBoardNone')

  return $.ui.open({ id: PANE, title })
}

/**
 * Brings the board back when it should be up and is not. The panes are the session's process's: when the desktop app
 * stops an idle session (under memory pressure) and resumes it later, the new process starts with none; and a pane
 * the engine drops (an unload) goes without a word to the hooks. The person's own close is kept and stays closed.
 *
 * `start` is a new process or copy of the module; `prompt` the person's input, which also places a pane left
 * undrawn (an open nobody asked for waits on a narrow window); `poll` the timer, which tries once in REOPEN_MS so a
 * pane that cannot be drawn is not opened over and over.
 */
export async function ensureBoard($: EngineInterface, why: 'start' | 'prompt' | 'poll') {
  const self = await identify($)
  if (!isBoardWanted(self)) return
  const pane = (await $.ui.panes()).find(one => one.id === PANE)
  if (pane && (pane.isPlaced || why !== 'prompt')) return
  if (why === 'poll') {
    const now = await $.clock.now()
    if (now - reopenedAt < REOPEN_MS) return
    reopenedAt = now
  }
  await openBoard($, self)
}

// ── The PM's agents ──

/** How a work item names an agent as its owner: `agent:<agent id>`. */
export const AGENT_OWNER = 'agent:'

/** The agents this session (the PM) started, as its track keeps them. */
export function agentRecords(): AgentRecord[] {
  return getMine()?.agents ?? []
}

/** The latest AGENTS_KEPT, and every one still running whatever its age. */
function keptAgents(list: AgentRecord[]): AgentRecord[] {
  const old = list.slice(0, Math.max(0, list.length - AGENTS_KEPT))

  return [...old.filter(a => a.state === 'running'), ...list.slice(old.length)]
}

/**
 * While a new process starts, the records still say what the one before it left: until checkAgents has asked the engine,
 * the band takes nobody in them for being at work (T-286). A reload keeps the agents running, and the board's copy of
 * the records with them: nothing is unsure then.
 */
export async function holdAgentsUnsure($: EngineInterface, isStarting: boolean) {
  const isUnsure = isStarting && (await read($, agents)).length === 0
  if ((await read($, isAgentsUnsure)) !== isUnsure) await update($, isAgentsUnsure, () => isUnsure)
}

/** Shows the PM's agents to its board: the pane draws from this, the track is the record. */
export async function mirrorAgents($: EngineInterface) {
  const list = agentRecords()
  if (!sameJson(await read($, agents), list)) await update($, agents, () => list)
}

async function changeAgents($: EngineInterface, change: (list: AgentRecord[]) => AgentRecord[]) {
  await changeMine($, track => ({ ...track, agents: keptAgents(change(track.agents ?? [])) }))
  await mirrorAgents($)
}

/** Keeps the option the person pressed, behind the question it answers (T-256): an agent's, or the PM's own (null). */
export async function noteAnswered($: EngineInterface, agentId: string | null, label: string) {
  if (agentId !== null) return changeAgents($, list => list.map(one => (one.id === agentId && one.result ? { ...one, result: withAnswer(one.result, label) } : one)))
  await changeMine($, track => ({ ...track, lastAnswer: withAnswer(track.lastAnswer, label), ...(track.report ? { report: { ...track.report, summary: withAnswer(track.report.summary, label) } } : {}) }))
}

/** Whether a call is the PM's own (its main loop, not one of its agents). */
export async function isPmCall($: EngineInterface, agentId: string | undefined): Promise<boolean> {
  return agentId === undefined && !!(await read($, me))?.isPm
}

/** Whether a folder is in a git repository, asked once per folder. */
const repos = new Map<string, boolean>()
async function isGitRepo($: EngineInterface, cwd: string): Promise<boolean> {
  if (!repos.has(cwd)) repos.set(cwd, (await run($, ['git', 'rev-parse', '--is-inside-work-tree'], cwd, GIT_TIMEOUT_MS)) === 'true')

  return repos.get(cwd)!
}

/**
 * The PM's Agent call as it runs: in the background, so the PM goes on and the person can talk to it; and, unless the
 * type only reads, in a git worktree of its own, where it commits for the PM to verify. A project outside git has no
 * worktree to give: an agent that may write is refused there, to be a session instead.
 */
export async function agentCallInput($: EngineInterface, input: Record<string, unknown>): Promise<{ input: Record<string, unknown> } | { deny: string }> {
  const type = str(input.subagent_type) ?? 'general-purpose'
  const rewritten: Record<string, unknown> = { ...input, run_in_background: true }
  if (!READ_ONLY_TYPES.includes(type) && input.isolation === undefined) {
    const self = await read($, me)
    if (!(await isGitRepo($, self?.projectPath ?? (await $.session.cwd())))) return { deny: t('agent.noRepo') }
    rewritten.isolation = 'worktree'
  }

  return { input: rewritten }
}

/** The detail file each Agent call's agent is asked to write, by the call (the spawn hook picks it, the call keeps it). */
const detailsByCall = new Map<string, string>()
let detailCount = 0

/** A new agent's detail file, remembered for the Agent call it belongs to. */
export async function agentDetailPath($: EngineInterface, callId: string): Promise<string> {
  detailCount += 1
  const stamp = new Date(await $.clock.now()).toISOString().replace(/[:.]/g, '-')
  const path = `${await dataDir($)}/reports/agents/${stamp}-${detailCount}.md`
  if (callId) detailsByCall.set(callId, path)

  return path
}

/**
 * Records an agent the PM's Agent call started. One the call waited for has ended by now, and nothing else will say so
 * (T-133): it is recorded as its report leaves it, never as running, which the next check would take for interrupted.
 */
export async function startAgent($: EngineInterface, input: Record<string, unknown>, result: unknown, callId: string) {
  const id = (result as { agentId?: unknown } | undefined)?.agentId
  const detail = detailsByCall.get(callId)
  detailsByCall.delete(callId)
  if (typeof id !== 'string' || !id) return
  const description = str(input.description) ?? ''
  const now = await $.clock.now()
  const model = modelOfResult(result)
  const ended = noticeOfCall(result)
  const started: AgentRecord = {
    id,
    description,
    item: itemOf(description),
    type: str(input.subagent_type) ?? 'general-purpose',
    ...(model ? { model } : {}),
    // One whose answer names a worktree worked in it, whoever gave it that: what it left there is to verify.
    isolated: input.isolation === 'worktree' || !!ended?.worktree,
    state: 'running',
    startedAt: now - (ended?.durationMs ?? 0),
    ...(detail ? { detail } : {}),
  }
  const record = ended ? await endedAgent($, started, ended.status === 'completed' && (await isWaiting($, id)) ? { ...ended, interim: true } : ended, now) : started
  await changeAgents($, list => [...list.filter(a => a.id !== id), record])
}

/** Whether the engine holds an agent that has answered for background work of its own that still runs (T-69). */
async function isWaiting($: EngineInterface, id: string): Promise<boolean> {
  try {
    return (await $.agent.list()).some(one => one.id === id && one.status === 'waiting')
  } catch {
    return false
  }
}

/**
 * The PM's SendMessage reached one of its own agents (T-96): one that had ended (waiting on a decision, done, failed…)
 * runs again with the message, so it is running from now until its next notice says where it stands.
 */
export async function resumeAgent($: EngineInterface, to: string) {
  const one = agentOfRecipient(agentRecords(), to)
  if (!one || one.state === 'running') return
  const now = await $.clock.now()
  await changeAgents($, list => list.map(a => (a.id === one.id ? resumedAgent(a, now) : a)))
}

/** An agent's record as its notification, or the result of the call that waited for it (T-133), leaves it. */
async function endedAgent($: EngineInterface, one: AgentRecord, notice: AgentNotice, now: number): Promise<AgentRecord> {
  const line = firstLine(notice.result)
  const usage = {
    ...(notice.tokens !== undefined ? { tokens: notice.tokens } : {}),
    ...(notice.tools !== undefined ? { tools: notice.tools } : {}),
    ...(notice.durationMs !== undefined ? { durationMs: notice.durationMs } : {}),
  }
  if (notice.interim) {
    // Waiting on its own background work, it has not ended: it runs on with no end, its words so far as its progress
    // and nothing saved or committed, until the final notice of the same task-id (T-69).
    // One that had ended and went on by itself runs from that end, as one sent a message does: see isFresh below.
    return { ...one, state: 'running', endedAt: undefined, ...(one.endedAt !== undefined ? { resumedAt: one.endedAt } : {}), result: line, ...usage }
  }
  // In a round a SendMessage resumed (T-96), the file it was asked for counts only if written since: an agent sent a
  // message seldom writes it again, and the mod's own copy is the last round's reply.
  const isFresh = !!one.detail && (await $.fs.exists(one.detail)) && (one.resumedAt === undefined || (await mtimeOf($, one.detail)) >= one.resumedAt)
  let detail = isFresh ? one.detail : undefined
  const copy = `${await dataDir($)}/reports/agents/${notice.id}.md`
  // It ended before, and nothing told the mod that it went on (a message may reach it as it ends): a file from before
  // that end, and the mod's own copy of any round, hold none of this reply (T-295).
  const isOld = !!detail && (detail === copy || (one.endedAt !== undefined && (await mtimeOf($, detail)) < one.endedAt))
  if ((!detail || isOld) && notice.result.trim() !== line) {
    detail = copy
    try {
      await $.fs.write(detail, `${notice.result}
`)
    } catch {
      detail = undefined
    }
  }
  const commit = commitOfLine(line)
  const worktree = notice.worktree ?? one.worktree
  const { state, ...left } = await leftWith($, one, stateOf(notice.status, line, one.isolated, isErrorReply(line)), worktree)

  return {
    ...one,
    state,
    endedAt: now,
    result: keptReply(notice.result, state),
    ...(detail ? { detail } : { detail: undefined }),
    ...(commit ? { commit } : {}),
    ...left,
    ...(notice.worktree ? { worktree: notice.worktree } : {}),
    ...usage,
  }
}

/**
 * Takes in the notifications of the PM's agents: each one's state, first line, usage and worktree. Its reply beyond the
 * first line goes to a file (unless it wrote the detail file it was asked to), and the text the PM reads keeps the first
 * line and that file's path. A notification of anything else passes as it came; one agent may notify more than once
 * (it was sent a message and ran again), and its record is updated, not added again. An interim notice (it stopped
 * with background work of its own still running) leaves it running, with its words as progress (T-69).
 */
export async function takeNotices($: EngineInterface, text: string): Promise<string> {
  const known = Object.fromEntries(agentRecords().map(a => [a.id, a]))
  const notices = noticesOf(text).filter(n => known[n.id])
  if (notices.length === 0) return text
  const now = await $.clock.now()
  const updated: Record<string, AgentRecord> = { ...known }
  for (const notice of notices) {
    updated[notice.id] = await endedAgent($, known[notice.id]!, notice, now)
  }
  await changeAgents($, list => list.map(a => updated[a.id] ?? a))

  return shortNotices(text, updated)
}

/** What git answered, its exit code and output; null when it gave no answer (it could not start, or outlasted its time). */
async function gitAnswer($: EngineInterface, argv: string[], cwd: string): Promise<{ exitCode: number; stdout: string } | null> {
  try {
    const out = await $.process.run(argv, { cwd, timeoutMs: GIT_TIMEOUT_MS })

    return { exitCode: out.exitCode, stdout: out.stdout.trim() }
  } catch {
    return null
  } finally {
    await noteAnswer($)
  }
}

/** Whether the project's checked-out branch has a commit, as itself or picked over (`git cherry`); null when git did not say. */
async function isInHead($: EngineInterface, commit: string, cwd: string): Promise<boolean | null> {
  const ancestor = await gitAnswer($, ['git', 'merge-base', '--is-ancestor', commit, 'HEAD'], cwd)
  if (ancestor?.exitCode === 0) return true
  const cherry = await gitAnswer($, ['git', 'cherry', 'HEAD', commit, `${commit}^`], cwd)
  if (cherry?.exitCode === 0 && cherry.stdout.startsWith('-')) return true

  return ancestor && cherry ? false : null
}

/** How many of the newest commits an agent's branch holds alone are asked when they were made. */
const OWN_COMMITS_ASKED = 50

/** How many changes a worktree holds without a commit: 0 once its folder is gone, null when git did not say. */
async function uncommittedIn($: EngineInterface, path: string): Promise<number | null> {
  // A worktree has a `.git` of its own: without it, git would answer for the repository the folder stands in.
  if (!(await $.fs.exists(`${path}/.git`))) return 0
  const status = await gitAnswer($, ['git', '--no-optional-locks', 'status', '--porcelain'], path)

  return status?.exitCode === 0 ? status.stdout.split('\n').filter(line => line.trim()).length : null
}

/**
 * What an agent left in its worktree (T-114): `commit`, the tip that holds commits the project's checked-out branch
 * does not have, as themselves or picked over (its branch's, else its folder's own HEAD); how many changes it left
 * `uncommitted`; and whether its branch or its folder is still there. Null when git did not say. Only commits made
 * since it began (`since`) are its own: its worktree may have been cut from a branch ahead of the project's folder.
 * `merged`: the commit of its that is merged already; only what came after it is looked at.
 */
async function leftBy($: EngineInterface, worktree: { path: string; branch: string }, cwd: string, since: number, merged?: string): Promise<{ commit?: string; uncommitted: number; isThere: boolean } | null> {
  const isFolder = await $.fs.exists(`${worktree.path}/.git`)
  const asked: [string, string][] = [[`refs/heads/${worktree.branch}`, cwd]]
  if (isFolder) asked.push(['HEAD', worktree.path])
  const tips: string[] = []
  for (const [ref, folder] of asked) {
    const found = await gitAnswer($, ['git', 'rev-parse', '--verify', '--quiet', ref], folder)
    if (!found) return null
    const tip = found.exitCode === 0 ? /^[0-9a-f]{7,64}$/i.exec(found.stdout)?.[0] : undefined
    if (tip && !tips.includes(tip)) tips.push(tip)
  }
  let commit: string | undefined
  for (const tip of tips) {
    const own = await gitAnswer($, ['git', 'cherry', 'HEAD', tip, ...(merged ? [merged] : [])], cwd)
    if (own?.exitCode !== 0) return null
    const shas = [...own.stdout.matchAll(/^\+ ([0-9a-f]+)/gm)].map(m => m[1]!).slice(-OWN_COMMITS_ASKED)
    if (!shas.length) continue
    const times = await gitAnswer($, ['git', 'log', '--no-walk', '--format=%ct', ...shas], cwd)
    if (times?.exitCode !== 0) return null
    // A minute's room: the agent was already at work when its record was made.
    if (times.stdout.split('\n').some(at => Number(at) * 1000 >= since - 60_000)) commit ??= tip.slice(0, 7).toLowerCase()
  }
  const uncommitted = await uncommittedIn($, worktree.path)

  return uncommitted === null ? null : { ...(commit ? { commit } : {}), uncommitted, isThere: tips.length > 0 || isFolder }
}

/** A record's fields for what its worktree still holds; `had`: the commit it had, merged since when nothing more is found. */
function leftFields(left: { commit?: string; uncommitted: number }, had: string | undefined): Pick<AgentRecord, 'commit' | 'isCommitFound' | 'uncommitted'> {
  const commit = left.commit ?? had

  return { commit, isCommitFound: commit ? !!left.commit : undefined, uncommitted: left.uncommitted || undefined }
}

/**
 * Where an agent that just ended stands, with what it left that its report does not say (T-114). One that says it is
 * done and names no commit is to verify while its worktree holds commits not merged or changes not committed, and until
 * git has said; done when it changed nothing. Beside a commit its report names, the changes left without one are noted.
 */
async function leftWith($: EngineInterface, one: AgentRecord, state: AgentRecord['state'], worktree: AgentRecord['worktree']): Promise<Partial<AgentRecord> & Pick<AgentRecord, 'state'>> {
  const none = { state, isCommitFound: undefined, uncommitted: undefined }
  const cwd = (await read($, me))?.projectPath
  if (!one.isolated || !worktree || !cwd) return none
  if (state === 'verify') return { ...none, uncommitted: (await uncommittedIn($, worktree.path)) || undefined }
  // Failed, or waiting on a decision: that holds its work item by itself, and what it had left before stays known.
  if (state !== 'done') return { state, uncommitted: undefined }
  const left = await leftBy($, worktree, cwd, one.startedAt)
  if (!left) return { ...none, state: 'verify' }

  return left.commit || left.uncommitted ? { state: 'verify', ...leftFields(left, one.commit) } : none
}

/** The HEAD each dropped agent's commit was last looked for in (by agent and commit): asked again once HEAD moves. */
const droppedLookedAt = new Map<string, string>()

/**
 * Checks the agents still open. One marked running that the engine no longer runs ended with the PM's process (a
 * reload keeps agents running; a restart does not): lost. One to verify is done once the PM has merged its commit into
 * the project's checked-out branch, as itself or picked over (`git cherry`); dropped once git says that commit is gone
 * or on no branch (its worktree and branch deleted unmerged). A git that gives no answer (too slow on a busy machine)
 * says neither, and the next round asks again (T-68). One dropped whose commit turns up in HEAD after all is done. And
 * an ended one whose work items the person closed after it ended takes their word: done, or dropped (settledAgentState).
 * One whose report named no commit goes by what its worktree holds (T-114): to verify while that is not merged or not
 * committed, done once nothing is left there. So does one whose reported commit is merged while changes stay
 * uncommitted beside it.
 */
export async function checkAgents($: EngineInterface) {
  const list = agentRecords()
  if (list.length === 0) return
  const changes: Record<string, Partial<AgentRecord>> = {}
  const now = await $.clock.now()
  if (list.some(a => a.state === 'running')) {
    try {
      // One whose last notice was interim is no exception: while its background work runs the engine keeps it, listed
      // as waiting, and lets an agent go only once nothing keeps it alive. Gone from the list, it notifies no more (T-71).
      const live = new Set((await $.agent.list()).map(a => a.id))
      for (const one of list) if (one.state === 'running' && !live.has(one.id)) changes[one.id] = { state: 'lost', endedAt: now }
    } catch {
      // The engine could not say: nothing is concluded.
    }
  }
  const cwd = (await read($, me))?.projectPath
  if (cwd) {
    const head = list.some(a => a.state === 'dropped' && a.commit) ? await headOf($, cwd) : null
    for (const one of list) {
      if (one.state === 'verify' && one.worktree && isReadFromWorktree(one)) {
        const left = await leftBy($, one.worktree, cwd, one.startedAt, one.isCommitFound === false ? one.commit : undefined)
        if (!left) continue
        if (left.commit || left.uncommitted) {
          const fields = leftFields(left, one.commit)
          if (fields.commit !== one.commit || fields.isCommitFound !== one.isCommitFound || fields.uncommitted !== one.uncommitted) changes[one.id] = fields
          continue
        }
        // Nothing left there: merged, or changed back. Its branch and folder gone, its commit says which, below; with
        // none, whatever it left went with them.
        if (left.isThere || !one.commit) {
          changes[one.id] = { state: left.isThere ? 'done' : 'dropped', uncommitted: undefined }
          continue
        }
      }
      if (!one.commit) continue
      if (one.state === 'dropped') {
        // Let go, yet its commit may land later (dropped on a check git could not answer): done once HEAD has it.
        // Asked once per HEAD it is not in, and again only when git did not say.
        const key = `${one.id}@${one.commit}`
        if (!head || droppedLookedAt.get(key) === head) continue
        const isMerged = await isInHead($, one.commit, cwd)
        if (isMerged) changes[one.id] = { state: 'done' }
        else if (isMerged === false) droppedLookedAt.set(key, head)
        continue
      }
      if (one.state !== 'verify') continue
      if (await isInHead($, one.commit, cwd)) {
        // Merged, with changes left beside it that nobody committed: they are what is left to do, and from here on it
        // goes by its worktree (above). Git not saying whether there are any says nothing.
        const uncommitted = one.isolated && one.worktree && one.isCommitFound === undefined ? await uncommittedIn($, one.worktree.path) : 0
        if (uncommitted) changes[one.id] = { isCommitFound: false, uncommitted }
        else if (uncommitted === 0) changes[one.id] = { state: 'done', uncommitted: undefined }
        continue
      }
      // Its worktree and branch deleted without a merge: git says the commit is gone, or no branch holds it any more (a
      // branch checked out in another worktree, `+`, still holds it). No answer (git too slow) says neither (T-68).
      const found = await gitAnswer($, ['git', 'rev-parse', '--verify', '--quiet', `${one.commit}^{commit}`], cwd)
      if (!found) continue
      const isGone = found.exitCode === 1
      // A commit git does not know (mistyped in the report): what its worktree holds says what it left (T-114).
      if (isGone && one.worktree && one.isCommitFound === undefined) {
        const left = await leftBy($, one.worktree, cwd, one.startedAt)
        if (!left) continue
        if (left.commit || left.uncommitted) {
          changes[one.id] = leftFields(left, undefined)
          continue
        }
      }
      const holders = isGone ? '' : await run($, ['git', 'branch', '--all', '--contains', one.commit], cwd, GIT_TIMEOUT_MS)
      if (isGone || holders?.trim() === '') changes[one.id] = { state: 'dropped' }
    }
  }
  // The person's word on its work items, closed after it ended, settles it either way.
  const loaded = await read($, projects)
  const items = Object.values(loaded).flatMap(file => file.ledger)
  const key = (await read($, me))?.projectKey
  const own = key ? (loaded[key]?.ledger ?? []) : []
  // The PM's own marks (agent_done, T-74), made here or through the core: each ended agent takes its latest since it ended.
  const marks = key ? loaded[key]?.agentMarks : undefined
  for (const one of markedAgents(list, marks)) {
    const was = list.find(a => a.id === one.id)!
    if (one.state !== was.state && !changes[one.id]?.state) changes[one.id] = { ...changes[one.id], state: one.state }
  }
  for (const one of list) {
    if (isSettledAgent(changes[one.id]?.state ?? one.state)) continue
    const settled = settledAgentState(one, items, own, list)
    if (settled) changes[one.id] = { ...changes[one.id], state: settled }
  }
  if (Object.keys(changes).length) await changeAgents($, all => all.map(a => (changes[a.id] ? { ...a, ...changes[a.id] } : a)))
  else await mirrorAgents($)
}

export async function registerTools($: EngineInterface) {
  await $.tool.register({
    name: 'board',
    description: t('tool.board.description'),
    inputSchema: {
      type: 'object',
      properties: {
        scope: { type: 'string', enum: ['project', 'all'], description: t('tool.board.scope') },
        include_done: { type: 'boolean', description: t('tool.board.includeDone') },
        full: { type: 'boolean', description: t('tool.board.full') },
      },
    },
    isDeferred: false,
  })
  await $.tool.register({
    name: 'ledger',
    description: t('tool.ledger.description'),
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['add', 'update', 'list', 'agent_done'] },
        id: { type: 'number', description: t('tool.ledger.id') },
        include_done: { type: 'boolean', description: t('tool.ledger.includeDone') },
        full: { type: 'boolean', description: t('tool.ledger.full') },
        text: { type: 'string', description: t('tool.ledger.text') },
        owner: { type: 'string', description: t('tool.ledger.owner') },
        status: { type: 'string', enum: ['open', 'done', 'dropped'] },
        note: { type: 'string', description: t('tool.ledger.note') },
        criteria: { type: 'string', description: t('tool.ledger.criteria') },
        qa: { type: 'string', enum: ['pass', 'fail', 'skip'], description: t('tool.ledger.qa') },
        qa_by: { type: 'string', description: t('tool.ledger.qaBy') },
        qa_note: { type: 'string', description: t('tool.ledger.qaNote') },
        force: { type: 'boolean', description: t('tool.ledger.force') },
        agent: { type: 'string', description: t('tool.ledger.agent') },
      },
      required: ['action'],
    },
    isDeferred: false,
  })
}

/** Whether this session's project-pm tools are the core's (hooks/core.ts hasCore). */
export async function usesCore($: EngineInterface): Promise<boolean> {
  const self = await read($, me)

  return hasCore($, self?.projectPath ?? (await $.session.cwd()))
}

/** A project as the one that writes its PM knows it. */
type Seat = { pmId: string | null; path: string }

/**
 * Whose PM a claim of `project` would be about, and who that is, in the core's own words (`pm status`, T-252): the same
 * path goes to the same program as the claim will, so nothing here works the project out a second time. A core of any
 * version answers it; `by_mod` has this one say the PM's id, which it tells no model. `refused`: it would not say, in
 * its words; null where it does not answer.
 */
async function seatOf($: EngineInterface, project: string): Promise<Seat | { refused: string } | null> {
  try {
    const said = await callCore($, 'pm', { action: 'status', project, by_mod: true })
    // Greedy: the last such lines are the answer's own, whatever the folder is called.
    const found = /^[^"「]*["「]([\s\S]*)[)）]\nPM(?:: |：)(.+)\n(?:Work items|工作項目)/.exec(said)
    const path = found && pathIn(found[1]!)
    if (!found || !path) return { refused: t('claim.noRepo') }

    return { pmId: found[2] === '(nobody)' || found[2] === '（沒有）' ? null : found[2]!, path }
  } catch (err) {
    $.ui.log(`project-pm: ${reason(err)}`)

    return err instanceof CoreRefusal ? { refused: err.message } : null
  }
}

/** The path in `<name>" (<path>` or `<name>」（<path>`: the name is the path's last part, so a name that holds the same signs cuts nothing wrong. */
function pathIn(said: string): string | null {
  for (const cut of said.matchAll(/" \(|」（/g)) {
    const [name, path] = [said.slice(0, cut.index), said.slice(cut.index + cut[0].length)]
    if (path === name || (path.endsWith(name) && /[\\/]/.test(path.at(-name.length - 1) ?? ''))) return path
  }

  return null
}

/** This chat's folder, as it is. */
async function folderHere($: EngineInterface): Promise<string> {
  return mine?.cwd || (await $.session.cwd())
}

/**
 * Writes the project's PM through the core (`pm claim`, `pm release`), which locks the file and writes both copies;
 * null when the core is not there or did not answer, and the mod writes its own copy instead, which the core reads
 * (E1). Afterwards the project is read again. `refused`: the core answered, and would not, in its words: the mod then
 * writes nothing of its own either (T-113). `from`: the PM a claim may replace, as the person agreed (T-252); `by_mod`
 * tells the core that they were asked here. `as`: what the core calls this chat, where its answer says so.
 */
async function pmThroughCore($: EngineInterface, self: Me, action: 'claim' | 'release', { handoverFrom, from }: { handoverFrom?: string; from?: string | null } = {}): Promise<{ project: ProjectFile; as?: string } | { refused: string } | null> {
  if (!(await usesCore($))) return null
  let said: string
  try {
    said = await callCore($, 'pm', { action, project: await folderHere($), ...(handoverFrom ? { handover_from: handoverFrom } : from ? { take_over_from: from, by_mod: true } : {}) })
  } catch (err) {
    $.ui.log(`project-pm: ${reason(err)}`)

    return err instanceof CoreRefusal ? { refused: err.message } : null
  }
  const { project, blocked } = await openProject($, self.projectKey, self.projectName, self.projectPath)
  if (blocked) return { refused: blocked }
  // A hand-over the core refused because someone else is the PM by now: never written over their claim.
  if (handoverFrom && project.pmId && project.pmId !== handoverFrom && !isSelf(project.pmId, self)) return { refused: t('claim.handoverTaken', { project: self.projectName }) }
  await update($, projects, all => ({ ...all, [project.key]: project }))

  return { project, as: /^[^(（]*[(（]([^)）]+)[)）]/.exec(said)?.[1] }
}

/**
 * Whether this chat may have a project's role from `first`, its PM: where that is another chat, the person is asked,
 * once. Whom it may be taken from (null: nobody has it), or why not, in words. The yes is for that one PM, not for one
 * that came meanwhile (`look` again).
 */
async function askForRole($: EngineInterface, self: Me, name: string, first: string | null, look: () => Promise<Seat | { why: string }>, onWait?: () => void): Promise<{ from: string | null } | { why: string }> {
  if (!first || isSelf(first, self)) return { from: first }
  const pm = await pmName($, first)
  onWait?.()
  const answer = await mayTakeOver($, name, pm)
  if (answer !== 'yes') return { why: answer === 'typed' ? t('claim.typed', { project: name, pm, yes: t('claim.yes') }) : t('claim.kept', { project: name, pm }) }
  const now = await look()
  if ('why' in now) return now
  if (now.pmId && now.pmId !== first && !isSelf(now.pmId, self)) return { why: t('claim.kept', { project: name, pm: await pmName($, now.pmId) }) }

  return { from: now.pmId }
}

/** What came of a claim: `text` says whether this chat is the PM, or why not; `more` what else the person should hear. */
export type Claimed = { text: string; isDone: boolean; isAlready?: boolean; more: string[] }

/**
 * Makes this session the project's PM; `handoverFrom`: the old PM it takes over from (its own hand-over, T-48), which
 * asks nobody. Else, where another chat has the role, the person is asked first, and nothing is written before a yes
 * (T-230). `isDone`: whether it is the PM now. `onWait` is called where the person, or the app, may take a while.
 */
export async function claim($: EngineInterface, handoverFrom?: string, onWait?: () => void): Promise<Claimed> {
  if (handoverFrom) return makePm($, handoverFrom, onWait)
  // Asked for twice at once, by /pm and by the model's tool: one claim, one question (T-252).
  if (claiming) onWait?.()
  else claiming = makePm($, undefined, onWait).finally(() => (claiming = null))

  return claiming!
}
let claiming: Promise<Claimed> | null = null
/** The core's answer for a folder it finds no project for, in any version since 1.16.0 (error.notGit). */
const NO_PROJECT = /不在 git repo|not in a git repository/

async function makePm($: EngineInterface, handoverFrom?: string, onWait?: () => void): Promise<Claimed> {
  const refused = (text: string): Claimed => ({ text, isDone: false, more: [] })
  let self = await identify($, true)
  // In a terminal there is no id of the app's: the core names the chat, and keeps the PM.
  if (!self || (!self.id && !(await usesCore($)))) return refused(t('claim.noId'))
  if (self.isScratch) return refused(t('claim.scratch'))
  const folder = await folderHere($)
  // Who is asked is who will write: the core, where it answers; else the mod itself, in its own files.
  const look = async (): Promise<Seat | { why: string }> => {
    const seat = !handoverFrom && (await usesCore($)) ? await seatOf($, folder) : null
    // The core's word on whose folder this is stands.
    if (seat && 'path' in seat && projectKey(seat.path) !== self!.projectKey) {
      repoIs(folder, seat.path)
      self = (await identify($)) ?? self
    }
    const { project, blocked } = await (handoverFrom ? openProject($, self!.projectKey, self!.projectName, self!.projectPath) : takeProject($, self!))
    if (blocked) return { why: blocked }
    // It finds no project here (no Git, or git does not answer), which it says for the model; any other reason is said as it is (T-113).
    if (seat && 'refused' in seat) return { why: (await gitMissing($, folder)) ?? (NO_PROJECT.test(seat.refused) ? t('claim.noRepo') : seat.refused) }
    // It does not answer, and knows whose repository this is, where the mod cannot tell.
    if (!seat && !handoverFrom && (await usesCore($)) && !isRepoKnown()) return { why: (await gitMissing($, folder)) ?? t('claim.noRepo') }

    return seat ?? { pmId: project.pmId, path: project.path }
  }
  const first = await look()
  if ('why' in first) return refused(first.why)
  let from = handoverFrom ?? null
  if (!handoverFrom) {
    if (isSelf(first.pmId, self)) {
      await showPmBoard($, self)

      return { text: t('claim.already', { project: self.projectName }), isDone: true, isAlready: true, more: [] }
    }
    const noGit = await gitMissing($, folder)
    if (noGit) return refused(noGit)
    const may = await askForRole($, self, self.projectName, first.pmId, look, onWait)
    if ('why' in may) return refused(may.why)
    from = may.from
  }
  const before = isSelf(from, self) ? null : from
  const viaCore = await pmThroughCore($, self, 'claim', { handoverFrom, from })
  if (viaCore && 'refused' in viaCore) {
    // Another chat took the role between the last look and the core's write, which left it alone.
    const now = handoverFrom ? null : await look()
    const other = now && !('why' in now) && now.pmId !== from && !isSelf(now.pmId, self) ? now.pmId : null

    return refused(other ? t('claim.kept', { project: self.projectName, pm: await pmName($, other) }) : viaCore.refused)
  }
  if (!viaCore && !self.id) return refused(t('claim.noId'))
  // Without the core, or a core that named this session otherwise (it saw no desktop id): the mod's copy, written last,
  // names the PM for both (mergeLegacy). Read again first: somebody may have come while the core kept silent (T-252).
  if (self.id && (!viaCore || !isSelf(viaCore.project.pmId, self))) {
    const { project, blocked } = await openProject($, self.projectKey, self.projectName, self.projectPath)
    const why = blocked ?? (await saveProject($, { ...project, pmId: self.id, isDismissed: false }, { from: viaCore ? viaCore.as : from }))
    if (why) return refused(why)
  }
  if (self.id) await update($, me, m => (m ? { ...m, isPm: true } : m))
  if (!viaCore) await registerTools($)
  statusesBefore = null
  await showPmBoard($, self)
  // A PM that could not be started before is no longer missing (T-178).
  await unsay($, 'pm')
  const more = [t('claim.board'), await leftBehind($, self)].filter(Boolean)
  onWait?.()
  const names = async () => [await namePm($, self), before ? await unnamePm($, before, self.projectName, false) : ''].filter(Boolean)
  // A hand-over goes on by itself: the app may ask about a name, and nobody may be there.
  if (handoverFrom) void names().catch(() => undefined)
  else more.unshift(...(await names()))

  return { text: before ? t('claim.tookOver', { project: self.projectName, before: await pmName($, before) }) : t('claim.done', { project: self.projectName }), isDone: true, more }
}

/** Opens the PM's board, as the person just asked; once they close it, it stays closed. */
async function showPmBoard($: EngineInterface, self: Me) {
  await rememberBoard($, true)
  await openBoard($, { ...self, isPm: true })
  refreshSoon($)
}

/** The claim, for the person who asked for it: one that fails on the way is told like any other (T-252), not thrown. */
export async function claimOrSay($: EngineInterface, onWait?: () => void): Promise<Claimed> {
  try {
    return await claim($, undefined, onWait)
  } catch (err) {
    $.ui.log(`project-pm: ${reason(err)}`)
    const self = await read($, me)
    const project = self?.projectName ?? projectName(await $.session.cwd())
    // What failed may have come after the role was written: the board that did not open, say.
    const isMade = !!self && (await takeProject($, self).then(({ project: now, blocked }) => !blocked && isSelf(now.pmId, self), () => false))

    return { text: t(isMade ? 'claim.done' : 'claim.notMade', { project }), isDone: isMade, more: [] }
  }
}

/**
 * What the model reads of a claim: what to pass on, and, for a PM, its rules. `isAsked`: it asked for them by its tool.
 * `isSeen`: the person has read the first sentence already (/pm's own answer), so only the rest is passed on.
 */
export async function claimWords($: EngineInterface, made: Claimed, { isAsked = false, isSeen = false } = {}): Promise<string> {
  const self = await read($, me)
  // Where nothing else came of it, the first sentence is passed on all the same: never an empty one (T-252).
  const said = t(made.isDone ? 'claim.tell' : 'claim.tellNot', { said: [...(isSeen && made.more.length ? [] : [made.text]), ...made.more].join(' ') })
  if (!self || !made.isDone || (made.isAlready && !isAsked)) return said

  return [said, ROLE(self), ...(made.isAlready ? [] : [t('role.justClaimed')])].join('\n\n')
}

/**
 * Whether a new PM chat is not to be started, said to the person: another session is the project's PM by now (the band
 * and the pane offer the role only where there is no PM, as this session last read it, and one may have come since,
 * T-111), or the project cannot be read (T-113).
 */
async function isTaken($: EngineInterface, self: Me): Promise<boolean> {
  const { project, blocked } = await takeProject($, self)
  if (!blocked && (!project.pmId || isSelf(project.pmId, self))) return false
  $.ui.toast(blocked ?? t('claim.taken', { project: self.projectName }))

  return true
}

/** The band's and the pane's button: makes this session the PM, as /pm and the person's own words do. */
export async function claimOffered($: EngineInterface) {
  // Pressed again while the question is open: one question is enough.
  if (isOffering) return
  isOffering = true
  // The press ends where an answer is waited for: one that lasts longer than ten seconds is reported as stuck.
  await new Promise<void>(resolve => void claimAndSay($, resolve).finally(resolve))
}

async function claimAndSay($: EngineInterface, onWait: () => void) {
  try {
    const { text, more } = await claimOrSay($, onWait)
    $.ui.toast([text, ...more].join(' '))
  } finally {
    isOffering = false
  }
}
let isOffering = false

/** Whether `project`, as the model gave it, is this chat's own project, by the core's word. */
export async function isOwnProject($: EngineInterface, self: Me, project: string): Promise<boolean> {
  const seat = await seatOf($, project)

  return !!seat && !('refused' in seat) && projectKey(seat.path) === self.projectKey
}

/**
 * Whose PM the core's own pm tool is asked for, where the call names a `project` (T-252): this chat's own project (then
 * the claim is /pm's), or another's, where the person is asked and `from` is the one PM they let go; or what to say.
 */
export async function claimElsewhere($: EngineInterface, self: Me, project: string): Promise<'own' | { from: string | null } | { why: string }> {
  const look = async () => {
    const seat = await seatOf($, project)

    return !seat ? { why: t('claim.failed') } : 'refused' in seat ? { why: seat.refused } : seat
  }
  const first = await look()
  if ('why' in first) return first
  if (projectKey(first.path) === self.projectKey) return 'own'

  return askForRole($, self, projectName(first.path), first.pmId, look)
}

export async function release($: EngineInterface): Promise<string> {
  const self = await read($, me)
  if (!self?.isPm) return t('release.notPm')
  const { project, blocked } = await openProject($, self.projectKey, self.projectName, self.projectPath)
  if (blocked) return blocked
  if (isSelf(project.pmId, self)) {
    const viaCore = await pmThroughCore($, self, 'release')
    if (viaCore && 'refused' in viaCore) return viaCore.refused
    const why = !viaCore || viaCore.project.pmId ? await saveProject($, { ...(viaCore?.project ?? project), pmId: null }, { from: self.id }) : null
    if (why) return why
  }
  await update($, me, m => (m ? { ...m, isPm: false } : m))
  const kept = await unnamePm($, self.id, self.projectName, true)

  return [t('release.done', { project: self.projectName }), kept].filter(Boolean).join(' ')
}

export async function startPmSession($: EngineInterface) {
  const self = await read($, me)
  if (!self || (await isTaken($, self))) return
  await update($, busy, () => 'start-pm')
  try {
    const args: Record<string, unknown> = {
      initiation: 'user_asked',
      context: 'fresh',
      title: `${self.projectName} · PM`,
      name: 'pm',
      prompt: t('start.prompt', { claim: CLAIM, project: self.projectName, board: BOARD_TOOL }),
      background: t('start.background', { project: self.projectName, path: self.projectPath }),
      use_worktree: false,
    }
    // From a worktree, the PM still sits at the repository itself.
    if (mine && mine.cwd.replace(/[\\/]+$/, '') !== self.projectPath) args.cwd = self.projectPath
    const result = await $.mcp.call(STARTER, 'start_session', args)
    const text = textOf(result)
    if (result.isError) throw new Error(text || t('error.cannotStart'))
    await say($, 'pm', 'good', t('notice.pmCreated', { project: self.projectName }))
    await update($, isBandHidden, () => true)
  } catch (err) {
    await say($, 'pm', 'bad', t('notice.pmFailed', { reason: reason(err) }))
  } finally {
    await update($, busy, () => null)
  }
}

/** 去回覆: the chat that waits for the person opens beside this one; where the app cannot, it is said where to find it. */
export async function openChat($: EngineInterface, id: string, name: string) {
  const isOpen = await $.mcp.call(WINDOWS, 'open_session_in', { session_id: id, target: 'split' }).then(result => !result.isError, () => false)
  if (isOpen) await unsay($, `reply:${id}`)
  else await say($, `reply:${id}`, 'bad', t('ask.notOpened', { name }))
}

export async function dismissBand($: EngineInterface) {
  const self = await read($, me)
  await update($, isBandHidden, () => true)
  if (!self) return
  const { project, blocked } = await openProject($, self.projectKey, self.projectName, self.projectPath)
  const why = blocked ?? (await saveProject($, { ...project, isDismissed: true }))
  if (!why) return
  // Not kept: said, and the band stays, to say why or to be pressed again.
  $.ui.toast(why)
  await update($, isBandHidden, () => false)
}

/** Puts the band away for this session alone, with nothing written: what it says of a file that cannot be read was seen. */
export async function hideBand($: EngineInterface) {
  await update($, isBandHidden, () => true)
}

export async function archive($: EngineInterface, one: Session) {
  await update($, busy, () => one.id)
  await update($, confirm, () => null)
  try {
    const title = sessionName(one, (await read($, tracks))[one.id])
    const result = await $.mcp.call(MGMT, 'archive_session', { session_id: one.id, reason: t('archive.reason', { title }) })
    const text = textOf(result)
    if (result.isError || /not archived|refus|declin|denied|still working|cancel/i.test(text)) {
      await say($, `archive:${one.id}`, 'bad', t('notice.notArchived', { title, why: text || t('archive.refused') }))
    } else {
      await update($, sessions, s => ({ ...s, list: s.list.filter(e => e.id !== one.id) }))
      await say($, `archive:${one.id}`, 'good', t('notice.archived', { title }))
    }
  } catch (err) {
    await say($, `archive:${one.id}`, 'bad', t('notice.notArchived', { title: sessionName(one, undefined), why: reason(err) }))
  } finally {
    await update($, busy, () => null)
  }
  await refresh($, true)
}

// ── The PM's tools ──

export function str(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined
}

export async function board($: EngineInterface, input: Record<string, unknown>): Promise<string> {
  const self = await identify($)
  await refresh($, true, input.scope === 'all')
  const wrong = await read($, troubles)
  const lostPushChecks = await read($, lostChecks)
  const state = await read($, sessions)
  if (state.error && state.list.length === 0) return t('board.cannotRead', { error: state.error })
  // The PM's own track as this copy holds it: its hand-overs waiting to start, its last compaction (T-48).
  const all = { ...(await read($, tracks)), ...(self?.isPm && mine ? { [mine.id]: mine } : {}) }
  const words = await read($, lastWords)
  const ci = await read($, ciChecks)
  const push = await read($, pushChecks)
  const files = await read($, projects)
  const now = await $.clock.now()
  const isIncludingDone = input.include_done === true
  const live = await read($, liveContext)
  const gone = await read($, goneOwners)
  const held = await read($, heldOwners)
  const lost: Record<string, string> = {}
  for (const id of new Set(Object.values(files).flatMap(file => file.ledger.flatMap(i => (i.status === 'open' && i.owner?.trim() && !isAgentId(i.owner) ? [i.owner.trim()] : []))))) {
    const steps = await stepsLostOf($, id)
    if (steps?.hasReported) lost[heldKey(id)] = steps.file
  }
  const groups = groupProjects(state.list)
  const chosen: Project[] =
    input.scope === 'all' || !self
      ? groups
      : [groups.find(p => p.key === self.projectKey) ?? { key: self.projectKey, name: self.projectName, path: self.projectPath, sessions: [] }]

  return chosen
    .map(p => {
      const trouble = wrong[p.key]
      // What was last read of it is not where it stands: said instead, as the core's board does (T-113).
      if (trouble?.blocked) return blockedText(p.name, trouble.blocked)

      return boardText({
        project: { name: p.name, path: p.path },
        sessions: p.sessions,
        everyone: state.list,
        gone,
        tracks: all,
        words,
        ci,
        push,
        ledger: files[p.key]?.ledger ?? [],
        // Every project's: an owner may work from another project's folder, as the pane reads it (T-59).
        ledgers: Object.fromEntries(Object.entries(files).map(([key, file]) => [key, file.ledger])),
        // Only the PM's own project's board holds its agents; any other cannot tell an agent owner's state.
        // As the PM marked them (agent_done, T-74), also through the core before the next check takes the mark in.
        agents: self?.isPm && p.key === self.projectKey ? markedAgents(agentRecords(), files[p.key]?.agentMarks) : undefined,
        heldOwners: held,
        stepsLost: lost,
        now,
        isIncludingDone,
        isBrief: input.full !== true,
        live,
        thresholds: getThresholds(),
        pmId: files[p.key]?.pmId ?? null,
        damaged: trouble?.damaged,
        lostCheck: lostPushChecks[p.key],
      })
    })
    .join('\n\n---\n\n')
}

/**
 * Why the PM's own record may not hold every agent it started, or null when it does: it cannot be opened, or was damaged
 * and began anew, however long ago (T-120). An agent it does not hold may be running still.
 */
async function agentsUnread($: EngineInterface): Promise<string | null> {
  const self = await read($, me)
  if (!self?.id || !self.isPm) return null
  const dir = `${await dataDir($)}/sessions`
  const name = `${self.id}.json`
  if (!getMine() && shutMine !== null) return t('blocker.recordShut', { file: `${dir}/${name}`, reason: shutMine })
  const kept = allKeptNames((await mtimesIn($, dir)).keys(), name).at(-1) ?? (damagedMine === null ? undefined : name)

  return kept ? t('blocker.recordDamaged', { file: `${dir}/${kept}` }) : null
}

/**
 * The agents another session, the project's PM, keeps in its record, and why that may not hold them all (agentsUnread,
 * T-122): the mod's record of it, or the core's where that PM works in a terminal (claude-code:…, T-126). Nothing
 * writes agents into the core's, so a damaged one kept beside one that reads lost none and holds nothing: only one that
 * cannot be read now does. A desktop PM's holds however long ago it was damaged (T-120).
 */
async function agentsOfPm($: EngineInterface, pmId: string | null): Promise<{ agents: AgentRecord[]; unread: string | null }> {
  if (!pmId) return { agents: [], unread: null }
  const isDesktop = SESSION_ID.test(pmId)
  const dir = isDesktop ? `${await dataDir($)}/sessions` : `${await coreHome($)}/actors`
  const name = isDesktop ? `${pmId}.json` : `${encodeURIComponent(pmId)}.json`
  const file = `${dir}/${name}`
  const copy = await readCopy($, file)
  if (copy.state === 'closed') return { agents: [], unread: t('blocker.recordShut', { file, reason: copy.reason }) }
  // The core's record of a session that has made no list of steps holds none.
  const isIts = isDesktop ? isTrack : (one: object) => typeof (one as CoreActor).id === 'string'
  if (copy.state === 'damaged' || (copy.state === 'sound' && !isIts(copy.file))) return { agents: [], unread: t('blocker.recordDamaged', { file }) }
  const kept = isDesktop ? allKeptNames((await mtimesIn($, dir)).keys(), name).at(-1) : undefined

  return { agents: copy.state === 'sound' ? ((copy.file as Track).agents ?? []) : [], unread: kept ? t('blocker.recordDamaged', { file: `${dir}/${kept}` }) : null }
}

/**
 * The record of an agent (as an owner is written) that a session other than the PM keeps: the PM before it started that
 * agent (T-122). Null when none does. The sessions' records are looked through from the latest written on.
 */
async function formerAgent($: EngineInterface, written: string): Promise<AgentRecord | null> {
  const dir = `${await dataDir($)}/sessions`
  const names = [...(await mtimesIn($, dir))].filter(([name]) => SESSION_ID.test(name.replace(/\.json$/, ''))).sort((a, b) => b[1] - a[1])
  for (const [name] of names) {
    const found = (await readJson<Track>($, `${dir}/${name}`))?.agents
    const one = Array.isArray(found) ? found.find(a => isSameId(`${AGENT_OWNER}${a.id}`, written)) : undefined
    if (one) return one
  }

  return null
}

/** What keeps an agent the PM has no record of from counting as delivered, or null: `unread` (agentsUnread), or the record the PM before it left (T-122). */
async function unrecordedHold($: EngineInterface, written: string, project: ProjectFile, unread: string | null, found: AgentRecord | null): Promise<HeldOwner | null> {
  if (unread) return { why: t('blocker.agentUnknown', { id: shortId(written), why: unread }), hasDelivered: false }
  if (!found) return null
  const former = markedAgents([found], project.agentMarks)[0]!
  // Nobody follows it any more, but git still says whether what it committed is merged.
  if (former.state === 'verify' && former.commit && !former.uncommitted && (await isInHead($, former.commit, project.path))) return null
  const why = formerAgentBlocker(former, project.agentMarks)

  return why ? { why, hasDelivered: hasDelivered(former) } : null
}

/** What formerAgent found for the boards, by owner: that record is not kept up, so it is looked for again only after a while. */
const formerFound = new Map<string, { one: AgentRecord | null; at: number }>()
const FORMER_AGAIN_MS = 10 * 60_000

/**
 * Why a session's own record cannot be read, in words for the name its owner goes by, or null: there is none, or it
 * reads (T-126, as the core's loadLegacyTrack and loadActors): the mod's, or the core's, with what the session reported
 * through the core's report tool. This session goes by the record it holds, which may have begun anew too (stepsLostOf).
 */
async function unreadOwner($: EngineInterface, id: string): Promise<((title: string) => string) | null> {
  const mods = `${await dataDir($)}/sessions/${id}.json`
  const cores = `${await coreHome($)}/actors/${encodeURIComponent(id)}.json`
  for (const file of getMine()?.id === id ? [] : SESSION_ID.test(id) ? [mods, cores] : [cores]) {
    const copy = await readCopy($, file)
    if (copy.state === 'closed') return title => t('blocker.sessionShut', { title, file, reason: copy.reason })
    if (file === mods && (copy.state === 'damaged' || (copy.state === 'sound' && !isTrack(copy.file)))) return title => t('blocker.sessionDamaged', { title, file })
    if (file === cores && (copy.state === 'damaged' || (copy.state === 'sound' && typeof (copy.file as CoreActor).id !== 'string'))) return title => t('blocker.reportDamaged', { title, file })
  }
  const lost = await stepsLostOf($, id)

  return lost && !lost.hasReported ? title => t('blocker.stepsLost', { title, file: lost.file }) : null
}

/**
 * Where a session's record is kept that was damaged and began anew, for the steps it had left are in that one alone, or
 * null. With this mod, a desktop session's task list is in the mod's own record of it (modStepsLost, T-134); any other's,
 * or one's this mod has no record of, in the core's (stepsLost, T-127).
 */
async function stepsLostOf($: EngineInterface, id: string): Promise<{ file: string; hasReported: boolean } | null> {
  const dir = `${await coreHome($)}/actors`
  const name = `${encodeURIComponent(id)}.json`
  if (SESSION_ID.test(id)) {
    const mods = `${await dataDir($)}/sessions`
    const own = getMine()?.id === id ? getMine() : await readRecord($, id)
    const lost = modStepsLost((await mtimesIn($, mods)).keys(), `${id}.json`, own, await readJson<CoreActor>($, `${dir}/${name}`))
    if (lost) return { file: `${mods}/${lost.kept}`, hasReported: lost.hasReported }
    if (own) return null
  }
  const names = [...(await mtimesIn($, dir)).keys()]
  if (!stepsLost(names, name, null)) return null
  const lost = stepsLost(names, name, await readJson<CoreActor>($, `${dir}/${name}`))

  return lost && { file: `${dir}/${lost.kept}`, hasReported: lost.hasReported }
}

/**
 * The open work items' owners whose record is missing though they may not have delivered, for the boards: sessions whose
 * own record cannot be read (T-126), and agents the PM has no record of (T-122).
 */
async function checkHeldOwners($: EngineInterface) {
  const self = await read($, me)
  const next: Record<string, HeldOwner> = {}
  const list = (await read($, sessions)).list
  const named = Object.values(await read($, projects)).flatMap(file => file.ledger.flatMap(i => (i.status === 'open' && i.owner?.trim() && !isAgentId(i.owner) ? [i.owner.trim()] : [])))
  for (const written of new Set(named)) {
    const one = list.find(s => isSameId(s.id, written))
    const id = one?.id ?? written
    const unread = await unreadOwner($, id)
    if (unread) next[heldKey(id)] = { why: unread(sessionName({ id, title: one?.title }, (await read($, tracks))[id])), hasDelivered: false }
  }
  const project = self?.isPm ? (await read($, projects))[self.projectKey] : undefined
  const owners = (project?.ledger ?? []).flatMap(i => (i.status === 'open' && i.owner && isAgentId(i.owner) ? [heldKey(i.owner)] : []))
  const missing = [...new Set(owners)].filter(id => !agentRecords().some(a => isSameId(`${AGENT_OWNER}${a.id}`, id)))
  if (project && missing.length) {
    const unread = await agentsUnread($)
    const now = await $.clock.now()
    for (const id of missing) {
      const known = formerFound.get(id)
      const isKnown = known !== undefined && now - known.at < FORMER_AGAIN_MS
      const one = unread ? null : isKnown ? known.one : await formerAgent($, id)
      if (!unread && !isKnown) formerFound.set(id, { one, at: now })
      const hold = await unrecordedHold($, id, project, unread, one)
      if (hold) next[id] = hold
    }
  }
  if (!sameJson(await read($, heldOwners), next)) await update($, heldOwners, () => next)
}

/** Why the owner's work cannot be counted done yet, or null when nothing stands in the way. */
async function ownerBlocker($: EngineInterface, written: string, project: ProjectFile): Promise<string | null> {
  // An owner is found however its id was spaced or cased (items written before ids were trimmed).
  // An agent: done only once it is (a commit it made counts once the PM has merged it).
  if (isAgentId(written)) {
    await checkAgents($)
    const isIt = (a: AgentRecord) => isSameId(`${AGENT_OWNER}${a.id}`, written)
    const self = await read($, me)
    const own = agentRecords().find(isIt)
    if (own) return agentBlocker(own, self ? (await read($, projects))[self.projectKey]?.agentMarks : undefined)
    // Another session's close goes by the PM's record, as in the core (T-122).
    const { agents: kept, unread } = self?.isPm ? { agents: [], unread: await agentsUnread($) } : await agentsOfPm($, project.pmId)
    const one = markedAgents(kept, project.agentMarks).find(isIt)
    if (one) return agentBlocker(one, project.agentMarks)

    // No record left (let go past AGENTS_KEPT): it has delivered, as the board counts it, and does not hold the close.
    return (await unrecordedHold($, written, project, unread, await formerAgent($, written)))?.why ?? null
  }
  await refresh($, true, true)
  const list = (await read($, sessions)).list
  const one = list.find(s => isSameId(s.id, written))
  // The session's own id where it is listed, else the id as written, trimmed: its kept files are named by it.
  const ownerId = one?.id ?? written.trim()
  const words = await read($, lastWords)
  const kept = (await read($, tracks))[ownerId] ?? (await readRecord($, ownerId))
  const track = hasReport(kept) ? (one ? liveTracks([one], { [ownerId]: kept }, words)[ownerId] : kept) : undefined
  const title = sessionName({ id: ownerId, title: one?.title }, track)
  // Nothing else that is known of a session stands for its own record: one that cannot be read holds the close (T-126).
  const unread = (await unreadOwner($, ownerId))?.(title) ?? null
  if (!one) {
    // Gone from the list (archived): not finished when it was last seen, nobody is left to finish it (T-114). This
    // session itself, which the list leaves out, goes by its words below.
    const gone = isSelf(ownerId, await read($, me)) ? null : await readGone($, ownerId)
    const refusal = gone && goneBlocker(gone)
    if (refusal) return refusal
    // Its last words still count, and GitHub and git still answer for them.
    if (!track) return unread
    const said = latestWords(track)
    if (isCiPending(said)) {
      const check = await checkCi($, ownerId, track.cwd, said, track.turnAt)
      if (check.state !== 'success') {
        const why = check.state === 'failure' ? t('blocker.ciFailedOn', { target: check.target }) : t('blocker.ciRunning')

        return t('blocker.quoted', { title, why, said: clip(quoteOf(track, undefined), 120) })
      }
    }
    const left = leftOf(said, await checkPush($, ownerId, track.cwd, said))
    if (left.length === 0) return unread

    return t('blocker.quoted', { title, why: t('blocker.undelivered', { kinds: deliveryText(left) }), said: clip(quoteOf(track, undefined), 120) })
  }
  // Its transcript is being read again (T-100): the status the boards keep meanwhile is what they last showed, not
  // where it stands, so it is none to close on, whichever it is. Refused until the transcript says or the reads end.
  if (heldStatusOf(one, words[ownerId], await $.clock.now())) return t('blocker.plain', { title, why: t('blocker.why.unread') })
  await checkPush($, ownerId, one.cwd, ciWords(track, words[ownerId]))
  const status = statusOf(one, track, words[ownerId], await $.clock.now(), (await read($, ciChecks))[ownerId], (await read($, pushChecks))[ownerId])
  const said = quoteOf(track, words[ownerId])
  const blocking: Partial<Record<Status, true>> = { ci: true, failed: true, limit: true, unreleased: true, running: true, waiting: true, asking: true, open: true }
  if (!blocking[status]) return unread
  // Stopped midway by an error (T-112): the error's own words, where the transcript gave them.
  const error = status === 'open' ? errorEndOf(one, track, words[ownerId])?.said : null
  if (error) return t('blocker.quoted', { title, why: t('blocker.why.error'), said: clip(error, 120) })
  // Stopped midway by a usage limit (T-106): with when the limit resets, as its own words give it.
  const resets = status === 'limit' ? limitOf(one, track, words[ownerId])?.resets : null
  const why = resets ? t('blocker.why.limitResumes', { time: resets }) : t(`blocker.why.${status === 'open' ? openWhy(one, track, words[ownerId]) : (status as 'ci' | 'failed' | 'limit' | 'unreleased' | 'running' | 'waiting' | 'asking')}`)

  return said ? t('blocker.lastReport', { title, why, said: clip(said, 120) }) : t('blocker.plain', { title, why })
}

/** The project's HEAD commit, short; null outside git or when git does not answer. */
async function headOf($: EngineInterface, cwd: string): Promise<string | null> {
  const sha = (await run($, ['git', 'rev-parse', 'HEAD'], cwd, GIT_TIMEOUT_MS))?.trim() ?? ''

  return /^[0-9a-f]{7,40}$/i.test(sha) ? sha.slice(0, 7).toLowerCase() : null
}

export async function ledger($: EngineInterface, input: Record<string, unknown>): Promise<string> {
  const self = await identify($)
  if (!self || self.isScratch) return t('ledger.noProject')
  const { project, blocked } = await openProject($, self.projectKey, self.projectName, self.projectPath)
  if (blocked) return blocked
  const now = await $.clock.now()
  const action = str(input.action)
  // Each answer is what the call changed or asked for, not the whole ledger: every answer goes into the PM's conversation.
  if (action === 'list') {
    if (input.id === undefined) return ledgerText(project.ledger, input.include_done === true, input.full !== true)
    const one = project.ledger.find(i => i.id === Number(input.id))

    return one ? ledgerRow(one, true) : t('ledger.notFound', { id: String(input.id) })
  }
  if (action === 'agent_done') {
    // The PM marks one of its own ended agents (T-74): in the project, where the core's boards read it too, and in its track.
    if (!self.isPm) return t('ledger.agentNotPm')
    const state = str(input.status) ?? 'done'
    if (state !== 'done' && state !== 'dropped') return t('ledger.agentBadState')
    const agents = markedAgents(agentRecords(), project.agentMarks)
    const written = str(input.agent) ?? ''
    const found = agentToMark(agents, written)
    if ('error' in found) return agentMarkRefusal(found.error, written, agents)
    const why = await saveProject($, { ...project, agentMarks: withMark(project.agentMarks, { id: found.one.id, state, at: now }) })
    if (why) return why
    await changeAgents($, all => all.map(a => (a.id === found.one.id ? { ...a, state } : a)))

    return t('ledger.agentMarked', { name: agentName(found.one), state: t(`agent.state.${state}`) })
  }
  if (action === 'add') {
    const text = str(input.text)?.trim()
    if (!text) return t('ledger.needText')
    const item: LedgerItem = {
      id: project.nextId,
      text,
      owner: str(input.owner)?.trim() || null,
      status: 'open',
      note: str(input.note) ?? '',
      createdAt: now,
      updatedAt: now,
      ...(str(input.criteria)?.trim() ? { criteria: str(input.criteria)!.trim() } : {}),
    }
    const ledger = [...project.ledger, item]
    const why = await saveProject($, { ...project, ledger, nextId: project.nextId + 1, cosmos: cosmosAfter(project.cosmos, project.ledger, ledger, now) })
    if (why) return why

    return `${t('ledger.added', { code: itemCode(item.id), id: item.id })}\n${ledgerRow(item, true)}`
  }
  if (action === 'update') {
    const id = typeof input.id === 'number' ? input.id : Number(input.id)
    const item = project.ledger.find(i => i.id === id)
    if (!item) return t('ledger.notFound', { id: String(input.id) })
    // With a PM, only the PM records a verdict (T-108): any other session's call changes nothing, its other fields included.
    if (input.qa !== undefined && project.pmId && !isSelf(project.pmId, self)) return `${t('ledger.qaNotPm')}\n${ledgerRow(item)}`
    const status = str(input.status)
    // Owners are written trimmed; older ones may not be, and every check compares them with isSameId.
    const owner = input.owner === undefined ? item.owner : str(input.owner)?.trim() || null
    const isClosing = status === 'done' && item.status !== 'done' && !(input.force === true && str(input.note)?.trim())
    // A verdict keeps the project's HEAD it was given at, to trace what was checked.
    const head = input.qa !== undefined ? await headOf($, self.projectPath) : null
    // The QA core (qa.ts) decides first: a verdict it cannot record changes nothing.
    const checked = qaUpdate(item, input, owner, self.id ?? 'pm', now, isClosing, head)
    if ('error' in checked) return `${checked.error}\n${ledgerRow(item)}`
    const qa = checked.qa
    let refusal = checked.refusal
    if (isClosing && !refusal) {
      // Then the owner, as this desktop reads it (GitHub and git included).
      const blocker = owner ? await ownerBlocker($, owner, project) : null
      if (blocker) refusal = t('ledger.refused', { code: itemCode(id), blocker })
    }
    // A refused close changes nothing, unless it came with a verdict: that is kept, and only the status stays.
    if (refusal && !checked.isRecorded) return `${refusal}\n${ledgerRow(item)}`
    if (checked.isRecorded) {
      // The PM may have handed over while git and the owner were asked: the verdict is then the new PM's to record.
      const { pmId } = (await openProject($, self.projectKey, self.projectName, self.projectPath)).project
      if (pmId && !isSelf(pmId, self)) return `${t('ledger.qaNotPm')}\n${ledgerRow(item)}`
    }
    // Criteria that are not text (a number, null) leave them as they were; an empty string clears them.
    const criteria = typeof input.criteria === 'string' ? input.criteria.trim() || undefined : item.criteria
    const changed: LedgerItem = {
      ...item,
      text: str(input.text)?.trim() || item.text,
      owner,
      status: !refusal && (status === 'open' || status === 'done' || status === 'dropped') ? status : item.status,
      note: str(input.note) ?? item.note,
      updatedAt: now,
      ...(criteria ? { criteria } : {}),
      ...(qa ? { qa } : {}),
    }
    if (!criteria) delete changed.criteria
    // Handed over: the owner it leaves is kept, so a session stopped mid-work that gave it up is not waited on (isHandedOff).
    if (item.owner && !isSameId(item.owner, owner)) changed.formerOwners = [...(item.formerOwners ?? []).filter(o => !isSameId(o, item.owner!)), item.owner.trim()]
    // A verdict for another owner, or from before a reopen, goes.
    if (!qa) delete changed.qa
    // When it closed, kept through later edits; gone on reopening (T-59).
    const closed = closeTimeOf(item, changed.status, now)
    if (closed === undefined) delete changed.closedAt
    else changed.closedAt = closed
    const list = project.ledger.map(i => (i.id === id ? changed : i))
    const why = await saveProject($, { ...project, ledger: list, cosmos: cosmosAfter(project.cosmos, project.ledger, list, now) })
    if (why) return why
    // Work an agent did on a cheaper model failed its QA: the next round goes one level up (T-182).
    const nextRound = input.qa === 'fail' ? await nextRoundLine($, item, agentRecords()).catch(() => null) : null
    const added = nextRound ? `\n${nextRound}` : ''
    if (refusal) return `${qaKeptText(refusal)}\n${ledgerRow(changed, true)}${added}`

    // One line (T-48): the PM knows what it asked for; the whole row is board's or list's to show.
    return `${t('ledger.updated', { code: itemCode(id), fields: updatedFields(input) })}${added}`
  }

  return t('ledger.badAction')
}

