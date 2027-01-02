/**
 * The four MCP tools (docs/design/v1-core.md 3.2 to 3.5): board, ledger, report and pm. The words they answer with
 * are the mod's (hooks/messages.ts), so the model reads the same board and the same refusals in every tool; each
 * answer also carries the same as JSON (structuredContent).
 */
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'

import { t } from '../../hooks/messages'
import { agentBlocker, agentMarkRefusal, agentName, agentStateText, agentToMark, formerAgentBlocker, isPmsToHandle, agentLine, markedAgents, settledAgents, withMark } from '../../hooks/agents'
import { isOlderVersion, serverCoreVersion } from '../../hooks/coreversion'
import { isAgentId, isSameId, openBreakdown, openKindOf, qaKeptText, qaShown, qaText, qaUpdate } from '../../hooks/qa'
import { progressOf } from '../../hooks/progress'
import { withPmAsks, worksOf } from '../../hooks/whodoes'
import { damagedText } from '../../hooks/projectfile'
import type { OpenBreakdown, QaShown } from '../../hooks/qa'
import {
  agentStatus,
  STATUS,
  WORD_SHOWN,
  agentTime,
  ago,
  backgroundOf,
  backgroundText,
  boardText,
  cardSummary,
  caveatOf,
  closeTimeOf,
  closedAt,
  errorEndOf,
  goneBlocker,
  goneFacts,
  goneOf,
  goneOwnerOf,
  goneStatusText,
  isActive,
  isGoneOpen,
  isHandedOff,
  kpiOf,
  pmAsks,
  QUOTE,
  ledgerViewsOf,
  limitOf,
  openSteps,
  openWhy,
  settledAt,
  shownAgents,
  statusText,
  ciWords,
  clip,
  hasDelivered,
  hasReport,
  heldKey,
  heldStatusOf,
  deliveredOf,
  isCiPending,
  ownerTextOf,
  sessionName,
  shortId,
  whoOf,
  itemCode,
  latestWords,
  ledgerRow,
  updatedFields,
  ledgerText,
  quoteOf,
  reportOf,
  statusOf,
} from '../../hooks/sessions'
import type { BoardInput, GoneOwner, GoneSession, Kpi, Status } from '../../hooks/sessions'
import { withoutQuestion } from './question'
import type { AgentRecord, AgentState, CiCheck, HeldOwner, LastWord, PushCheck, Session, Step, Track } from '../../types'
import { activeAt, projectSessions, trackOf } from './actors'
import type { ProjectSessions } from './actors'
import { DEFAULT_THRESHOLDS, compactedLine, contextLine, contextOf, hasWorkLeft, needsHandoff } from '../../hooks/context'
import { BODY_CLASS, bodyName, classWord, cosmosScene, galaxyAlt, galaxySvg, phaseOf } from '../../hooks/galaxy'
import type { BodyClass, BodyType, CosmosCard, CosmosInput } from '../../hooks/galaxy'
import { cosmicJson, cosmicOf } from '../../hooks/cosmic'
import type { CosmicJson } from '../../hooks/cosmic'
import { keptReleases } from './releases'
import type { Cosmos } from '../../types'
import { coreThresholds } from './quota'
import type { Ctx, ToolResult } from './context'
import type { NoAnswer } from './asked'
import { askGit, isNoGit, whyNoAnswer } from './asked'
import { projectOf } from './context'
import { ASKED_ONCE, REFRESH, boardFacts, checkCi, checkPush, commitsOf, lookRun, newLook, orLast, quietRun } from './facts'
import { alertText, guidelinesAlerts } from './guard'
import { GIT_TIMEOUT_MS } from './host'
import { plainLocalPath } from './localpath'
import { prePushInstalled, pushCheckGone, pushProblems, pushedUnchecked, withAttention } from './prepush'
import { authorOf, uuidv7 } from './identity'
import { ct } from './messages'
import type { ProjectRef } from './project'
import { configAbove, projectRefOf } from './project'
import { PmKeptError, RecordShutError, StoreError, agentsKept, allProjects, changeActor, changeProject, damagedFiles, formerAgent, keptProjects, listIn, loadProject, paths, readJsonFile, writeAtomic } from './store'
import type { NoteUnread } from './store'
import { VERSION } from './version'
import type { Actor, CoreItem, CoreProject } from './types'

export const BOARD_TOOL = 'mcp__project-pm__board'
export const LEDGER_TOOL = 'mcp__project-pm__ledger'
export const REPORT_TOOL = 'mcp__project-pm__report'
export const PM_TOOL = 'mcp__project-pm__pm'

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)

/** That git gave no answer about the project in `path`, which is not that there is none (T-287). */
export const gitNoAnswer = async (why: NoAnswer, path: string) => ct('error.gitNoAnswer', { reason: await whyNoAnswer(why, await configAbove(path)), path })

/** Why there is no project to work on: none there, or git gave no answer about it (T-287). */
async function noProject(ctx: Ctx, input: Record<string, unknown>, asked: { is: 'none' } | NoAnswer): Promise<ToolResult> {
  const path = str(input.project)?.trim() || ctx.cwd
  // A network folder was never asked about (projectOf): say why, not that it has no git.
  if (plainLocalPath(path, ctx.cwd) === null) return { text: ct('error.remotePath', { path }), structured: { error: 'remote_path', path }, isError: true }

  // `asked` tells where there is no git only with what git itself says of that: a start that failed may be a folder that is gone.
  const noAnswer = async (why: NoAnswer): Promise<ToolResult> => ({ text: await gitNoAnswer(why, path), structured: { error: 'git_no_answer', path }, isError: true })
  if (asked.is === 'unknown' && !isNoGit(asked)) return noAnswer(asked)

  // No git that works on this computer: there is nothing to turn on for the project yet.
  const git = await askGit(ctx.run)
  if (git.is === 'unknown') return noAnswer(git)
  if (git.is === 'none') return { text: ct('error.noGitInTool'), structured: { error: 'no_git', path }, isError: true }

  return { text: ct('error.notGit', { path }), structured: { error: 'not_git', path }, isError: true }
}

function failed(err: unknown): ToolResult {
  const text = err instanceof StoreError ? err.message : ct('error.cannotWrite', { reason: err instanceof Error ? err.message : String(err) })

  return { text, structured: { error: 'store', message: text }, isError: true }
}

/** The project's HEAD, in full; null outside git. */
async function headOf(ctx: Ctx, ref: ProjectRef): Promise<string | null> {
  const sha = (await ctx.run(['git', 'rev-parse', 'HEAD'], ref.cwd, GIT_TIMEOUT_MS))?.trim() ?? ''

  return /^[0-9a-f]{40}$/i.test(sha) ? sha.toLowerCase() : null
}

/** A commit as git names it in full, when the project holds it; else the text as given (another repository's hash stays readable). */
async function fullSha(ctx: Ctx, ref: ProjectRef, sha: string): Promise<string> {
  const full = await ctx.run(['git', 'rev-parse', '--verify', '--quiet', `${sha}^{commit}`], ref.cwd, GIT_TIMEOUT_MS)

  return full && /^[0-9a-f]{40}$/i.test(full) ? full.toLowerCase() : sha.toLowerCase()
}

// ── Owners: whether the session or agent an item is handed to has delivered ──

const BLOCKING: Partial<Record<Status, true>> = { ci: true, failed: true, limit: true, unreleased: true, running: true, waiting: true, asking: true, open: true }

/** Facts for one session's latest words: its CI and push, asked now (an owner's close waits on them). */
async function factsFor(ctx: Ctx, id: string, cwd: string, track: Track | undefined, word?: LastWord): Promise<{ ci?: CiCheck; push?: PushCheck }> {
  if (!track && !word) return {}
  const said = ciWords(track, word)
  const push = await checkPush(ctx.facts, id, cwd, said)
  const ci = isCiPending(said) ? await checkCi(ctx.facts, id, cwd, said, track?.turnAt || ctx.now()) : undefined

  return { ci, push }
}

/** An owner no longer listed, with its CI and push: what the PM's mod last found (its round), else asked now. */
async function goneWithFacts(ctx: Ctx, gone: GoneSession, found: { ci: Record<string, CiCheck>; push: Record<string, PushCheck> }): Promise<GoneOwner> {
  const { id, cwd } = gone.session
  const { ci, push } = found.ci[id] || found.push[id] ? { ci: found.ci[id], push: found.push[id] } : await factsFor(ctx, id, cwd, gone.track, gone.word)

  return goneOwnerOf(gone, ci, push)
}

/** Whether the project's checked-out branch has a commit, as itself or picked over (`git cherry`); false when git does not say. */
async function isInHead(ctx: Ctx, ref: ProjectRef, commit: string): Promise<boolean> {
  // `merge-base --is-ancestor` answers by its exit code alone: run's '' is yes, null is no.
  if ((await ctx.run(['git', 'merge-base', '--is-ancestor', commit, 'HEAD'], ref.path, GIT_TIMEOUT_MS)) !== null) return true

  return !!(await ctx.run(['git', 'cherry', 'HEAD', commit, `${commit}^`], ref.path, GIT_TIMEOUT_MS))?.startsWith('-')
}

