// What the pane (view.tsx) and the PM's band (band.tsx) draw: read once, and worked out here for both.

import { atom, read } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { AgentRecord, CiCheck, HeldOwner, LastWord, LedgerItem, LostCheck, Me, ProjectFile, ProjectTrouble, PushCheck, Scope, Session, Sessions, Track } from '../types'
import { getMine } from './actions'
import { agentName, isPmsToHandle, agentLine, markedAgents } from './agents'
import { STATUS, agentTime, ago, backgroundOf, cardSummary, caveatOf, ciWords, clip, closedAt, goneFacts, goneOf, hasReport, kpiOf, groupProjects, hasDelivered, hasGoneDelivered, heldKey, heldStatusOf, isActive, isDeliveredStatus, isHandedOff, itemCode, limitOf, liveTracks, openSteps, projectKey, sessionName, settledAt, shortId, shownAgents, statusOf, statusText, errorEndOf, ownSessionOf, ownWordOf, pmAsks, withoutWindow } from './sessions'
import { isAgentId, isSameId, openBreakdown, openKindOf, qaShown, qaText } from './qa'
import type { QaShown } from './qa'
import { progressOf } from './progress'
import type { Progress } from './progress'
import type { GoneOwner, Project, Status } from './sessions'
import { t } from './messages'
import { contextOf, getThresholds, hasWorkLeft, needsHandoff } from './context'
import type { CosmosInput } from './galaxy'
import { quotaOutNow } from './condition'
import { turnsOf } from './continue'
import { NO_METER } from './meter'
import { forgetAppWord, readLeft, readTurns } from './turns'
import { handsOf, isAwake, withPmAsks, withWorks, worksOf } from './whodoes'
import type { WorkFacts } from './whodoes'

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
const agents = atom({ plugin: 'project-pm', key: 'agents' } as const, [] as AgentRecord[])
const heldOwners = atom({ plugin: 'project-pm', key: 'heldOwners' } as const, {} as Record<string, HeldOwner>)
const liveContext = atom({ plugin: 'project-pm', key: 'liveContext' } as const, {} as Record<string, { tokens: number; at: number }>)
const goneOwners = atom({ plugin: 'project-pm', key: 'goneOwners' } as const, {} as Record<string, GoneOwner>)
const meter = atom({ plugin: 'project-pm', key: 'meter' } as const, NO_METER)
const continueAt = atom({ plugin: 'project-pm', key: 'continueAt' } as const, 0)
const isAgentsUnsure = atom({ plugin: 'project-pm', key: 'isAgentsUnsure' } as const, false)

/** When a turn of the PM's was last seen to run: its record says that the turn ended a moment after the app does. */
let pmSeenAt = 0
/** Forgets it, and the app's last word on a turn (a test's fresh start). */
export function forgetPmSeen() {
  pmSeenAt = 0
  forgetAppWord()
}

/**
 * In which states the PM's own chat has a row among the others (T-308), by every state there is: a new one has to be given
 * its place here. Not where its question stands under "Needs you", nor where it is at work, waits for that, or has ended.
 */
const HAS_OWN_ROW: Record<Status, boolean> = { failed: true, limit: true, open: true, unreleased: true, ci: true, asking: false, running: false, waiting: false, done: false, stale: false }

