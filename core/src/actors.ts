/**
 * The sessions of a project as the board reads them. Outside the desktop app there is no session list, so the
 * core's actors (what each session reported, and what its hooks wrote) stand for it: each turns into the mod's
 * Session and Track, and the mod's board and status logic read them unchanged. When the project's PM is a desktop
 * session, the desktop app's own list stands too, as the PM's mod kept it at its last round (E2, v1-core.md 3.2).
 */
import { readdir, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

import { t } from '../../hooks/messages'
import { modStepsLost, stepsLost } from '../../hooks/projectfile'
import { isAgentId } from '../../hooks/qa'
import { goneSessionOf, hasReport, projectKey, projectPath } from '../../hooks/sessions'
import type { GoneSession } from '../../hooks/sessions'
import type { AgentRecord, CiCheck, LastWord, PushCheck, Session, Track } from '../../types'
import { legacyHome } from './host'
import { ct } from './messages'
import { DESKTOP_ID } from './mod'
import type { ProjectRef } from './project'
import { loadActors, loadLegacyTrack, paths, readCopy } from './store'
import type { NoteUnread, UnreadTrack } from './store'
import type { Actor } from './types'

/** How long the PM's last round counts as now: the mod makes one every 30 s while the desktop app runs. */
export const ROUND_FRESH_MS = 10 * 60_000

/** When an actor last did anything it wrote down: its turn, its report, its task list, or its last call. */
export function activeAt(actor: Actor): number {
  return Math.max(actor.lastSeenAt ?? 0, actor.turnAt ?? 0, actor.reportAt ?? 0, actor.planAt ?? 0)
}

export function sessionOf(actor: Actor): Session {
  return {
    id: actor.id,
    title: actor.title || actor.id,
    cwd: actor.cwd,
    isRunning: actor.state === 'running',
    lastActivityAt: new Date(activeAt(actor) || 0).toISOString(),
    isPinned: false,
    hasOpenPr: false,
  }
}

export function trackOf(actor: Actor): Track {
  return {
    id: actor.id,
    title: actor.title || actor.id,
    cwd: actor.cwd,
    plan: actor.plan ?? [],
    recap: actor.recap ?? null,
    ask: actor.ask ?? null,
    lastPrompt: actor.lastPrompt ?? '',
    lastAnswer: actor.lastAnswer ?? '',
    turnAt: actor.turnAt ?? actor.lastSeenAt ?? 0,
    ...((actor.promptAt ?? 0) > (actor.turnAt ?? 0) ? { turnStartedAt: actor.promptAt } : {}),
    planAt: actor.planAt ?? 0,
    ...(actor.background ? { background: actor.background } : {}),
    ...(actor.agents ? { agents: actor.agents } : {}),
    ...(actor.report ? { report: actor.report, reportAt: actor.reportAt ?? actor.lastSeenAt } : {}),
    ...(actor.context ? { context: actor.context } : {}),
  }
}

/**
 * A desktop session's track (the mod's file) with the report it made through the core's report tool, when that one is
 * newer: the mod keeps the session's task list and last words, the core what it reported (E2).
 */
export function withReport(track: Track | null, actor: Actor | undefined): Track | null {
  if (!actor?.report) return track
  if (!track) return trackOf(actor)
  // The mod's time stays when its report is dropped (T-134): it outdoes the core's only while the report is there.
  if ((actor.reportAt ?? 0) <= (track.report ? (track.reportAt ?? 0) : 0)) return track

  return { ...track, report: actor.report, reportAt: actor.reportAt ?? actor.lastSeenAt }
}

/** Whether an actor works on this project: the project it reported for, else its folder's. */
export function isOfProject(actor: Actor, ref: ProjectRef): boolean {
  return (actor.projectKey ?? projectKey(projectPath(actor.cwd))) === ref.key
}

/** The PM's last round, as the mod writes it (hooks/actions.ts saveRound). */
type Round = { sessions?: { list?: unknown; fetchedAt?: unknown }; lastWords?: unknown; ciChecks?: unknown; pushChecks?: unknown }

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** A session of the desktop app's list as the round holds it, or null for anything else. */
function sessionIn(value: unknown): Session | null {
  if (!isRecord(value)) return null
  const { id, title, cwd, lastActivityAt } = value
  if (typeof id !== 'string' || !DESKTOP_ID.test(id) || typeof cwd !== 'string' || typeof lastActivityAt !== 'string') return null

  return {
    id,
    title: typeof title === 'string' ? title : '',
    cwd,
    isRunning: value.isRunning === true,
    lastActivityAt,
    isPinned: value.isPinned === true,
    hasOpenPr: value.hasOpenPr === true,
  }
}

/** Each entry of a round's map whose key is a desktop session's id. */
function byDesktopId<T>(value: unknown): Record<string, T> {
  if (!isRecord(value)) return {}

  return Object.fromEntries(Object.entries(value).filter(([id, one]) => DESKTOP_ID.test(id) && isRecord(one))) as Record<string, T>
}

/**
 * `listedAt`: when the desktop app's list was taken (the round's fetchedAt, else its file's time less ROUND_MARGIN_MS):
 * a desktop session that did nothing after it and is not in the list is one the app no longer lists (archived, T-59).
 */
export type DesktopRound = { list: Session[]; words: Record<string, LastWord>; ci: Record<string, CiCheck>; push: Record<string, PushCheck>; isFresh: boolean; listedAt: number }

/** How long before its file's time a round without its fetchedAt may have taken its list: the round's own work after. */
export const ROUND_MARGIN_MS = 5 * 60_000

/**
 * The desktop app's session list as a desktop PM's mod last saw it, with each session's last words and what git and
 * GitHub said of them; null when the PM is no desktop session or its mod kept no round. A round older than
 * ROUND_FRESH_MS (the desktop app closed) still names the sessions, but none of them counts as running. The mod's
 * folder is the one of the home folder in `env` (legacyHome, T-54). Null too for a round that is there and cannot be
 * read, which `note` is told of (T-126).
 */
export async function desktopRound(pmId: string | null | undefined, now: number, env: NodeJS.ProcessEnv = process.env, note: NoteUnread = () => {}): Promise<DesktopRound | null> {
  if (!pmId || !DESKTOP_ID.test(pmId)) return null
  const file = join(legacyHome(env), 'rounds', `${pmId}.json`)
  const copy = await readCopy(file)
  if (copy.state === 'none') return null
  if (copy.state === 'closed') {
    note(file, copy.reason, false)

    return null
  }
  const round = copy.state === 'sound' ? (copy.file as Round) : null
  if (!round || !Array.isArray(round.sessions?.list)) {
    note(file, ct('install.logDamaged'), true)

    return null
  }
  let at: number
  try {
    at = (await stat(file)).mtimeMs
  } catch (err) {
    note(file, (err as Error).message, false)

    return null
  }
  const isFresh = now - at <= ROUND_FRESH_MS
  const list = (round.sessions.list as unknown[]).map(sessionIn).filter((one): one is Session => !!one).map(one => (isFresh ? one : { ...one, isRunning: false }))

  const fetchedAt = round.sessions.fetchedAt
  const listedAt = typeof fetchedAt === 'number' && fetchedAt > 0 ? Math.min(fetchedAt, at) : at - ROUND_MARGIN_MS

  return { list, words: byDesktopId(round.lastWords), ci: byDesktopId(round.ciChecks), push: byDesktopId(round.pushChecks), isFresh, listedAt }
}

export type ProjectSessions = {
  sessions: Session[]
  /** Every actor of any project, and the desktop sessions that own open items: an owner elsewhere is still there. */
  everyone: Session[]
  /** Desktop sessions the core holds a report of that the app no longer lists (archived, T-59): counted nowhere. */
  archived: Session[]
  /** The owners asked for that the app no longer lists, as they last stood (T-114): read to judge their open items alone. */
  gone: GoneSession[]
  tracks: Record<string, Track>
  actors: Actor[]
  errors: string[]
  /** The desktop sessions' last words, CI and push as the PM's mod last read them (empty without a desktop PM). */
  words: Record<string, LastWord>
  ci: Record<string, CiCheck>
  push: Record<string, PushCheck>
  /** The PM's agents: in its actor record, or in a desktop PM's track. */
  agents: AgentRecord[]
  /** The owners asked for whose record is there but cannot be read, by id: why (T-122). */
  unread: Record<string, UnreadTrack>
  /** Those that reported since their record was damaged, by id, with where that one is kept: the steps it held are lost (T-127). */
  stepsLost: Record<string, string>
}

/**
 * The project's sessions, and the owners its open items name that work elsewhere or in the desktop app. With a desktop
 * PM (`pmId` local_…), the desktop app's list from the PM's last round comes first, each session's track from the mod's
 * folder with what it reported to the core; the core's own actors (Claude Code in a terminal) are added after it.
 */
export async function projectSessions(ref: ProjectRef, owners: string[], env: NodeJS.ProcessEnv = process.env, pmId: string | null = null, now = Date.now()): Promise<ProjectSessions> {
  const wanted = new Set(owners.map(o => o.trim()))
  const { actors, errors, unread } = await loadActors(env, [...wanted].filter(id => id && !isAgentId(id)))
  const actorById = new Map(actors.map(a => [a.id, a]))
  const tracks: Record<string, Track> = {}
  for (const actor of actors) tracks[actor.id] = trackOf(actor)
  let unreadRound: UnreadTrack | null = null
  const round = await desktopRound(pmId, now, env, (file, reason, isDamaged) => {
    unreadRound = title => (isDamaged ? ct('owner.roundDamaged', { title, file }) : ct('owner.roundShut', { title, file, reason }))
  })
  const trackOfDesktop = async (id: string) => {
    const kept = await loadLegacyTrack(id, env)
    if (kept.unread && wanted.has(id)) unread[id] = kept.unread

    return kept.track
  }
  const everyone: Session[] = []
  const mine: Session[] = []
  for (const one of round?.list ?? []) {
    everyone.push(one)
    const isMine = projectKey(one.cwd) === ref.key
    if (isMine) mine.push(one)
    // Only the tracks the board reads: this project's sessions, and the owners its items name.
    if (!isMine && !wanted.has(one.id)) continue
    const track = withReport(await trackOfDesktop(one.id), actorById.get(one.id))
    if (track) tracks[one.id] = track
    else delete tracks[one.id]
  }
  const archived: Session[] = []
  for (const actor of actors) {
    if (everyone.some(s => s.id === actor.id)) continue
    const one = sessionOf(actor)
    if (round && isUnlisted(actor.id, activeAt(actor), round, pmId)) {
      archived.push(one)
      continue
    }
    everyone.push(one)
    if (isOfProject(actor, ref)) mine.push(one)
  }
  const gone: GoneSession[] = []
  for (const id of wanted) {
    if (!id || everyone.some(s => s.id === id)) continue
    // A desktop session (local_…) no list holds: its track is in the mod's folder; the desktop app alone knows if it still runs.
    const actor = actorById.get(id)
    const track = withReport(await trackOfDesktop(id), actor) ?? (actor ? trackOf(actor) : null)
    const activeTime = track ? Math.max(track.turnAt, track.turnStartedAt ?? 0, track.planAt, track.reportAt ?? 0) : 0
    // Not in the app's list, and nothing since it was taken: archived, an owner gone as the pane has it (T-59). What is
    // kept of it says whether it had finished (T-114).
    if (archived.some(s => s.id === id) || (round && isUnlisted(id, activeTime, round, pmId))) {
      const one = goneSessionOf(id, track, round?.words[id])
      if (one) gone.push(one)
      continue
    }
    // Only the PM's round could say where it stands, and that cannot be read: not that it is gone (T-126). The PM is in none.
    if (!track && unreadRound && !unread[id] && DESKTOP_ID.test(id) && id !== pmId) unread[id] = unreadRound
    if (!track || !hasReport(track)) continue
    tracks[id] = track
    everyone.push({ id, title: track.title || id, cwd: track.cwd, isRunning: false, lastActivityAt: new Date(Math.max(track.turnAt, track.planAt, track.reportAt ?? 0)).toISOString(), isPinned: false, hasOpenPr: false })
  }
  // The PM's agents: a desktop PM's mod keeps them in its track, the core in its actor record. Its track names it too.
  const pmTrack = pmId && round ? withReport((await loadLegacyTrack(pmId, env)).track, actorById.get(pmId)) : null
  if (pmId && pmTrack) tracks[pmId] = pmTrack
  const agents = [...(pmTrack?.agents ?? []), ...(pmId ? (actorById.get(pmId)?.agents ?? []) : [])].filter((a, i, all) => all.findIndex(b => b.id === a.id) === i)

  // A record that was damaged and began anew does not hold the steps its session had left: until it reports, whether it
  // has finished is not known (T-127). With the mod, a session's task list is in the mod's own record of it (T-134).
  const lostSteps: Record<string, string> = {}
  const names = wanted.size ? await readdir(paths(env).actors).catch(() => [] as string[]) : []
  const modsDir = dirname(paths(env).legacySession('local_'))
  const modNames = [...wanted].some(id => DESKTOP_ID.test(id)) ? await readdir(modsDir).catch(() => [] as string[]) : []
  for (const id of wanted) {
    if (!id || isAgentId(id) || unread[id]) continue
    const actor = actorById.get(id) ?? null
    const own = (await loadLegacyTrack(id, env)).track
    const inMods = DESKTOP_ID.test(id) ? modStepsLost(modNames, `${id}.json`, own, actor) : null
    const lost = inMods ?? (own ? null : stepsLost(names, basename(paths(env).actor(id)), actor))
    if (!lost) continue
    const file = join(inMods ? modsDir : paths(env).actors, lost.kept)
    if (lost.hasReported) lostSteps[id] = file
    else unread[id] = title => t('blocker.stepsLost', { title, file })
  }

  return { sessions: mine, everyone, archived, gone, tracks, actors, errors, words: round?.words ?? {}, ci: round?.ci ?? {}, push: round?.push ?? {}, agents, unread, stepsLost: lostSteps }
}

/** How many sessions the mod asks the desktop app for (hooks/actions.ts refresh, list_sessions' limit). */
export const LIST_LIMIT = 100

/**
 * Whether the desktop app no longer lists a desktop session (T-59): its id is a desktop one, the round's list leaves it
 * out, and it did nothing after the list was taken. One active since may be newer than the list: it still counts. So
 * does the PM, which the list never holds; every session when the list came back empty; and, when the list is full
 * (the newest LIST_LIMIT), one no newer than its oldest, which may only be past the limit.
 */
function isUnlisted(id: string, lastActive: number, round: DesktopRound, pmId: string | null): boolean {
  if (!DESKTOP_ID.test(id) || id === pmId || round.list.length === 0 || round.list.some(s => s.id === id)) return false
  if (round.list.length >= LIST_LIMIT && lastActive <= Math.min(...round.list.map(s => Date.parse(s.lastActivityAt) || 0))) return false

  return lastActive <= round.listedAt
}