/** An agent's own id, of an owner as a work item names it (`agent:<id>`). */
const agentIdOf = (owner: string) => heldKey(owner).replace(/^agent:/, '')

/** What keeps an agent the PM has no record of from counting as delivered, or null (the mod's unrecordedHold, T-122). */
async function unrecordedHold(ctx: Ctx, ref: ProjectRef, owner: string, marks: CoreProject['agentMarks'], unread: string | null, found: AgentRecord | null): Promise<HeldOwner | null> {
  if (unread) return { why: t('blocker.agentUnknown', { id: shortId(owner), why: unread }), hasDelivered: false }
  if (!found) return null
  const former = markedAgents([found], marks)[0]!
  if (former.state === 'verify' && former.commit && !former.uncommitted && (await isInHead(ctx, ref, former.commit))) return null
  const why = formerAgentBlocker(former, marks)

  return why ? { why, hasDelivered: hasDelivered(former) } : null
}

/** Why an owner's own record cannot be read, in words, or null. */
function unreadOwner(found: ProjectSessions, owner: string): string | null {
  const id = Object.keys(found.unread).find(one => isSameId(one, owner))
  if (!id) return null
  const one = found.everyone.find(s => s.id === id)

  return found.unread[id]!(one ? sessionName(one, found.tracks[id]) : shortId(id))
}

/** What formerAgent found for the board, by its data folder and the agent's id: that record is not kept up, and a web board asks every few seconds. */
const formerFound = new Map<string, { one: AgentRecord | null; at: number }>()
const FORMER_AGAIN_MS = 10 * 60_000

/**
 * The open work items' owners whose record is missing though they may not have delivered, for the board (T-122): agents
 * the PM has no record of (the mod's checkHeldOwners), and sessions whose own record cannot be read.
 */
async function heldOwnersOf(ctx: Ctx, ref: ProjectRef, project: CoreProject, found: ProjectSessions): Promise<Record<string, HeldOwner>> {
  const held: Record<string, HeldOwner> = {}
  for (const id of Object.keys(found.unread)) held[heldKey(id)] = { why: unreadOwner(found, id)!, hasDelivered: false }
  const owners = new Set(project.ledger.flatMap(i => (i.status === 'open' && i.owner && isAgentId(i.owner) ? [heldKey(i.owner)] : [])))
  for (const a of found.agents) owners.delete(heldKey(`agent:${a.id}`))
  if (owners.size === 0) return held
  const { agents, unread } = await agentsKept(project.pmId, ctx.env)
  for (const owner of owners) {
    const isIt = (a: AgentRecord) => isSameId(`agent:${a.id}`, owner)
    // One that is there though `found` lacks it: the PM's own, whose round cannot be read, or a session's of the core's.
    const record = markedAgents([...found.actors.flatMap(a => a.agents ?? []), ...agents], project.agentMarks).find(isIt)
    if (record) {
      const why = agentBlocker(record, project.agentMarks)
      if (why) held[owner] = { why, hasDelivered: hasDelivered(record) }
      continue
    }
    const key = `${paths(ctx.env).legacySession('local_')} ${owner}`
    let known = formerFound.get(key)
    if (!unread && (!known || ctx.now() - known.at >= FORMER_AGAIN_MS)) formerFound.set(key, (known = { one: await formerAgent(agentIdOf(owner), ctx.env), at: ctx.now() }))
    const hold = await unrecordedHold(ctx, ref, owner, project.agentMarks, unread, unread ? null : (known?.one ?? null))
    if (hold) held[owner] = hold
  }

  return held
}

/**
 * Why the owner's work cannot be counted done yet, or null (the mod's ownerBlocker, with the core's actors for the
 * desktop app's session list). An agent holds the close until its record says done; a session until its report,
 * its words and git and GitHub say it delivered; one the app no longer lists, unless it had finished when it was last
 * seen (T-114); an owner nobody knows of any more holds nothing. An agent without a record holds it where the PM's
 * record cannot be read, or was damaged: it may be running still (T-120). One the PM before this one started goes by
 * that PM's record, but for a commit git says is merged since (T-122).
 */
export async function ownerBlocker(ctx: Ctx, ref: ProjectRef, owner: string, pmId: string | null = null): Promise<string | null> {
  const found = await projectSessions(ref, [owner], ctx.env, pmId, ctx.now())
  const { everyone, tracks, actors, words } = found
  if (isAgentId(owner)) {
    // As the PM marked them (agent_done, T-74): a mark of done lets the close go on.
    const marks = (await loadProject(ref, ctx.env)).agentMarks
    // The PM's own record is read here too: `found` has its agents only where its round can be read.
    const { agents, unread } = await agentsKept(pmId, ctx.env)
    const record = markedAgents([...found.agents, ...actors.flatMap(a => a.agents ?? []), ...agents], marks).find(a => isSameId(`agent:${a.id}`, owner))
    if (record) return agentBlocker(record, marks)

    return (await unrecordedHold(ctx, ref, owner, marks, unread, unread ? null : await formerAgent(agentIdOf(owner), ctx.env)))?.why ?? null
  }
  const one = everyone.find(s => isSameId(s.id, owner))
  // Nothing else that is known of a session stands for its own record (T-122): one that cannot be read holds the close.
  const unread = unreadOwner(found, owner)
  if (!one) {
    const gone = found.gone.find(g => isSameId(g.session.id, owner))

    return (gone && goneBlocker(await goneWithFacts(ctx, gone, found))) || unread
  }
  const track = hasReport(tracks[one.id]) ? tracks[one.id] : undefined
  // Its transcript is being read again by the PM's mod (T-100): the status held on its last word meanwhile is what the
  // boards last showed, not where it stands, so it is none to close on, whichever it is.
  if (heldStatusOf(one, words[one.id], ctx.now())) return t('blocker.plain', { title: one.title, why: t('blocker.why.unread') })
  // A desktop session: what the PM's mod last found (its round), else asked now.
  const kept = found.ci[one.id] || found.push[one.id] ? { ci: found.ci[one.id], push: found.push[one.id] } : null
  const { ci, push } = kept ?? (await factsFor(ctx, one.id, one.cwd, track, words[one.id]))
  const status = statusOf(one, track, words[one.id], ctx.now(), ci, push)
  if (!BLOCKING[status]) return unread
  const said = quoteOf(track, words[one.id])
  // Stopped midway by an error (T-112): the error's own words, where the transcript gave them.
  const error = status === 'open' ? errorEndOf(one, track, words[one.id])?.said : null
  if (error) return t('blocker.quoted', { title: one.title, why: t('blocker.why.error'), said: clip(error, 120) })
  // Stopped midway by a usage limit (T-106): with when the limit resets, as its own words give it.
  const resets = status === 'limit' ? limitOf(one, track, words[one.id])?.resets : null
  const why = resets ? t('blocker.why.limitResumes', { time: resets }) : t(`blocker.why.${status === 'open' ? openWhy(one, track, words[one.id]) : (status as 'ci' | 'failed' | 'limit' | 'unreleased' | 'running' | 'waiting' | 'asking')}`)

  return said ? t('blocker.lastReport', { title: one.title, why, said: clip(said, 120) }) : t('blocker.plain', { title: one.title, why })
}

// ── ledger ──

export async function ledgerTool(ctx: Ctx, input: Record<string, unknown>): Promise<ToolResult> {
  const asked = await projectOf(ctx, input)
  if (asked.is !== 'value') return noProject(ctx, input, asked)
  const ref = asked.value
  try {
    return await ledgerOn(ctx, ref, input)
  } catch (err) {
    return failed(err)
  }
}

async function ledgerOn(ctx: Ctx, ref: ProjectRef, input: Record<string, unknown>): Promise<ToolResult> {
  const action = str(input.action)
  const now = ctx.now()
  if (action === 'list') {
    const project = await loadProject(ref, ctx.env)
    if (input.id === undefined) {
      const isAll = input.include_done === true
      const items = isAll ? project.ledger : project.ledger.filter(i => i.status === 'open')

      return { text: ledgerText(project.ledger, isAll, input.full !== true), structured: { items: items.map(itemJson) } }
    }
    const one = project.ledger.find(i => i.id === Number(input.id))

    return one ? { text: ledgerRow(one, true), structured: { item: itemJson(one) } } : { text: t('ledger.notFound', { id: String(input.id) }), structured: { error: 'not_found' } }
  }
  if (action === 'add') {
    const text = str(input.text)?.trim()
    if (!text) return { text: t('ledger.needText'), structured: { error: 'need_text' } }
    const author = await authorOf(ctx.actor, ref.cwd, ctx.run, ctx.env)
    const done = await changeProject(
      ref,
      project => {
        const criteria = str(input.criteria)?.trim()
        const item: CoreItem = {
          id: project.nextId,
          text,
          owner: str(input.owner)?.trim() || null,
          status: 'open',
          note: str(input.note) ?? '',
          createdAt: now,
          updatedAt: now,
          ...(criteria ? { criteria } : {}),
          uid: uuidv7(now),
          createdBy: author,
          updatedBy: author,
          rev: 1,
        }

        return { project: { ...project, ledger: [...project.ledger, item], nextId: project.nextId + 1 }, result: item }
      },
      ctx.env,
    )
    const item = done!.result

    return { text: `${t('ledger.added', { code: itemCode(item.id), id: item.id })}\n${ledgerRow(item, true)}`, structured: { item: itemJson(item), revision: done!.project.revision } }
  }
  if (action === 'update') return ledgerUpdate(ctx, ref, input, now)
  if (action === 'agent_done') return agentDone(ctx, ref, input, now)

  return { text: t('ledger.badAction'), structured: { error: 'bad_action' } }
}