/** What the pane and the band read to draw the board and its galaxy. */
export async function readPaneInputs($: EngineInterface) {
  const self = await read($, me)
  const state = await read($, sessions)
  const words = { ...(await read($, lastWords)) }
  const all = liveTracks(state.list, await read($, tracks), words)
  const ci = await read($, ciChecks)
  const push = await read($, pushChecks)
  const files = await read($, projects)
  const wrong = await read($, troubles)
  const lost = await read($, lostChecks)
  // As the PM marked them (agent_done, T-74): a mark made through the core shows before the next check takes it in.
  const myAgents = self?.isPm ? markedAgents(await read($, agents), files[self.projectKey]?.agentMarks) : []
  const liveFigures = await read($, liveContext)
  const gone = await read($, goneOwners)
  const held = await read($, heldOwners)
  const now = await $.clock.now()

  // Whose turn runs (T-286): asked of turns.ts alone, for the PM and every other chat, whichever surface draws.
  const isInTurn = await readTurns($)
  const isLeftRunning = await readLeft($)
  // This very chat from its own record (T-308): the app's list, which all of the above goes by, never holds it.
  const own = getMine()
  if (self?.id && own?.id === self.id && (hasReport(own) || !all[self.id])) all[self.id] = own
  // A question window closed with the process that showed it: nobody can answer that one any more.
  if (self?.id && all[self.id]?.asked?.isInWindow && !isLeftRunning(self.id, all[self.id]!.asked!.at)) all[self.id] = withoutWindow(all[self.id]!)
  const ownTrack = self?.id ? all[self.id] : undefined
  if (self?.id && ownTrack && !state.list.some(one => one.id === self.id)) {
    const word = ownWordOf(ownSessionOf({ ...self, id: self.id }, ownTrack, false), ownTrack, now)
    if (word) words[self.id] = word
  }
  const pmId = (self && files[self.projectKey]?.pmId) ?? (self?.isPm ? self.id : null)
  const pmTrack = await turnsOf($, pmId)
  const isPmInTurn = isInTurn(pmId)
  if (isPmInTurn) pmSeenAt = now
  // Who ran when Claude was closed is known, and not yet who does now: of the chats, and of the agents, each by itself.
  const isChatsUnsure = !!state.isOld && !state.error && state.list.some(one => one.isRunning && one.id !== self?.id)

  return { self, state, words, all, ci, push, files, wrong, lost, myAgents, liveFigures, gone, held, now, pmId, pmTrack, isInTurn, isLeftRunning, isPmInTurn, isChatsUnsure, isAgentsUnsure: !!self?.isPm && (await read($, isAgentsUnsure)), usage: await read($, meter), askedAt: await read($, continueAt) }
}
export type PaneInputs = Awaited<ReturnType<typeof readPaneInputs>>

/**
 * What the pane and the band (T-88) draw from: the sessions in sight, the ledgers, the figures, the galaxy's scene and
 * the project's history, for the view asked (`view`: one project, or all of them).
 */