/**
 * agent_done (T-74): the PM marks one of its own ended agents done (the default) or dropped, once what it waited on is
 * settled. The mark goes into the project (both copies), where the mod's checks and every board read it.
 */
async function agentDone(ctx: Ctx, ref: ProjectRef, input: Record<string, unknown>, now: number): Promise<ToolResult> {
  const project = await loadProject(ref, ctx.env)
  if (!project.pmId || !isSameId(project.pmId, ctx.actor)) return { text: t('ledger.agentNotPm'), structured: { error: 'not_pm' } }
  const state = str(input.status) ?? 'done'
  if (state !== 'done' && state !== 'dropped') return { text: t('ledger.agentBadState'), structured: { error: 'bad_state' } }
  const agents = markedAgents((await projectSessions(ref, [], ctx.env, project.pmId, now)).agents, project.agentMarks)
  const written = str(input.agent) ?? ''
  const found = agentToMark(agents, written)
  if ('error' in found) return { text: agentMarkRefusal(found.error, written, agents), structured: { error: found.error === 'running' ? 'agent_running' : 'agent_not_found' } }
  await changeProject(ref, current => ({ project: { ...current, agentMarks: withMark(current.agentMarks, { id: found.one.id, state, at: now }) }, result: null }), ctx.env)

  return { text: t('ledger.agentMarked', { name: agentName(found.one), state: t(`agent.state.${state}`) }), structured: { agent: found.one.id, state } }
}

/** How often an update decides again on an item others keep changing, before it says so and changes nothing. */
const UPDATE_TRIES = 6

/** What an update comes to for the item as it stands: its answer (nothing is written), an owner to ask about first, or what to write. */
type Decided = { answer: ToolResult } | { ask: string } | { owner: string | null; qa: CoreItem['qa']; isRecorded: boolean; refusal: string | null }

/**
 * An update of one item. The owner, the QA verdict and whether a close is refused are decided on the item as it is
 * under the lock (T-107): what another session wrote meanwhile stands. The slow parts (git, GitHub, where the owner
 * stands) are asked before it, and never under it; when the item then has an owner not asked about, all is decided
 * again on the item as it is now. With a PM, only the PM records a verdict (T-108), whoever is the PM under the lock.
 */
async function ledgerUpdate(ctx: Ctx, ref: ProjectRef, input: Record<string, unknown>, now: number): Promise<ToolResult> {
  const id = typeof input.id === 'number' ? input.id : Number(input.id)
  const missing: ToolResult = { text: t('ledger.notFound', { id: String(input.id) }), structured: { error: 'not_found' } }
  const itemNow = async () => {
    const project = await loadProject(ref, ctx.env)

    return { item: project.ledger.find(i => i.id === id), pmId: project.pmId }
  }
  let { item, pmId } = await itemNow()
  if (!item) return missing
  const status = str(input.status)
  const asked = str(input.qa_sha)?.trim()
  const head = input.qa !== undefined ? (asked ? await fullSha(ctx, ref, asked) : await headOf(ctx, ref)) : null
  // Why each owner asked about holds a close, or null: ownerBlocker's answers, by the owner's id.
  const blockers = new Map<string, string | null>()
  const ownerKey = (owner: string) => owner.trim().toLowerCase()
  const decide = (one: CoreItem, pm: string | null): Decided => {
    // Any other session's call with a verdict changes nothing, its other fields included.
    if (input.qa !== undefined && pm && !isSameId(pm, ctx.actor)) return { answer: { text: `${ctx.app ? ct('antigravity.qaNotPm') : t('ledger.qaNotPm')}\n${ledgerRow(one)}`, structured: { error: 'not_pm', pmId: pm, item: itemJson(one) } } }
    const owner = input.owner === undefined ? one.owner : str(input.owner)?.trim() || null
    const isClosing = status === 'done' && one.status !== 'done' && !(input.force === true && str(input.note)?.trim())
    // The QA core (hooks/qa.ts) decides first: a verdict it cannot record changes nothing.
    const checked = qaUpdate(one, input, owner, ctx.actor, now, isClosing, head)
    if ('error' in checked) return { answer: { text: `${checked.error}\n${ledgerRow(one)}`, structured: { error: 'qa', message: checked.error, item: itemJson(one) } } }
    let refusal = checked.refusal
    if (isClosing && !refusal && owner) {
      const blocker = blockers.get(ownerKey(owner))
      if (blocker === undefined) return { ask: owner }
      if (blocker) refusal = t('ledger.refused', { code: itemCode(id), blocker })
    }
    if (refusal && !checked.isRecorded) return { answer: { text: `${refusal}\n${ledgerRow(one)}`, structured: { refused: refusal, item: itemJson(one) } } }

    return { owner, qa: checked.qa, isRecorded: checked.isRecorded, refusal }
  }
  for (let tries = 0; tries < UPDATE_TRIES; tries++) {
    const early = decide(item, pmId)
    if ('answer' in early) return early.answer
    if ('ask' in early) {
      blockers.set(ownerKey(early.ask), await ownerBlocker(ctx, ref, early.ask, pmId))
      ;({ item, pmId } = await itemNow())
      if (!item) return missing
      continue
    }
    const written = await writeUpdate(ctx, ref, input, now, id, decide)
    if (!('ask' in written)) return written.answer
    ;({ item, pmId } = await itemNow())
    if (!item) return missing
  }

  return { text: `${ct('ledger.keptChanging', { code: itemCode(id) })}\n${ledgerRow(item)}`, structured: { error: 'kept_changing', item: itemJson(item) } }
}

/** Writes an update of item `id` as `decide` has it for the item under the lock; writes nothing when that is an answer or an owner to ask about. */
async function writeUpdate(ctx: Ctx, ref: ProjectRef, input: Record<string, unknown>, now: number, id: number, decide: (item: CoreItem, pm: string | null) => Decided): Promise<{ answer: ToolResult } | { ask: string }> {
  const status = str(input.status)
  const author = await authorOf(ctx.actor, ref.cwd, ctx.run, ctx.env)
  const commit = str(input.commit)?.trim() ? await fullSha(ctx, ref, str(input.commit)!.trim()) : null
  let refusal: string | null = null
  const unwritten: ({ answer: ToolResult } | { ask: string })[] = []
  const done = await changeProject(
    ref,
    project => {
      // Read again under the lock: another session may have changed it since.
      const now_ = project.ledger.find(i => i.id === id)
      const decided = now_ ? decide(now_, project.pmId) : { answer: { text: t('ledger.notFound', { id: String(input.id) }), structured: { error: 'not_found' } } }
      if (!now_ || 'answer' in decided || 'ask' in decided) {
        unwritten.push(decided as { answer: ToolResult } | { ask: string })

        return null
      }
      const { owner } = decided
      refusal = decided.refusal
      const criteria = typeof input.criteria === 'string' ? input.criteria.trim() || undefined : now_.criteria
      const qa = decided.qa && decided.isRecorded ? { ...decided.qa, ...(author.person ? { byPerson: author.person } : {}) } : decided.qa
      const changed: CoreItem = {
        ...now_,
        text: str(input.text)?.trim() || now_.text,
        owner,
        status: !refusal && (status === 'open' || status === 'done' || status === 'dropped') ? status : now_.status,
        note: str(input.note) ?? now_.note,
        updatedAt: now,
        ...(criteria ? { criteria } : {}),
        ...(qa ? { qa } : {}),
        updatedBy: author,
        rev: (now_.rev ?? 0) + 1,
      }
      if (!criteria) delete changed.criteria
      // Handed over: the owner it leaves is kept, as v0.9.1's mod keeps it (hooks/actions.ts), so a session stopped
      // mid-work that gave it up is not waited on (isHandedOff). Each owner once, the latest to leave last.
      if (now_.owner && !isSameId(now_.owner, owner)) changed.formerOwners = [...(now_.formerOwners ?? []).filter(o => !isSameId(o, now_.owner!)), now_.owner.trim()]
      if (!qa) delete changed.qa
      // When it closed, kept through later edits; gone on reopening (T-59), as the mod keeps it.
      const closed = closeTimeOf(now_, changed.status, now)
      if (closed === undefined) delete changed.closedAt
      else changed.closedAt = closed
      if (commit && !(changed.commits ?? []).includes(commit)) changed.commits = [...(changed.commits ?? []), commit]

      return { project: { ...project, ledger: project.ledger.map(i => (i.id === id ? changed : i)) }, result: changed }
    },
    ctx.env,
  )
  if (!done) return unwritten[0]!
  const changed = done.result
  if (refusal) return { answer: { text: `${qaKeptText(refusal)}\n${ledgerRow(changed, true)}`, structured: { refused: refusal, item: itemJson(changed), revision: done.project.revision } } }

  // One line (T-48), the mod's own words (hooks/actions.ts): the PM knows what it asked for.
  return { answer: { text: t('ledger.updated', { code: itemCode(id), fields: updatedFields(input) }), structured: { id, rev: changed.rev, revision: done.project.revision } } }
}

export function itemJson(item: CoreItem) {
  return {
    id: item.id,
    code: itemCode(item.id),
    uid: item.uid ?? null,
    text: item.text,
    status: item.status,
    owner: item.owner,
    note: item.note,
    criteria: item.criteria ?? null,
    qa: item.qa ?? null,
    commits: item.commits ?? [],
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    closedAt: item.closedAt ?? null,
    createdBy: item.createdBy ?? null,
    updatedBy: item.updatedBy ?? null,
    rev: item.rev ?? null,
  }
}

// ── report ──

export async function reportTool(ctx: Ctx, input: Record<string, unknown>): Promise<ToolResult> {
  const made = reportOf(input)
  if (!made) return { text: t('report.badStatus'), structured: { error: 'bad_status' } }
  const asked = await projectOf(ctx, input)
  if (asked.is !== 'value') return noProject(ctx, input, asked)
  const ref = asked.value
  const now = ctx.now()
  const actorId = str(input.actor)?.trim() || ctx.actor
  try {
    const detail = str(input.detail)?.trim()
    if (detail) {
      const file = paths(ctx.env).report(actorId, now)
      await writeAtomic(file, `${detail}\n`)
      made.detail = file
    }
    const title = str(input.title)?.trim()
    await changeActor(
      actorId,
      old => ({
        ...(old ?? { id: actorId, tool: ctx.tool, title: '', cwd: ref.cwd, lastSeenAt: now }),
        id: actorId,
        tool: old?.tool ?? ctx.tool,
        title: title || old?.title || '',
        cwd: old?.cwd ?? ref.cwd,
        projectKey: ref.key,
        lastSeenAt: now,
        report: made,
        reportAt: now,
      }),
      ctx.env,
    )
    let note = ''
    const itemId = input.item === undefined ? null : Number(input.item)
    if (itemId !== null && made.commit) {
      const commit = await fullSha(ctx, ref, made.commit)
      const author = await authorOf(ctx.actor, ref.cwd, ctx.run, ctx.env)
      const done = await changeProject(
        ref,
        project => {
          const item = project.ledger.find(i => i.id === itemId)
          if (!item || (item.commits ?? []).includes(commit)) return null
          const changed: CoreItem = { ...item, commits: [...(item.commits ?? []), commit], updatedAt: now, updatedBy: author, rev: (item.rev ?? 0) + 1 }

          return { project: { ...project, ledger: project.ledger.map(i => (i.id === itemId ? changed : i)) }, result: true }
        },
        ctx.env,
      )
      if (!done && !(await loadProject(ref, ctx.env)).ledger.some(i => i.id === itemId)) note = `\n${ct('report.itemMissing', { id: String(itemId) })}`
    }
    const project = await loadProject(ref, ctx.env)
    const text = !project.pmId
      ? ct('report.noPmYet', { status: made.status })
      : made.detail
        ? ct('report.recordedDetail', { status: made.status, path: made.detail })
        : ct('report.recorded', { status: made.status })

    return { text: `${text}${note}`, structured: { actor: actorId, report: made, pm: project.pmId } }
  } catch (err) {
    if (err instanceof RecordShutError) return failed(new StoreError(ct('report.notKept', { why: err.message })))

    return failed(err)
  }
}

// ── pm ──

/** The PM's instructions (the mod's ROLE), with the tools' names as Claude Code calls them, and what a terminal lacks of them (T-124). */
export function roleText(ref: ProjectRef, actor: string, app?: Ctx['app']): string {
  if (app) return `${t('role.text', { project: ref.name, path: ref.path, board: 'board', ledger: 'ledger' })}\n\n${ct('antigravity.role')}`
  const role = t('role.text', { project: ref.name, path: ref.path, board: BOARD_TOOL, ledger: LEDGER_TOOL })

  return actor.startsWith('local_') ? role : `${role}\n\n${ct('pm.inTerminal')}`
}

/**
 * Why `pm claim` with `handover_from` is refused, or null: the project's PM must be that session, and its own record
 * (the mod's track, or the core's actor) must say it started this one (`selfHandoff.to`). A record that cannot be read
 * is no record that says otherwise: which file, and why, is said (T-120).
 */
export async function handoverRefusal(ctx: Ctx, ref: ProjectRef, from: string): Promise<string | null> {
  const project = await loadProject(ref, ctx.env)
  if (project.pmId !== from) return ct('pm.handoverNotPm', { from, project: ref.name })
  const unread: string[] = []
  const noteUnread = (err: Error) => {
    unread.push(err.message)

    return null
  }
  const track = await readJsonFile<Track>(paths(ctx.env).legacySession(from)).catch(noteUnread)
  const actor = await readJsonFile<Actor & { selfHandoff?: { to?: string } }>(paths(ctx.env).actor(from)).catch(noteUnread)
  const to = track?.selfHandoff?.to ?? actor?.selfHandoff?.to
  if (to === ctx.actor) return null

  return unread.length ? ct('pm.handoverUnreadable', { from, actor: ctx.actor, why: unread.join(' ') }) : ct('pm.handoverNotStarted', { from, actor: ctx.actor })
}

/** Another PM by the tool it is in, never by its id. */
function pmInWords(id: string): string {
  return t(id.startsWith('antigravity') ? 'claim.inAntigravity' : /^(?:local_|claude-code:)/.test(id) ? 'claim.inClaude' : 'claim.inOther')
}

/**
 * The PM this chat's last claim of the project was refused for, which told it to ask the user; undefined where none was
 * (T-252). No other answer opens the way to taking over, whatever it says of the PM.
 */
export function refusedFor(ctx: Ctx, ref: ProjectRef): string | undefined {
  return ctx.refused.get(seatIn(ctx, ref))
}
const seatIn = (ctx: Ctx, ref: ProjectRef) => `${ctx.actor}\n${ref.key}`

/**
 * `pm`. A claim replaces another PM only where it names that one (`take_over_from`, or the PM's own hand-over): the
 * store sees to it (changeProject), for every caller alike (T-252). Else the answer says who the PM is, and to ask; only
 * after that answer does the name count. Whether the user was then asked, no text can prove.
 * `by_mod`, in no description: the desktop mod, which asks the person itself (hooks/actions.ts askForRole) and takes this
 * argument out of the model's own calls. Its first claim counts, and it is told the PM's id. The mod runs in Claude Code
 * alone: over any other tool's connection (Codex) the argument is the model's own, and says nothing (T-271). In a
 * terminal's Claude Code without the mod it is the model's own too, which nothing here can tell from the mod's.
 */
export async function pmTool(ctx: Ctx, input: Record<string, unknown>): Promise<ToolResult> {
  const action = str(input.action)
  if (action !== 'claim' && action !== 'release' && action !== 'status') return { text: ct('pm.badAction'), structured: { error: 'bad_action' } }
  const asked = await projectOf(ctx, input)
  if (asked.is !== 'value') return noProject(ctx, input, asked)
  const ref = asked.value
  const isMod = input.by_mod === true && ctx.tool === 'claude-code'
  try {
    if (action === 'claim') {
      // A PM's own hand-over (T-48): only the session the old PM started takes over from it, and only while it is the PM.
      const from = str(input.handover_from)?.trim()
      if (from) {
        const refusal = await handoverRefusal(ctx, ref, from)
        if (refusal) return { text: refusal, structured: { error: 'handover_refused' } }
      }
      const named = str(input.take_over_from)?.trim()
      const agreed = isMod || named === refusedFor(ctx, ref) ? named : undefined
      const done = await changeProject(ref, project => ({ project: { ...project, pmId: ctx.actor, isDismissed: false }, result: project.pmId }), ctx.env, { pmFrom: from || agreed })
      // A yes is for once.
      ctx.refused.delete(seatIn(ctx, ref))
      const before = done!.result
      const said = before && before !== ctx.actor ? ct('pm.tookOver', { actor: ctx.actor, project: ref.name, before }) : ct('pm.claimed', { actor: ctx.actor, project: ref.name })
      // The PM itself, reading its rules again (hook.pmRules): the user has not just made it the PM.
      const next = before === ctx.actor ? '' : `\n\n${ctx.app ? ct('antigravity.justClaimed') : t('role.justClaimed')}`

      return { text: `${said}\n\n${roleText(ref, ctx.actor, ctx.app)}${next}`, structured: { pmId: ctx.actor, before: before ?? null, project: ref.name } }
    }
    if (action === 'release') {
      const project = await loadProject(ref, ctx.env)
      if (project.pmId !== ctx.actor) return { text: ct('pm.notPm', { actor: ctx.actor, project: ref.name, pm: project.pmId ?? ct('pm.nobody') }), structured: { pmId: project.pmId } }
      await changeProject(ref, p => (p.pmId === ctx.actor ? { project: { ...p, pmId: null }, result: true } : null), ctx.env, { pmFrom: ctx.actor })

      return { text: ct('pm.released', { project: ref.name }), structured: { pmId: null } }
    }
    const project = await loadProject(ref, ctx.env)
    const url = ctx.app ? null : await boardUrl(ctx, ref)
    const open = project.ledger.filter(i => i.status === 'open').length
    // Another PM's id is of no use to the model, which would only take it for the name that a claim wants (T-252).
    const pm = !project.pmId ? ct('pm.nobody') : isMod || ctx.app || project.pmId === ctx.actor ? project.pmId : pmInWords(project.pmId)

    return {
      text: ct('pm.status', { project: ref.name, path: ref.path, pm, open, total: project.ledger.length, url: ctx.app ? ct('antigravity.board') : (url ?? (await howToOpen(ctx, ref))) }),
      structured: { project: ref.name, path: ref.path, pmId: project.pmId, open, total: project.ledger.length, boardUrl: url },
    }
  } catch (err) {
    // An error, and no answer like the others: a mod before 1.17.0 takes those for a claim that was made.
    if (err instanceof PmKeptError && action === 'claim') ctx.refused.set(seatIn(ctx, ref), err.pmId)
    if (err instanceof PmKeptError) return { text: ct('pm.hasPm', { project: ref.name, pm: pmInWords(err.pmId), id: err.pmId }), structured: { error: 'has_pm', pmId: err.pmId, project: ref.name }, isError: true }

    return failed(err)
  }
}