export function paneModel(d: PaneInputs, view: Scope) {
  const { self, state, words, all, ci, push, files, wrong, myAgents, liveFigures, gone, held, now, pmId, pmTrack } = d
  // Every project's ledger: an owner may work from another project's folder.
  const allItems = Object.values(files).flatMap(file => file.ledger)
  const settled = (id: string) => settledAt(id, allItems)
  // As the boards read it (boardStatusOf): its report's codes are its own project's items (T-59).
  // Worked out once a session: each time reads every ledger through, and the sort alone asks thousands of times, which
  // takes seconds on the engine of Claude Code 2.1.358.
  const statuses = new Map<Session, Status>()
  function statusOfOne(one: Session): Status {
    const known = statuses.get(one)
    if (known) return known
    const isOwnPm = !!self?.isPm && one.id === self.id
    const said = statusOf(one, all[one.id], words[one.id], now, ci[one.id], push[one.id], settled(one.id), !isOwnPm && isHandedOff(one.id, allItems), closedAt(one.id, all[one.id], allItems, files[projectKey(one.cwd)]?.ledger ?? []))
    // The PM that waits for its agents has not stopped midway, whatever its list still holds.
    const status = isOwnPm && said === 'open' && !errorEndOf(one, all[one.id], words[one.id]) && myAgents.some(agent => agent.state === 'running') ? 'waiting' : said
    statuses.set(one, status)

    return status
  }
  /** A status as the pane reads it: a usage limit with when it resets. */
  const labelOf = (one: Session, status: Status) => statusText(status, status === 'limit' ? limitOf(one, all[one.id], words[one.id]) : null, 'label')
  const caveatOfOne = (one: Session) => (settled(one.id) === undefined ? caveatOf(all[one.id], push[one.id]) : null)
  /**
   * This very chat, from its own record: the app's list never holds the chat that asks for it, so nothing about it may be
   * looked for there. Null before it has a record.
   */
  const mine = self?.id ? all[self.id] : undefined
  const isOwnListed = !!self?.id && state.list.some(one => one.id === self.id)
  const ownChat: Session | null = self?.id && mine ? ownSessionOf({ ...self, id: self.id }, mine, d.isInTurn(self.id)) : null
  // One that is not the PM is a chat of its project like any other (T-308). The PM stands apart: see ownRow.
  const listed = ownChat && !self?.isPm && !self?.isScratch && !isOwnListed && (hasReport(mine) || ownChat.isRunning) ? [...state.list, ownChat] : state.list
  const groups = groupProjects(listed)
  const isAll = view === 'all' || !self || self.isScratch
  const shown: Project[] = isAll
    ? groups
    : [groups.find(p => p.key === self.projectKey) ?? { key: self.projectKey, name: self.projectName, path: self.projectPath, sessions: [] }]
  const everyone = shown.flatMap(p => p.sessions)
  const ledgers: { project: Project; item: LedgerItem }[] = shown.flatMap(project =>
    (files[project.key]?.ledger ?? []).filter(i => i.status === 'open').map(item => ({ project, item })),
  )
  const byRank = (a: Session, b: Session) => STATUS[statusOfOne(a)].rank - STATUS[statusOfOne(b)].rank
  // A session that owns open work stays in sight, whatever it is doing.
  const isOwner = (one: Session) => ledgers.some(({ item }) => isSameId(item.owner, one.id))
  /** The sessions in sight: the session list's and the core's, as the web board's actors are (core/src/tools.ts). */
  const active = (list: Session[]) =>
    list.filter(one => isActive(statusOfOne(one)) || !!caveatOfOne(one) || one.hasOpenPr || isOwner(one) || backgroundOf(all[one.id], now).length > 0).sort(byRank)

  /** The PM's own chat, where it holds what would else go unseen: a limit or an error that stopped it, steps or a delivery left, CI, a command left running. */
  const ownRow = ownChat && self?.isPm && !isOwnListed && (HAS_OWN_ROW[statusOfOne(ownChat)] || !!caveatOfOne(ownChat) || backgroundOf(mine, now).length > 0) ? ownChat : null

  // ── Header and KPIs ──

  // Progress is the work the person asked for (the ledger), not the sessions' own
  // checklists: a session ticks its list off when its turn ends, done or not.
  const items = shown.flatMap(project => (files[project.key]?.ledger ?? []).filter(i => i.status !== 'dropped'))
  const itemsDone = items.filter(i => i.status === 'done').length
  // An owner is found however its id was spaced or cased (items written before ids were trimmed).
  const agentOwner = (id: string | null) => (isAgentId(id) ? myAgents.find(a => isSameId(`agent:${a.id}`, id)) : undefined)
  const sessionOwner = (id: string | null) => (id && !isAgentId(id) ? (ownChat && isSameId(ownChat.id, id) ? ownChat : state.list.find(s => isSameId(s.id, id))) : undefined)
  /**
   * An item's QA: its verdict, or awaiting once its owner has delivered (a session ended, to release or on CI, or no
   * longer listed; an agent done or to verify, or no longer recorded, in the PM's own project, where its agents are, unless it is held, T-122).
   */
  const qaOfItem = (item: LedgerItem, project: Project): QaShown | null => {
    if (!item.owner) return qaShown(item, false)
    if (isAgentId(item.owner)) {
      const agent = agentOwner(item.owner)
      const holdsAgents = !!self?.isPm && project.key === self.projectKey

      return qaShown(item, agent ? hasDelivered(agent) : holdsAgents && (held[heldKey(item.owner)]?.hasDelivered ?? true))
    }
    // Its own record cannot be read: nothing else says it has delivered (T-126).
    if (held[heldKey(item.owner)]) return qaShown(item, false)
    const owner = sessionOwner(item.owner)

    // Not while its status is only held for its transcript to be read again (T-100): nothing says it has delivered.
    if (!owner) return qaShown(item, hasGoneDelivered(goneOf(gone, item.owner)))

    return qaShown(item, !heldStatusOf(owner, words[owner.id], now) && isDeliveredStatus(statusOfOne(owner)))
  }
  /** Who checked an item, as people read it (T-43): an agent by its task, a session by its name, else a short id. */
  const whoIs = (id: string) => {
    if (isAgentId(id)) {
      const agent = agentOwner(id)

      return agent ? agentName(agent) : `agent ${shortId(id)}`
    }
    const one = sessionOwner(id)

    return one ? sessionName(one, all[one.id]) : shortId(id)
  }
  // Each open item under the one kind it most needs, so the counts add up (T-42): the board and the web board say the same.
  const breakdown = openBreakdown(ledgers.map(({ item, project }) => ({ item, qa: qaOfItem(item, project) })))
  const steps = everyone.flatMap(one => all[one.id]?.plan ?? [])
  const stepsDone = steps.filter(s => s.status === 'completed').length
  const isByItems = items.length > 0
  const ratio = isByItems ? itemsDone / items.length : steps.length ? stepsDone / steps.length : 0
  const hasRatio = isByItems || steps.length > 0
  // The three figures, as the web board counts them too (kpiOf).
  const kpi = kpiOf(everyone.map(statusOfOne), myAgents)
  const runningAgents = kpi.runningAgents
  const pmFile: ProjectFile | undefined = !isAll && self ? files[self.projectKey] : undefined
  const role = isAll
    ? t('pane.projects', { n: shown.length })
    : pmFile?.pmId
      ? pmFile.pmId === self?.id
        ? t('pane.pmSelf')
        : t('pane.pmOther')
      : wrong[self.projectKey]?.blocked
        ? t('pane.pmUnread')
        : t('pane.pmNone')

  // ── The galaxy (T-73): the PM as a black hole, its sessions, agents and open items as bodies of their own kinds ──
  const handoffAt = getThresholds().handoff
  /** An item's owner as people read it: a session or an agent by name (T-43). */
  const ownerNameOf = (id: string | null) => {
    if (!id?.trim()) return t('galaxy.ownerNone')
    const agent = agentOwner(id)
    const one = sessionOwner(id)

    return agent ? agentName(agent) : one ? sessionName(one, all[one.id]) : t('pane.ownerGone')
  }
  const cosmosInput: CosmosInput = {
    sessions: active(everyone).map(one => {
      const track = all[one.id]
      const left = openSteps(track)
      const current = left.find(s => s.status === 'in_progress') ?? left[0]

      return {
        ref: one.id,
        name: sessionName(one, track),
        status: statusOfOne(one),
        isHandoff: needsHandoff(contextOf(track, liveFigures[one.id]), track, handoffAt, hasWorkLeft(one.id, track, allItems)),
        background: backgroundOf(track, now).length,
        said: caveatOfOne(one) ?? cardSummary(track, words[one.id]),
        next: track?.report?.next || current?.content || '',
        time: ago(one.lastActivityAt, now),
        codes: ledgers.filter(({ item }) => isSameId(item.owner, one.id)).map(({ item }) => itemCode(item.id)),
      }
    }),
    // While it is not known whether they still run, those that did are left out.
    agents: shownAgents(myAgents, now, false).filter(one => !d.isAgentsUnsure || one.state !== 'running').map(one => ({ ref: one.id, name: agentName(one), state: isPmsToHandle(one) ? 'pm' : one.state, said: clip(agentLine(one), 160), time: agentTime(one, now) })),
    items: ledgers.map(({ project, item }) => {
      const qa = qaOfItem(item, project)
      const one = sessionOwner(item.owner)
      // An owner no longer listed: at the step it stopped at (T-114).
      const lost = one ? undefined : goneOf(gone, item.owner)
      const session = one ? { ...one, ...all[one.id], status: statusOfOne(one), words: ciWords(all[one.id], words[one.id]) } : lost && goneFacts(lost)
      const progress = progressOf(item, { qa, agent: agentOwner(item.owner), session, ci: one ? ci[one.id] : lost?.ci }) ?? undefined

      return { uid: `${project.key}:${item.id}`, code: itemCode(item.id), title: item.text, kind: openKindOf(item, qa), owner: item.owner, ownerName: ownerNameOf(item.owner), said: qa ? qaText(item, qa, false, whoIs) : item.note, progress }
    }),
    done: itemsDone,
    ratio: hasRatio ? ratio : null,
  }

  // ── Who is at work (T-286, whodoes.ts): the strip, the list and the creature all go by it ──
  /** Whether a command it left running is young enough to be its work (a test run): a server left on for hours is not. */
  const isBackgroundFresh = (id: string | null, track: Track | undefined) => backgroundOf(track, now).some(one => now - one.at < 45 * 60_000 && d.isLeftRunning(id, one.at))
  const pm = sessionOwner(pmId)
  const pmStatus = pm && statusOfOne(pm)
  const facts: WorkFacts = {
    items: cosmosInput.items,
    agents: myAgents,
    scope: `${self?.projectKey}:`,
    isAgentsUnsure: d.isAgentsUnsure,
    chats: listed
      .filter(one => isOwner(one) ? one.id !== pmId : everyone.includes(one) && !Object.values(files).some(file => file.pmId === one.id))
      .map(one => ({ id: one.id, name: sessionName(one, all[one.id]), isRunning: d.isInTurn(one.id) || isBackgroundFresh(one.id, all[one.id]), since: all[one.id]?.turnStartedAt ?? null, endedAt: all[one.id]?.turnAt ?? Date.parse(one.lastActivityAt) })),
  }
  const hands = handsOf(
    {
      ...facts,
      isChatsUnsure: d.isChatsUnsure,
      isPmWorking: d.isPmInTurn || isBackgroundFresh(pmId, pmTrack),
      pmEndedAt: Math.max(pmTrack?.turnAt ?? 0, pmSeenAt),
      isCi: pmStatus === 'ci' || everyone.some(one => statusOfOne(one) === 'ci'),
      isOut: quotaOutNow(d.usage, now) !== null,
      limitText: pm && pmStatus === 'limit' ? labelOf(pm, pmStatus) : null,
      askedAt: d.askedAt,
      pmTurnAt: Math.max(pmTrack?.turnAt ?? 0, pmTrack?.turnStartedAt ?? 0, pmSeenAt),
    },
    worksOf(facts, now),
    now,
  )
  // The PM's own items go on as long as it does.
  cosmosInput.items = withWorks(cosmosInput.items, hands.works, item => hands.pm === 'now' && isSameId(item.owner, pmId))
  cosmosInput.items = withPmAsks(cosmosInput.items, self?.isPm ? pmAsks(mine) : null, pmId, hands.works)
  cosmosInput.atWork = { count: hands.count, isAwake: isAwake(hands), isUnsure: hands.isUnsure }

  /** How far along an open item is, and its step (progress.ts): the same as the creature's organs say. */
  const progressOfItem = (item: LedgerItem, project: Project): Progress =>
    cosmosInput.items.find(one => one.uid === `${project.key}:${item.id}`)?.progress ?? { percent: 0, step: 'unassigned' }

  return { allItems, settled, statusOfOne, labelOf, caveatOfOne, groups, isAll, shown, everyone, ownRow, ledgers, byRank, isOwner, active, items, itemsDone, agentOwner, sessionOwner, qaOfItem, whoIs, breakdown, steps, stepsDone, isByItems, ratio, hasRatio, kpi, runningAgents, pmFile, role, handoffAt, ownerNameOf, cosmosInput, progressOfItem, hands }
}
export type PaneModel = ReturnType<typeof paneModel>