/** How to open the web board that is not running: by `git pm`, or by the program itself where that alias is the person's own, which init leaves alone (T-168). */
async function howToOpen(ctx: Ctx, ref: ProjectRef): Promise<string> {
  const alias = await ctx.run(['git', 'config', '--get', 'alias.pm'], ref.path)
  const entries = await listIn<{ kind?: unknown; project?: unknown; value?: unknown; command?: unknown }>(paths(ctx.env).installLog, 'entries')
  const own = entries.filter(e => e.project === ref.key)
  // In a hooks folder several projects share, the hook's entry may be another's: Claude Code's hooks start the same program.
  const command = (own.find(e => e.kind === 'prepush') ?? entries.find(e => e.kind === 'hooks'))?.command
  if (alias === null || typeof command !== 'string' || own.some(e => e.kind === 'alias' && e.value === alias)) return ct('pm.noBoardUrl')

  return ct('pm.noBoardUrlOwn', { command: `${command} open` })
}

/**
 * The web board's address with the page's key, while `serve` runs (server.json, and its process still alive). Null for a
 * server an earlier version started: its one key opens more than the page (T-114), and `open` starts this version's.
 */
export async function boardUrl(ctx: Ctx, ref?: ProjectRef): Promise<string | null> {
  const server = await readJsonFile<{ port: number; token: string; mcpToken?: string; pid: number }>(paths(ctx.env).server).catch(() => null)
  if (!server?.port || !server.token || !server.mcpToken) return null
  try {
    process.kill(server.pid, 0)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EPERM') return null
  }
  const project = ref ? `&p=${encodeURIComponent(ref.key)}` : ''

  return `http://127.0.0.1:${server.port}/#t=${server.token}${project}`
}

// ── board ──

/** An Antigravity chat tells no title: words instead of the short id, which says nothing to people (T-224). */
const pmNamed = (id: string, name: string) => (name === shortId(id) && id.startsWith('antigravity') ? ct('antigravity.aChat') : name)

export type BoardJson = {
  /** pmName: the PM as people read it (T-43); pmId stays for programs. */
  project: { name: string; path: string; key: string; pmId: string | null; pmName: string | null }
  /** In words for people: sessions by name (T-43). */
  attention: { text: string; item?: number }[]
  /** ownerName: the owner as people read it, with its status (T-43); owner stays the id, for programs. */
  items: (ReturnType<typeof itemJson> & { qaShown: QaShown | null; ownerName: string })[]
  actors: BoardActor[]
  agents: unknown[]
  /** The PM's agents as the pane's cards show them (T-44): listed ones only; `agentsHidden` more are folded away. */
  agentCards: AgentCard[]
  agentsHidden: number
  /** The pane's figures and words, so the web board says and counts what the pane does (T-44). */
  pane: PaneJson
  progress: { done: number; total: number }
  /** The open items by kind, in the board's words (T-42): `text` is the line the pane and the text board say. */
  breakdown: OpenBreakdown
  /** The galaxy (T-73): its phase, the pictures the board inlines, and each body's card in the board's words. */
  cosmos: CosmosJson
  boardUrl: string | null
  revision: number
  sessionsError: string | null
  isCheckingCi: boolean
  /** Commits pushed past the pre-push check (git push --no-verify), newest first. */
  noPush: { branch: string; commits: string[] } | null
  /** Pushes the pre-push check could not check, in the last week. */
  pushProblems: { at: number; reason: string }[]
}

/** A session's card, as the pane draws it (T-44): its theme color (`look`), its steps, and its lines in the pane's words. */
export type BoardActor = {
  id: string
  tool: string
  status: Status
  label: string
  /** The pane's theme color for the status: warning, error, claude, planMode, permission, success, suggestion, inactive, subtle. */
  look: string
  /** The pane's own hue for the status's marks (its dot, its step bar). */
  hex: string
  title: string
  said: string
  at: number
  plan: { done: number; total: number }
  /** "Steps 3/7", in the pane's words; '' without a task list. */
  stepsText: string
  steps: Step['status'][]
  /** The step now (in progress, else the next), with how many more: "▸ Boost in-stock items (+3 more)". */
  current: string | null
  /** What the session left to follow up (the pane's caveat), else null; `summary` is the line otherwise. */
  caveat: string | null
  summary: string
  /** Listed among the active sessions, not folded with the ended ones. */
  isActive: boolean
  untracked: boolean
  /** "context 213k · idle 2h · wake ≈277k" (T-48), null with no figure. */
  context: string | null
  /** The PM's last compaction: "Compacted the conversation: 310k → 21k", else null. */
  compacted: string | null
  /** What it left running in the background, also once it reported done beside it (T-114), else null. */
  background: string | null
}

/** A body of the galaxy as the web board's card shows it: `key` names it in the picture; `ref` the session or agent, for programs. */
export type CosmosBodyJson = { key: string; ref: string | null; isSession: boolean; type: BodyType; typeName: string; cls: BodyClass; clsWord: string; word: string; name: string; card: CosmosCard }

/**
 * The galaxy for the web board (T-73): `wide` for a wide screen and `narrow` (the pane's size) for a phone, each with
 * the bodies it shows; `phase`, `since` and `lastOpen` as the project file keeps them (since 0: not known, nothing to play).
 */
export type CosmosJson = Cosmos & {
  /** The project's history (T-80): its cosmic timeline at both sizes, the readouts and their words (hooks/cosmic.ts). */
  history: CosmicJson
  isSingular: boolean
  alt: string
  wide: { svg: string; bodies: CosmosBodyJson[] }
  narrow: { svg: string; bodies: CosmosBodyJson[] }
  words: Record<'label' | 'hint' | 'legend' | 'code' | 'owner' | 'said' | 'next' | 'time' | 'close' | 'open', string>
}

/** `status`: the session status of the same meaning (agentStatus), whose rune the web board draws for it (T-63). */
export type AgentCard = { id: string; name: string; state: AgentState; status: Status; label: string; look: string; hex: string; time: string; meta: string[]; line: string; usage: string | null; isRunning: boolean }

export type PaneJson = {
  kpi: Kpi
  /** null with nothing to count (no work items, no steps). */
  percent: number | null
  words: Record<'project' | 'ratioCaption' | 'kpiRunning' | 'kpiAsking' | 'kpiOpen' | 'kpiAgents' | 'items' | 'itemsMeta' | 'agents' | 'agentsMeta' | 'sessions' | 'sessionsMeta' | 'showEnded' | 'hideEnded' | 'noLive' | 'noSessions' | 'caveat' | 'agentsHidden', string>
}

/** A work item's QA by the pane's theme colors (hooks/view.tsx QA_COLOR). */
const QA_LOOK: Record<QaShown, string | null> = { pass: 'success', fail: 'error', awaiting: 'warning', skipped: null }

/**
 * The board tool. `isForPeople`: the words as people read them, each session by name and never by its raw id (T-43;
 * `project-pm board` in a terminal, T-46); the model's board keeps the ids, which it assigns owners by, and is a
 * summary unless it asks for `full` (T-238).
 */
export async function boardTool(ctx: Ctx, input: Record<string, unknown>, isForPeople = false): Promise<ToolResult> {
  if (input.scope === 'all') return boardOfAll(ctx, input.include_done === true, input.full !== true, isForPeople)
  const asked = await projectOf(ctx, input)
  if (asked.is !== 'value') return noProject(ctx, input, asked)
  const ref = asked.value
  try {
    const { text, peopleText, json } = await boardOf(ctx, ref, input.include_done === true, ASKED_ONCE, input.full !== true)

    return { text: isForPeople ? peopleText : text, structured: withoutGalaxy(json) }
  } catch (err) {
    return failed(err)
  }
}

/** The board as the tool answers it: the galaxy's pictures are the web board's alone (T-73), kept out of the model's answer. */
function withoutGalaxy(json: BoardJson): Record<string, unknown> {
  const { cosmos: _cosmos, ...rest } = json

  return rest
}

/** Every project the core keeps, one board after another; then why, for each whose data cannot be read (T-113). */
async function boardOfAll(ctx: Ctx, isIncludingDone: boolean, isBrief: boolean, isForPeople: boolean): Promise<ToolResult> {
  try {
    const dir = join(paths(ctx.env).home, 'projects')
    const names = (await readdir(dir).catch(() => [] as string[])).filter(name => name.endsWith('.json'))
    const { kept, unreadable } = await allProjects(ctx.env)
    const boards: { text: string; peopleText: string; json: BoardJson }[] = []
    for (const name of names) {
      const one = kept.find(p => `${projectRefOf(p.path).file}.json` === name)
      if (one) boards.push(await boardOf(ctx, projectRefOf(one.path), isIncludingDone, ASKED_ONCE, isBrief))
    }
    const texts = [...boards.map(b => (isForPeople ? b.peopleText : b.text)), ...unreadable.map(one => one.message)]

    return { text: texts.length ? texts.join('\n\n---\n\n') : t('board.none'), structured: { projects: boards.map(b => withoutGalaxy(b.json)), ...(unreadable.length ? { unreadable } : {}) } }
  } catch (err) {
    return failed(err)
  }
}

/** Whether a process still runs (0, or none: a server that stopped). */
function isRunning(pid: number | undefined): boolean {
  if (!pid) return false
  try {
    return process.kill(pid, 0)
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
 * The board of one project: the mod's board text, and the same as JSON for the web board and other programs. `most`: the
 * programs it may start and how long it waits on them before it answers with what it holds (T-236; 3.1: every call
 * within 10 s). `isBrief`: `text`, the model's, is the summary (T-238); what people see never is.
 */
export async function boardOf(ctx: Ctx, ref: ProjectRef, isIncludingDone: boolean, most = REFRESH, isBrief = false): Promise<{ text: string; peopleText: string; json: BoardJson; project: CoreProject }> {
  const project = await loadProject(ref, ctx.env)
  const owners = project.ledger.filter(i => i.status === 'open' && i.owner).map(i => i.owner!)
  let found: ProjectSessions
  let sessionsError: string | null = null
  try {
    found = await projectSessions(ref, owners, ctx.env, project.pmId, ctx.now())
    if (found.errors.length) sessionsError = found.errors.join('; ')
  } catch (err) {
    sessionsError = err instanceof Error ? err.message : String(err)
    found = { sessions: [] as Session[], everyone: [] as Session[], archived: [] as Session[], gone: [] as GoneSession[], tracks: {} as Record<string, Track>, actors: [] as Actor[], errors: [], words: {}, ci: {}, push: {}, agents: [], unread: {}, stepsLost: {} }
  }
  // The PM is not one of the sessions it follows (the desktop app's list leaves the asking session out too).
  found = { ...found, sessions: found.sessions.filter(s => s.id !== project.pmId) }
  const now = ctx.now()
  const look = newLook(ctx.facts, most)
  const releases = keptReleases(ctx, ref, project, quietRun(look))
  // The push check: its record in the setup's log, the commits pushed past it, and whether git still runs it.
  const logUnread: Parameters<NoteUnread>[] = []
  const hook = await prePushInstalled(ref, ctx.env, (...said) => void logUnread.push(said))
  const hookAsks = Promise.all([
    hook && orLast(look, `pushed ${ref.key}`, () => pushedUnchecked(project, ref.path, lookRun(look), hook.baseline, names => commitsOf(look, ref.path, names))),
    hook && orLast(look, `check ${ref.key}`, () => pushCheckGone(ref, lookRun(look), hook.file)),
  ])
  // Its failure is the board's, told where it is awaited below.
  hookAsks.catch(() => {})
  // Git and GitHub for every idle session whose words leave a push or CI, and every owner no longer listed. A desktop
  // session's are what the PM's mod found at its last round (E2): not asked again.
  const words = found.words
  const ci: Record<string, CiCheck> = { ...found.ci }
  const push: Record<string, PushCheck> = { ...found.push }
  const isAsked = (id: string, track: Track | undefined, word: LastWord | undefined) => !found.ci[id] && !found.push[id] && (!!track || !!word)
  const askOf = (id: string, cwd: string, track: Track | undefined, word: LastWord | undefined) => ({ id, cwd, text: ciWords(track, word), saidAt: track?.turnAt || now })
  const facts = await boardFacts(
    look,
    [
      ...found.everyone.filter(s => !s.isRunning && (hasReport(found.tracks[s.id]) || !!words[s.id]) && isAsked(s.id, found.tracks[s.id], words[s.id])).map(s => askOf(s.id, s.cwd, found.tracks[s.id], words[s.id])),
      ...found.gone.filter(one => isAsked(one.session.id, one.track, one.word)).map(one => askOf(one.session.id, one.session.cwd, one.track, one.word)),
    ],
    hookAsks,
  )
  const gone: Record<string, GoneOwner> = {}
  for (const one of found.gone) gone[one.session.id] = goneOwnerOf(one, found.ci[one.session.id] ?? facts.get(one.session.id)?.ci, found.push[one.session.id] ?? facts.get(one.session.id)?.push)
  for (const s of found.everyone) {
    const known = facts.get(s.id)
    if (known?.ci) ci[s.id] = known.ci
    if (known?.push) push[s.id] = known.push
  }
  // The person's closing of their work items settles ended agents, as the mod's checkAgents does (T-49).
  // And the PM's own marks of them (agent_done, T-74), as the mod's checkAgents takes them in.
  const agents = settledAgents(markedAgents(found.agents, project.agentMarks), project.ledger)
  const input: BoardInput = {
    project: { name: ref.name, path: ref.path },
    sessions: found.sessions,
    everyone: found.everyone,
    archived: found.archived,
    gone,
    tracks: found.tracks,
    words,
    ci,
    push,
    ledger: project.ledger,
    // Every project's: an owner may work from another project's folder, as the pane reads it (T-59).
    ledgers: { ...Object.fromEntries((await keptProjects(ctx.env)).map(one => [projectRefOf(one.path).key, one.ledger])), [ref.key]: project.ledger },
    agents: agents.length ? agents : undefined,
    heldOwners: await heldOwnersOf({ ...ctx, run: quietRun(look) }, ref, project, found),
    stepsLost: Object.fromEntries(Object.entries(found.stepsLost).map(([id, file]) => [heldKey(id), file])),
    now,
    isIncludingDone,
    thresholds: await coreThresholds(ctx.env),
    pmId: project.pmId,
  }
  // The model's board names sessions with their ids; the web board's words, for people, by name alone (T-43).
  let text = boardText({ ...input, isBrief })
  const peopleInput = { ...input, isForPeople: true }
  let forPeople = boardText(peopleInput)
  const who = whoOf(peopleInput)
  const attend = (line: string, peopleLine = line) => {
    text = withAttention(text, line, t('board.section.attention'), t('board.none'))
    forPeople = withAttention(forPeople, peopleLine, t('board.section.attention'), t('board.none'))
  }
  // One copy of the project was damaged, the core's or the mod's, and the other stood in for it (T-113).
  for (const one of await damagedFiles(ref, ctx.env, now)) attend(damagedText(one))
  // The running web board's key, which Windows did not close to other accounts (T-113).
  const server = await readJsonFile<{ pid?: number; isNotClosed?: boolean }>(paths(ctx.env).server).catch(() => null)
  if (server?.isNotClosed && isRunning(server.pid)) attend(ct('board.serverNotClosed', { file: paths(ctx.env).server }))
  // This core is older than the one the settings start now (T-74): a session opened before an update keeps the program
  // it started with, /reload-plugins or not, and its board is that old program's.
  // Its log, and the lists below, say nothing where they cannot be read, not that there is nothing to say (T-122).
  const unreadAs = (key: 'board.installLogUnread' | 'board.pushProblemsUnread' | 'board.alertsUnread'): NoteUnread => (file, reason, isDamaged) =>
    attend(ct(key, { file, reason, next: ct(!isDamaged ? 'board.unreadShut' : key === 'board.installLogUnread' ? 'board.unreadLogDamaged' : 'board.unreadListDamaged') }))
  const configured = serverCoreVersion({ entries: await listIn(paths(ctx.env).installLog, 'entries') })
  // Inside another app it is that app's plugin, updated on its own (T-199).
  if (!ctx.app && configured && isOlderVersion(VERSION, configured)) attend(ct('board.coreOutdated', { running: VERSION, configured }))
  // Layer 1: commits that reached the remote past the pre-push check (6.2 point 5).
  for (const said of logUnread) unreadAs('board.installLogUnread')(...said)
  const [pushed, lostCheck] = await hookAsks
  if (pushed?.commits.length) attend(ct('board.noPush', { branch: pushed.branch, n: pushed.commits.length, sha: pushed.commits[0]!.slice(0, 7) }))
  // The push check init put in, when git no longer runs it, or that cannot be told (T-107).
  // Where git does not say, no line is made of it (T-107): the board's last found one stands, and it asks again.
  if (lostCheck && !('is' in lostCheck)) attend(lostCheck.state === 'missing' ? ct('board.pushCheckMissing', { folder: lostCheck.folder }) : ct('board.pushCheckUnsure', { file: lostCheck.file }))
  // Pushes the check let through because it could not check them (6.2), for a week.
  const problems = await pushProblems(ref, ctx.env, now, unreadAs('board.pushProblemsUnread'))
  for (const problem of problems) attend(ct('board.pushNotChecked', { when: localMinute(problem.at), reason: problem.reason }))
  // The guidelines file changed without the person agreeing (guard.ts: only noticed, never put back), for a week.
  for (const alert of await guidelinesAlerts(ref, ctx.env, now, unreadAs('board.alertsUnread'))) attend(alertText(alert, localMinute(alert.at)), alertText(alert, localMinute(alert.at), who))
  const isCheckingCi = look.isLeft
  const notes = [...(sessionsError ? [ct('board.noSessionsRead', { error: sessionsError })] : []), ...(isCheckingCi ? [ct('board.ciChecking')] : [])]
  for (const note of notes) {
    text += `\n\n${note}`
    forPeople += `\n\n${note}`
  }
  const url = await boardUrl(ctx, ref)
  const actorById = new Map(found.actors.map(a => [a.id, a]))
  const statusById = new Map<string, Status>()
  // As the board and the pane read it: the person's closing (settledAt) and a handover (isHandedOff) count too.
  // Every project's work items for what a session owns, its own project's for the codes it names (boardStatusOf, T-59).
  const { all: everyItem, namedOf } = ledgerViewsOf(input)
  for (const s of found.everyone) {
    const track = hasReport(found.tracks[s.id]) ? found.tracks[s.id] : undefined
    statusById.set(s.id, statusOf(s, track, words[s.id], now, ci[s.id], push[s.id], settledAt(s.id, everyItem), isHandedOff(s.id, everyItem), closedAt(s.id, track, everyItem, namedOf(s))))
  }
  // Each item's QA as the text board reads it (deliveredOf), so the web board's counts and the board's words agree (T-42).
  const isDelivered = deliveredOf(input)
  const openItems = project.ledger.filter(i => i.status === 'open')
  const breakdown = openBreakdown(openItems.map(item => ({ item, qa: qaShown(item, isDelivered(item.owner)) })))
  const counted = project.ledger.filter(i => i.status !== 'dropped')
  const ownerName = ownerTextOf(peopleInput)
  const pmTrack = project.pmId ? found.tracks[project.pmId] : undefined
  const pmSession = project.pmId ? found.everyone.find(s => s.id === project.pmId) : undefined
  // ── What the pane shows (hooks/view.tsx renderPane), for the web board to draw alike (T-44) ──
  const trackFor = (s: Session) => found.tracks[s.id] ?? (actorById.get(s.id) ? trackOf(actorById.get(s.id)!) : undefined)
  const isOwner = (s: Session) => openItems.some(item => isSameId(item.owner, s.id))
  const actors: BoardActor[] = found.sessions
    .map(s => {
      const status = statusById.get(s.id) ?? 'done'
      const actor = actorById.get(s.id)
      const track = trackFor(s)
      const kept = hasReport(track) ? track : undefined
      const plan = track?.plan ?? []
      const left = openSteps(kept)
      const now_ = left.find(step => step.status === 'in_progress') ?? left[0]
      const caveat = status === 'running' || settledAt(s.id, project.ledger) !== undefined ? null : caveatOf(kept, push[s.id])

      return {
        id: s.id,
        tool: actor?.tool ?? 'claude-code',
        status,
        label: statusText(status, status === 'limit' ? limitOf(s, kept, words[s.id]) : null, 'label'),
        look: STATUS[status].color,
        hex: STATUS[status].hex,
        title: sessionName(s, track),
        said: track ? clip(withoutQuestion(track.report?.summary ?? '') || quoteOf(track, words[s.id]) || latestWords(track), 300) : clip(words[s.id]?.said ?? '', WORD_SHOWN),
        at: Math.max(actor ? activeAt(actor) : 0, Date.parse(s.lastActivityAt) || 0),
        plan: { done: plan.filter(p => p.status === 'completed').length, total: plan.length },
        steps: plan.map(p => p.status),
        stepsText: plan.length ? t('pane.steps', { done: plan.length - left.length, total: plan.length }) : '',
        current: now_ ? `▸ ${now_.content}${left.length > 1 ? t('pane.moreSteps', { n: left.length - 1 }) : ''}` : null,
        caveat: caveat ? clip(caveat, 160) : null,
        summary: clip(cardSummary(kept, words[s.id]), 160),
        isActive: isActive(status) || !!caveat || s.hasOpenPr || isOwner(s) || backgroundOf(track, now).length > 0,
        untracked: !kept,
        context: contextLine(s, track, undefined, now),
        compacted: s.id === project.pmId ? compactedLine(track) : null,
        background: backgroundText(track, now) || null,
      }
    })
    .sort((a, b) => STATUS[a.status].rank - STATUS[b.status].rank || b.at - a.at)
  const liveCount = actors.filter(a => a.isActive).length
  const kpi = kpiOf(actors.map(a => a.status), agents)
  // What the PM itself asks (T-308): the app lists every chat but the PM's, so it is counted here, unless it stands above.
  const asks = project.pmId ? pmAsks(found.tracks[project.pmId]) : null
  if (asks && !actors.some(a => a.id === project.pmId && a.status === 'asking')) {
    kpi.asking += 1
    const name = t('board.namePeople', { title: sessionName(pmSession ?? { id: project.pmId!, title: pmTrack?.title }, pmTrack) })
    // For people only: the PM knows what it asked.
    forPeople = withAttention(forPeople, t('board.attention.asking', { name, said: clip(asks.replace(/\s+/g, ' '), QUOTE) }), t('board.section.attention'), t('board.none'))
  }
  const items = project.ledger.filter(i => i.status !== 'dropped')
  const itemsDone = items.filter(i => i.status === 'done').length
  const steps = actors.flatMap(a => a.steps)
  const stepsDone = steps.filter(s => s === 'completed').length
  const hasRatio = items.length > 0 || steps.length > 0
  const ratio = items.length ? itemsDone / items.length : steps.length ? stepsDone / steps.length : 0
  const listedAgents = shownAgents(agents, now, isIncludingDone)
  const agentCard = (one: AgentRecord): AgentCard => ({
    id: one.id,
    name: agentName(one),
    state: one.state,
    status: agentStatus(one),
    label: agentStateText(one),
    look: STATUS[agentStatus(one)].color,
    hex: STATUS[agentStatus(one)].hex,
    time: agentTime(one, now),
    meta: [one.type, ...(one.model ? [one.model] : []), one.isolated ? t('pane.agentWorktree') : t('pane.agentReadOnly')],
    line: clip(agentLine(one), 160) || t('pane.agentWorking'),
    usage: one.tokens !== undefined ? t('pane.agentUsage', { tokens: Math.round(one.tokens / 1000), tools: one.tools ?? 0 }) : null,
    isRunning: one.state === 'running',
  })
  /**
   * A work item's owner as the pane's row says it, with the color it marks it in; `ownerStatus`, the status whose rune
   * the web board draws beside it (T-63): its session's, or its agent's as agentStatus reads it.
   */
  const paneOwner = (owner: string | null): { ownerLine: string; ownerLook: string | null; ownerAgentHex: string | null; ownerAgentRunning: boolean; ownerStatus: Status | null } => {
    const plain = { ownerAgentHex: null, ownerAgentRunning: false, ownerStatus: null }
    if (!owner) return { ownerLine: t('pane.ownerNone'), ownerLook: 'warning', ...plain }
    if (isAgentId(owner)) {
      const agent = agents.find(a => isSameId(`agent:${a.id}`, owner))
      if (agent) {
        const name = agentName(agent).replace(/^\s*T-\d+\s*/i, '')

        return { ownerLine: t('pane.ownerAgent', { name, status: agentStateText(agent) }), ownerLook: null, ownerAgentHex: STATUS[agentStatus(agent)].hex, ownerAgentRunning: agent.state === 'running', ownerStatus: agentStatus(agent) }
      }

      return { ownerLine: t('pane.ownerGone'), ownerLook: 'warning', ...plain }
    }
    const one = found.everyone.find(s => isSameId(s.id, owner))
    const lost = one ? undefined : goneOf(gone, owner)
    if (isGoneOpen(lost)) return { ownerLine: t('pane.ownerGoneOpen', { title: sessionName(lost.session, lost.track), status: goneStatusText(lost, 'label') }), ownerLook: 'warning', ...plain }
    if (!one) return { ownerLine: t('pane.ownerGone'), ownerLook: 'warning', ...plain }
    const status = statusById.get(one.id) ?? 'done'
    const elsewhere = found.sessions.some(s => s.id === one.id) ? '' : t('pane.elsewhere')

    return { ownerLine: t('pane.owner', { title: sessionName(one, found.tracks[one.id]), status: statusText(status, status === 'limit' ? limitOf(one, found.tracks[one.id], words[one.id]) : null, 'label'), elsewhere }), ownerLook: null, ...plain, ownerStatus: status }
  }
  // ── The galaxy (T-73), as the pane draws it (hooks/view.tsx), from the same sessions, agents and items ──
  const handoffAt = (input.thresholds ?? DEFAULT_THRESHOLDS).handoff
  const galaxyOwner = (id: string | null) => {
    if (!id?.trim()) return t('galaxy.ownerNone')
    if (isAgentId(id)) {
      const agent = agents.find(a => isSameId(`agent:${a.id}`, id))

      return agent ? agentName(agent) : t('pane.ownerGone')
    }
    const one = found.everyone.find(s => isSameId(s.id, id))

    return one ? sessionName(one, found.tracks[one.id]) : t('pane.ownerGone')
  }
  const cosmosInput: CosmosInput = {
    sessions: actors
      .filter(a => a.isActive)
      .map(a => {
        const track = trackFor(found.sessions.find(s => s.id === a.id)!)
        const left = openSteps(hasReport(track) ? track : undefined)
        const current = left.find(step => step.status === 'in_progress') ?? left[0]

        return {
          ref: a.id,
          name: a.title,
          status: a.status,
          isHandoff: needsHandoff(contextOf(track, undefined), track, handoffAt, hasWorkLeft(a.id, track, project.ledger)),
          background: backgroundOf(track, now).length,
          said: a.caveat ?? a.summary,
          next: track?.report?.next || current?.content || '',
          time: ago(a.at, now),
          codes: openItems.filter(item => isSameId(item.owner, a.id)).map(item => itemCode(item.id)),
        }
      }),
    agents: listedAgents.map(one => ({ ref: one.id, name: agentName(one), state: isPmsToHandle(one) ? 'pm' : one.state, said: clip(agentLine(one), 160), time: agentTime(one, now) })),
    items: openItems.map(item => {
      const shown = qaShown(item, isDelivered(item.owner))
      // How far along its steps it is, from the same facts as the PM's band (hooks/view.tsx, T-116).
      const one = found.everyone.find(s => isSameId(s.id, item.owner))
      const track = one && trackFor(one)
      // An owner no longer listed: at the step it stopped at (T-114).
      const lost = one ? undefined : goneOf(gone, item.owner)
      const session = one ? { ...one, ...track, status: statusById.get(one.id) ?? 'done', words: ciWords(track, words[one.id]) } : lost && goneFacts(lost)
      const progress = progressOf(item, { qa: shown, agent: agents.find(a => isSameId(`agent:${a.id}`, item.owner)), session, ci: one ? ci[one.id] : lost?.ci }) ?? undefined

      return { uid: String(item.id), code: itemCode(item.id), title: item.text, kind: openKindOf(item, shown), owner: item.owner, ownerName: galaxyOwner(item.owner), said: shown ? qaText(item, shown, false, who) : item.note, progress }
    }),
    done: itemsDone,
    ratio: hasRatio ? ratio : null,
  }
  const chats = found.sessions.map(s => ({ id: s.id, name: '', isRunning: s.isRunning, since: null, endedAt: 0 }))
  cosmosInput.items = withPmAsks(cosmosInput.items, asks, project.pmId, worksOf({ items: cosmosInput.items, agents, scope: '', isAgentsUnsure: false, chats }, now))
  const scene = cosmosScene(cosmosInput)
  const kept: Cosmos = project.cosmos ?? { phase: phaseOf(project.ledger), since: 0, lastOpen: openItems.length }
  const bodyJson = (list: ReturnType<typeof galaxySvg>['bodies']): CosmosBodyJson[] =>
    list.map(b => ({ key: b.key, ref: b.ref, isSession: !!b.ref && !b.isAgent, type: b.type, typeName: bodyName(b.type), cls: BODY_CLASS[b.type], clsWord: classWord(BODY_CLASS[b.type]), word: b.word, name: b.name, card: b.card }))
  // The project's history (T-80): its ledger and the releases git holds (kept in the project file, which the pane reads).
  const history = cosmicOf(project.ledger, await releases, now)
  // Its layers are a picture of their own under the galaxy's (history.backWide, backNarrow): the galaxy's frame unfilled.
  const wide = galaxySvg(scene, 'web', { id: 'gw', isInteractive: true, lastOpen: kept.lastOpen, isUnder: true })
  const narrow = galaxySvg(scene, 'narrow', { id: 'gn', isInteractive: true, lastOpen: kept.lastOpen, isUnder: true })
  const cosmos: CosmosJson = {
    history: cosmicJson(history),
    phase: kept.phase,
    since: kept.since,
    lastOpen: kept.lastOpen,
    isSingular: wide.isSingular,
    alt: galaxyAlt(wide),
    wide: { svg: wide.svg, bodies: bodyJson(wide.bodies) },
    narrow: { svg: narrow.svg, bodies: bodyJson(narrow.bodies) },
    words: {
      label: t('galaxy.label'),
      hint: t('galaxy.hint'),
      legend: t('galaxy.legend'),
      code: t('galaxy.card.code'),
      owner: t('galaxy.card.owner'),
      said: t('galaxy.card.said'),
      next: t('galaxy.card.next'),
      time: t('galaxy.card.time'),
      close: t('galaxy.card.close'),
      open: ctx.app ? ct('antigravity.cardOpen') : t('galaxy.card.webOpen'),
    },
  }
  const json: BoardJson = {
    project: { name: ref.name, path: ref.path, key: ref.key, pmId: project.pmId, pmName: project.pmId ? pmNamed(project.pmId, sessionName(pmSession ?? { id: project.pmId, title: pmTrack?.title }, pmTrack)) : null },
    attention: attentionOf(forPeople).map(line => {
      const code = /\bT-(\d+)\b/.exec(line)

      return code ? { text: line, item: Number(code[1]) } : { text: line }
    }),
    items: (isIncludingDone ? project.ledger : project.ledger.filter(i => i.status === 'open')).map(item => {
      const shown = qaShown(item, isDelivered(item.owner))

      return { ...itemJson(item), qaShown: shown, ownerName: ownerName(item.owner), ...paneOwner(item.owner), qaText: shown ? qaText(item, shown, false, who) : null, qaLook: shown ? QA_LOOK[shown] : null }
    }),
    actors,
    agents,
    agentCards: listedAgents.map(agentCard),
    agentsHidden: agents.length - listedAgents.length,
    pane: {
      kpi,
      percent: hasRatio ? Math.round(ratio * 100) : null,
      words: {
        project: t('pane.project'),
        ratioCaption: items.length ? t('pane.itemsDone', { done: itemsDone, total: items.length }) : steps.length ? t('pane.stepsDone', { done: stepsDone, total: steps.length }) : t('pane.noItems'),
        kpiRunning: t('pane.kpiRunning'),
        kpiAsking: t('pane.kpiAsking'),
        kpiOpen: t('pane.kpiOpen'),
        kpiAgents: kpi.runningAgents ? t('pane.kpiAgents', { n: kpi.runningAgents }) : '',
        items: t('pane.items'),
        itemsMeta: t('pane.itemsOpen', { n: openItems.length }),
        agents: t('pane.agents'),
        agentsMeta: t('pane.agentsMeta', { running: kpi.runningAgents, ended: agents.length - kpi.runningAgents }),
        sessions: t('pane.sessions'),
        sessionsMeta: t('pane.sessionsMeta', { live: liveCount, ended: actors.length - liveCount }),
        showEnded: t('pane.showEnded', { n: actors.length - liveCount }),
        hideEnded: t('pane.hideEnded'),
        noLive: actors.length ? t('pane.noLive') : t('pane.noSessions'),
        noSessions: t('pane.noSessions'),
        caveat: t('pane.caveat'),
        agentsHidden: t('pane.agentsHidden', { n: agents.length - listedAgents.length }),
      },
    },
    progress: { done: counted.filter(i => i.status === 'done').length, total: counted.length },
    breakdown,
    cosmos,
    boardUrl: url,
    revision: project.revision ?? 0,
    sessionsError,
    isCheckingCi,
    noPush: pushed?.commits.length ? { branch: pushed.branch, commits: pushed.commits } : null,
    pushProblems: problems,
  }

  return { text, peopleText: forPeople, json, project }
}

/** A moment as the person's clock shows it, to the minute: 2026-11-19 20:05. */
export function localMinute(at: number): string {
  const d = new Date(at)
  const two = (n: number) => String(n).padStart(2, '0')

  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`
}

/** The lines of the board's attention section. */
function attentionOf(text: string): string[] {
  const lines = text.split('\n')
  const at = lines.indexOf(t('board.section.attention'))
  if (at < 0) return []
  const out: string[] = []
  for (const line of lines.slice(at + 1)) {
    if (!line.trim()) break
    out.push(line)
  }

  return out.length === 1 && out[0] === t('board.none') ? [] : out
}

