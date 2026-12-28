// The PM pane and the "no PM yet" band. Status reads by a colored mark and a
// short label; numbers are tabular; actions stay out of sight until hovered.

import { atom, read, update } from 'claude-code'
import type { ElementConstructor, EngineInterface, RenderInputOf, RenderSurface, SvgProps } from 'claude-code'

import type { AgentRecord, AgentState, AutoUpdate, CiCheck, HeldOwner, LastWord, LedgerItem, LostCheck, Me, Meter, NewVersion, Notice, ProjectFile, ProjectTrouble, PushCheck, Scope, Session, Sessions, Setup, Track, UpdateSteps } from '../types'
import { agentName, agentStateText, markedAgents } from './agents'
import { AGENT_STATUS, STATUS, agentTime, ago, backgroundOf, backgroundText, cardSummary, caveatOf, ciWords, clip, closedAt, goneFacts, goneOf, goneStatusText, kpiOf, groupProjects, hasDelivered, hasGoneDelivered, heldKey, heldStatusOf, isActive, isDeliveredStatus, isGoneOpen, isHandedOff, itemCode, keyFile, limitOf, liveTracks, openSteps, projectKey, sessionName, settledAt, shortId, shownAgents, statusOf, statusText } from './sessions'
import { isAgentId, isSameId, openBreakdown, openKindOf, qaShown, qaText } from './qa'
import type { OpenKind, QaShown } from './qa'
import { progressOf } from './progress'
import type { GoneOwner, Project, Status } from './sessions'
import { archive, claimOffered, dataDir, dismissBand, getMine, hideBand, readJson, refresh, startPmSession } from './actions'
import { t } from './messages'
import { blockedText, damagedText } from './projectfile'
import { lostCheckText } from './pushhook'
import { openWebBoard } from './webboard'
import { INSTALL_MS, NO_SETUP, REPO, applySetup, changeCard, checkSetup, notesOf, removeSetup, saidIn, withoutAsks } from './setup'
import { MAX_TRIES, isAutoUpdateOn, saveAutoUpdate } from './autoupdate'
import { UPDATE_COMMANDS, copySteps, hideNewVersion, releasePage, toggleUpdateSteps, updateAsk } from './newversion'
import { isAllPutBack } from './coreversion'
import { compactedLine, contextLine } from './context'
import { needsButton, setAutoCompact, undoAutoCompact } from './quota'
import { NO_METER, changePower, letOnePass } from './meter'
import { HOLD_BELOW, isBatteryLow } from './power'
import { clockTime, conditionOf, meterNow } from './condition'
import type { BodyCell, Condition } from './condition'
import { isMoving, markSvg, runeSvg, sweepSvg } from './scifi'
import { contextOf, getThresholds, hasWorkLeft, needsHandoff } from './context'
import type { CosmosInput } from './galaxy'
import { bandWidth } from './sky'
import { EVOLVE_S, PULSE_S, evolutionAfter, growthOf, organismBand, seenOf } from './organism'
import type { Growth, OrganismLeaf, Seen } from './organism'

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
const scope = atom({ plugin: 'project-pm', key: 'scope' } as const, 'project' as Scope)
const confirm = atom({ plugin: 'project-pm', key: 'confirm' } as const, null as string | null)
const busy = atom({ plugin: 'project-pm', key: 'busy' } as const, null as string | null)
const notice = atom({ plugin: 'project-pm', key: 'notice' } as const, null as Notice | null)
const isBandHidden = atom({ plugin: 'project-pm', key: 'isBandHidden' } as const, false)
const isEndedShown = atom({ plugin: 'project-pm', key: 'isEndedShown' } as const, false)
const detailShown = atom({ plugin: 'project-pm', key: 'detailShown' } as const, null as { id: string; text: string } | null)
const agents = atom({ plugin: 'project-pm', key: 'agents' } as const, [] as AgentRecord[])
const heldOwners = atom({ plugin: 'project-pm', key: 'heldOwners' } as const, {} as Record<string, HeldOwner>)
const webOpening = atom({ plugin: 'project-pm', key: 'webOpening' } as const, false)
const webHelp = atom({ plugin: 'project-pm', key: 'webHelp' } as const, false)
const liveContext = atom({ plugin: 'project-pm', key: 'liveContext' } as const, {} as Record<string, { tokens: number; at: number }>)
const goneOwners = atom({ plugin: 'project-pm', key: 'goneOwners' } as const, {} as Record<string, GoneOwner>)
const setup = atom({ plugin: 'project-pm', key: 'setup' } as const, NO_SETUP)
const autoUpdate = atom({ plugin: 'project-pm', key: 'autoUpdate' } as const, null as AutoUpdate | null)
const meter = atom({ plugin: 'project-pm', key: 'meter' } as const, NO_METER)
const newVersion = atom({ plugin: 'project-pm', key: 'newVersion' } as const, null as NewVersion | null)
const updateSteps = atom({ plugin: 'project-pm', key: 'updateSteps' } as const, null as UpdateSteps | null)

/** An agent state's look, in the hues of the session statuses that mean the same (hooks/sessions.ts AGENT_STATUS). */
const AGENT_LOOK = Object.fromEntries(
  (Object.keys(AGENT_STATUS) as AgentState[]).map(state => [state, { color: STATUS[AGENT_STATUS[state]].color, hex: STATUS[AGENT_STATUS[state]].hex }]),
) as Record<AgentState, { color: string; hex: string }>

/** How much of a report's detail file a card shows: the file itself has the rest. */
const DETAIL_SHOWN = 4000

/** Opens a report's detail file on its card, read from disk for the person: the PM never reads it. Pressed again, it closes. */
async function toggleDetail($: EngineInterface, id: string, path: string) {
  if ((await read($, detailShown))?.id === id) {
    await update($, detailShown, () => null)

    return
  }
  let text: string
  try {
    text = await $.fs.read(path)
  } catch {
    text = t('pane.detailMissing', { path })
  }
  await update($, detailShown, () => ({ id, text: text.length > DETAIL_SHOWN ? `${text.slice(0, DETAIL_SHOWN)}\n…` : text }))
}

/** A work item's QA by its theme color: passed green, failed red, awaiting amber; skipped dimmed (none). */
const QA_COLOR: Record<QaShown, string | undefined> = { pass: 'success', fail: 'error', awaiting: 'warning', skipped: undefined }

/** An open item's kind by its theme color (T-42): the QA colors, unassigned amber, on track dimmed (none). */
const OPEN_COLOR: Record<OpenKind, string | undefined> = { qaFailed: 'error', qaAwaiting: 'warning', unassigned: 'warning', normal: undefined }

// ── The creature in the band (T-92, hooks/organism.ts) ──

/** What the band last showed of each project (its file under organisms/), as read or written this run. */
const seenNow = new Map<string, Seen>()
/** The evolution moment and the pulse being played, per project, and since when. */
const playing = new Map<string, { evolve?: { from: number; at: number }; pulse?: { codes: string[]; at: number } }>()
/** The band's picture as drawn last: drawn again only when what it shows changes. */
let bandDrawn: { mark: string; leaf: OrganismLeaf } | null = null

/**
 * What the band plays now for project `key`: the evolution moment once when its stage rose, a finished item's pulse once
 * when one closed since. What the band showed is kept on disk, so a reload plays neither again.
 */
async function onceOf($: EngineInterface, key: string, growth: Growth, now: number, done: { code: string; at: number }[]) {
  const file = `${await dataDir($)}/organisms/${keyFile(key)}.json`
  const seen = seenNow.has(key) ? seenNow.get(key)! : seenOf(await readJson($, file))
  const step = evolutionAfter(seen, growth.stage, growth.lastDone?.at ?? 0)
  if (!seen || step.seen.stage !== seen.stage || step.seen.pulsed !== seen.pulsed) {
    seenNow.set(key, step.seen)
    await $.fs.write(file, JSON.stringify(step.seen)).catch(() => undefined)
  }
  const play = playing.get(key) ?? {}
  if (step.evolve) play.evolve = { from: step.evolve.from, at: now }
  if (step.pulse) play.pulse = { codes: done.filter(d => d.at > (seen?.pulsed ?? Infinity)).map(d => d.code).slice(-3), at: now }
  playing.set(key, play)
  const evolve = play.evolve && now - play.evolve.at < EVOLVE_S * 1000 ? play.evolve : undefined
  const pulse = play.pulse && now - play.pulse.at < PULSE_S * 1000 ? play.pulse : undefined

  return { evolve, pulse }
}

// ── The band ──

/**
 * The PM's band (T-88, T-92): its project as a creature above the prompt, as wide as the conversation, live; the person
 * collapses it with the band's own [-]. Only where the surface draws an Svg, and once the sessions were read; one that
 * draws none has its body in words alone (bodyWords, T-160), and nothing where nothing of it can be read.
 */
async function renderSkyBand<R>($: EngineInterface, e: RenderInputOf<'AbovePrompt', RenderSurface>, pass: () => Promise<R>) {
  const els = $.ui.resolve(e)
  // The terminal's table may name an Svg it does not draw.
  const Svg = e.surface !== 'terminal' && 'Svg' in els ? (els as unknown as { Svg: ElementConstructor<SvgProps> }).Svg : null
  const noted = await read($, meter)
  if (!Svg) {
    const condition = conditionOf(noted, await $.clock.now())

    return condition ? bodyWords($, e, condition) : pass()
  }
  const inputs = await readPaneInputs($)
  if (inputs.state.fetchedAt === 0 || !inputs.self) return pass()
  const { cosmosInput } = paneModel(inputs, 'project')
  const key = inputs.self.projectKey
  const file = inputs.files[key]
  if (!file) return pass()
  const now = inputs.now
  const growth = growthOf(file.ledger, file.releases, inputs.myAgents.map(a => a.id), file.agentMarks ?? [], now)
  const done = file.ledger.filter(i => i.status === 'done').map(i => ({ code: itemCode(i.id), at: i.closedAt ?? i.updatedAt })).sort((a, b) => a.at - b.at)
  const { evolve, pulse } = await onceOf($, key, growth, now, done)
  const width = bandWidth(e.props.bodyColumns)
  const condition = conditionOf(noted, now)
  const draw = (age: (at: number) => number) =>
    organismBand(cosmosInput, growth, key, file.name || inputs.self!.projectName, width, {
      evolve: evolve && { from: evolve.from, age: age(evolve.at) },
      pulse: pulse && { codes: pulse.codes, age: age(pulse.at) },
      condition,
    }).leaf
  // Drawn again only when what it shows changes: the same picture carries on its motions (and a moment playing).
  const plain = draw(() => 0)
  const mark = `${evolve?.at ?? ''}|${pulse?.at ?? ''}|${plain.source}`
  if (bandDrawn?.mark !== mark) bandDrawn = { mark, leaf: draw(at => (now - at) / 1000) }
  const leaf = bandDrawn.leaf
  const { Box } = els

  return (
    <Box key="pm:sky" flexDirection="row" justifyContent="center">
      <Svg key={leaf.key} source={leaf.source} alt={leaf.alt} width={leaf.width} height={leaf.height} isInteractive />
    </Box>
  )
}

/** Each figure's theme color while all is well; one that is low, or hot, is amber. */
const BODY_COLOR: Record<BodyCell['key'], string> = { energy: 'success', food: 'suggestion', heat: 'success' }

/** The creature's body where no picture is drawn (the terminal): its figures in words, one after another, and why it sleeps. */
function bodyWords($: EngineInterface, e: RenderInputOf<'AbovePrompt', RenderSurface>, { cells, sleep }: Condition) {
  const { Box, Text } = $.ui.resolve(e)

  return (
    <Box key="pm:body" flexDirection="column">
      {cells.length > 0 && (
        <Box key="body:cells" flexDirection="row" flexWrap="wrap" columnGap="md">
          {cells.map(one => (
            <Text key={`body:${one.key}`} wrap="wrap">
              {`${one.name} `}
              <Text color={one.isLow ? 'warning' : BODY_COLOR[one.key]} weight="semibold">
                {one.value}
              </Text>
              <Text dimColor>{` ${one.details[0]}`}</Text>
            </Text>
          ))}
        </Box>
      )}
      {sleep && (
        <Text key="body:sleep" color="warning" wrap="wrap">
          {`zzZ ${sleep.text}`}
        </Text>
      )}
    </Box>
  )
}

export async function renderBand<R>($: EngineInterface, e: RenderInputOf<'AbovePrompt', RenderSurface>, pass: () => Promise<R>) {
  const self = await read($, me)
  // A project that cannot be read (T-113): said, to the PM too, never drawn as one without a PM or without work.
  const blocked = self && !self.isScratch ? (await read($, troubles))[self.projectKey]?.blocked : null
  if (self && blocked) {
    if (e.props.hasSurvey || (await read($, isBandHidden))) return pass()
    const { Box, Text, Button } = $.ui.resolve(e)

    return (
      <Box flexDirection="row" flexWrap="wrap" columnGap="sm" rowGap="xs" alignItems="center">
        <Text size="footnote" wrap="wrap">
          <Text color="error" weight="semibold">
            {t('band.title')}
          </Text>
          <Text>{`　${blockedText(self.projectName, blocked)}`}</Text>
        </Text>
        <Button key="pm:hide" plain dimColor label={t('band.hide')} onPress={() => hideBand($)} />
      </Box>
    )
  }
  if (!e.props.hasSurvey && self?.isPm && !self.isScratch) return renderSkyBand($, e, pass)
  if (e.props.hasSurvey || !self || self.isPm || self.isScratch || !self.id || (await read($, isBandHidden))) return pass()
  const project = (await read($, projects))[self.projectKey]
  if (!project || project.pmId || project.isDismissed) return pass()
  const { Box, Text, Button } = $.ui.resolve(e)
  const isStarting = (await read($, busy)) === 'start-pm'

  return (
    <Box flexDirection="row" flexWrap="wrap" columnGap="sm" rowGap="xs" alignItems="center">
      <Text size="footnote">
        <Text color="claude" weight="semibold">
          {t('band.title')}
        </Text>
        <Text dimColor>{t('band.noPm', { project: self.projectName })}</Text>
      </Text>
      <Button key="pm:start" variant="primary" label={isStarting ? t('band.starting') : t('band.start')} onPress={() => (isStarting ? undefined : startPmSession($))} />
      <Button key="pm:here" variant="secondary" label={t('band.claim')} onPress={() => claimOffered($)} />
      <Button key="pm:no" plain dimColor label={t('band.skip')} onPress={() => dismissBand($)} />
    </Box>
  )
}

// ── The pane ──

/** The last-resort button (T-48) and its undo: what happened, said in the pane's notice. */
async function pressAutoCompact($: EngineInterface, isUndo: boolean) {
  const text = isUndo ? await undoAutoCompact($) : await setAutoCompact($)
  const isBad = text.startsWith(t(isUndo ? 'context.buttonNotUndone' : 'context.buttonFailed', { reason: '' }).trim())
  await update($, notice, () => ({ tone: isBad ? 'bad' : 'good', text }))
}

// ── Usage and power (T-159): what it says is read by meter.ts; here it is only drawn ──

/** A bar's fill, by its theme color and as the marks' hex (STATUS): quota blue, a work item violet, the PM and the rest gray. */
const FILL = {
  quota: { color: 'suggestion', hex: STATUS.waiting.hex },
  item: { color: 'permission', hex: STATUS.ci.hex },
  rest: { color: 'inactive', hex: STATUS.done.hex },
  good: { color: 'success', hex: STATUS.running.hex },
  low: { color: 'warning', hex: STATUS.asking.hex },
} as const
type Fill = (typeof FILL)[keyof typeof FILL]

/** A level bar as a picture `width` px wide: its track reads on a light pane and on a dark one. */
function barSvg(percent: number, hex: string, width: number): string {
  const filled = percent > 0 ? Math.max(7, Math.round((Math.min(100, percent) / 100) * width)) : 0

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="7" viewBox="0 0 ${width} 7"><rect width="${width}" height="7" rx="3.5" fill="#808080" fill-opacity=".22"/><rect width="${filled}" height="7" rx="3.5" fill="${hex}"/></svg>`
}

/** When a quota window resets: the time within a day, else the day of the week; both by this computer's clock. */
export function resetWords(at: number, now: number): string {
  if (at - now >= 24 * 3_600_000) return t('usage.resetsOn', { day: t('usage.days').split(' ')[new Date(at).getDay()]! })

  return t('usage.resetsAt', { time: clockTime(at) })
}

/** Why the largest is the largest, in words: only what the records prove (usage.ts whyLargest). */
function whyWords(why: NonNullable<Meter['why']>): string {
  const params = { n: why.fails, percent: why.reread }

  return t(why.fails && why.reread ? 'usage.whyBoth' : why.fails ? 'usage.whyFails' : 'usage.whyReread', params)
}

/** Power-saving mode turned on or off from the board: what it does now, or why it was not saved, in the pane's notice. */
async function pressPower($: EngineInterface, isOn: boolean) {
  const text = await changePower($, isOn ? 'on' : 'off')
  await update($, notice, () => ({ tone: text === t(isOn ? 'power.turnedOn' : 'power.turnedOff') ? ('good' as const) : ('bad' as const), text }))
}

/** What the pane and the band read to draw the board and its galaxy. */
async function readPaneInputs($: EngineInterface) {
  const self = await read($, me)
  const state = await read($, sessions)
  const words = await read($, lastWords)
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

  return { self, state, words, all, ci, push, files, wrong, lost, myAgents, liveFigures, gone, held, now }
}
type PaneInputs = Awaited<ReturnType<typeof readPaneInputs>>

/**
 * What the pane and the band (T-88) draw from: the sessions in sight, the ledgers, the figures, the galaxy's scene and
 * the project's history, for the view asked (`view`: one project, or all of them).
 */
function paneModel(d: PaneInputs, view: Scope) {
  const { self, state, words, all, ci, push, files, wrong, myAgents, liveFigures, gone, held, now } = d
  // Every project's ledger: an owner may work from another project's folder.
  const allItems = Object.values(files).flatMap(file => file.ledger)
  const settled = (id: string) => settledAt(id, allItems)
  // As the boards read it (boardStatusOf): its report's codes are its own project's items (T-59).
  const statusOfOne = (one: Session) =>
    statusOf(one, all[one.id], words[one.id], now, ci[one.id], push[one.id], settled(one.id), isHandedOff(one.id, allItems), closedAt(one.id, all[one.id], allItems, files[projectKey(one.cwd)]?.ledger ?? []))
  /** A status as the pane reads it: a usage limit with when it resets. */
  const labelOf = (one: Session, status: Status) => statusText(status, status === 'limit' ? limitOf(one, all[one.id], words[one.id]) : null, 'label')
  const caveatOfOne = (one: Session) => (settled(one.id) === undefined ? caveatOf(all[one.id], push[one.id]) : null)
  const groups = groupProjects(state.list)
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

  // ── Header and KPIs ──

  // Progress is the work the person asked for (the ledger), not the sessions' own
  // checklists: a session ticks its list off when its turn ends, done or not.
  const items = shown.flatMap(project => (files[project.key]?.ledger ?? []).filter(i => i.status !== 'dropped'))
  const itemsDone = items.filter(i => i.status === 'done').length
  // An owner is found however its id was spaced or cased (items written before ids were trimmed).
  const agentOwner = (id: string | null) => (isAgentId(id) ? myAgents.find(a => isSameId(`agent:${a.id}`, id)) : undefined)
  const sessionOwner = (id: string | null) => (id && !isAgentId(id) ? state.list.find(s => isSameId(s.id, id)) : undefined)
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
    agents: shownAgents(myAgents, now, false).map(one => ({ ref: one.id, name: agentName(one), state: one.state, said: one.result ? clip(one.result, 160) : '', time: agentTime(one, now) })),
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

  return { allItems, settled, statusOfOne, labelOf, caveatOfOne, groups, isAll, shown, everyone, ledgers, byRank, isOwner, active, items, itemsDone, agentOwner, sessionOwner, qaOfItem, whoIs, breakdown, steps, stepsDone, isByItems, ratio, hasRatio, kpi, runningAgents, pmFile, role, handoffAt, ownerNameOf, cosmosInput }
}

export async function renderPane($: EngineInterface, e: RenderInputOf<'Pane', RenderSurface>) {
  const els = $.ui.resolve(e)
  const { Box, Text, Button, Link } = els
  const Svg = 'Svg' in els ? (els as unknown as { Svg: ElementConstructor<SvgProps> }).Svg : null
  const inputs = await readPaneInputs($)
  const { self, state, words, all, files, wrong, lost, myAgents, liveFigures, gone, now } = inputs
  const view = await read($, scope)
  const asking = await read($, confirm)
  const working = await read($, busy)
  const note = await read($, notice)
  const isEndedOpen = await read($, isEndedShown)
  const detail = await read($, detailShown)
  const isWebOpening = await read($, webOpening)
  const isWebHelp = await read($, webHelp)
  const setupNow = await read($, setup)
  const autoNow = await read($, autoUpdate)
  const noted = await read($, meter)
  const news = await read($, newVersion)
  const stepsNow = await read($, updateSteps)
  const usage = meterNow(noted, now)

  if (state.fetchedAt === 0 && !state.error) {
    return (
      <Text size="footnote" dimColor>
        {t('pane.syncing')}
      </Text>
    )
  }
  if (state.error && state.list.length === 0) {
    return (
      <Text size="footnote" color="error" wrap="wrap">
        {t('pane.cannotRead', { error: state.error })}
      </Text>
    )
  }

  const svg = (key: string, source: string, alt: string, size?: { width?: number; height?: number }, isInteractive = false) =>
    Svg ? <Svg key={key} source={source} alt={alt} width={size?.width} height={size?.height} isInteractive={isInteractive || undefined} /> : null

  const { statusOfOne, labelOf, caveatOfOne, isAll, shown, everyone, ledgers, active, items, itemsDone, agentOwner, sessionOwner, qaOfItem, whoIs, breakdown, steps, stepsDone, isByItems, ratio, hasRatio, kpi, runningAgents, pmFile, role } = paneModel(inputs, view)
  // Each figure in its color (T-58); a zero one stays dim. Below the galaxy (T-73), each is a line: figure and word.
  const metric = (key: string, value: number, label: string, color: string, sub?: string) => (
    <Box key={key} flexDirection="row" alignItems="center" columnGap="sm">
      <Text size="heading" weight="semibold" tabular color={value ? color : undefined} dimColor={!value}>
        {String(value)}
      </Text>
      <Text size="caption" wrap="truncate-end">
        <Text dimColor={!value}>{label}</Text>
        {sub ? <Text color={color}>{`　${sub}`}</Text> : null}
      </Text>
    </Box>
  )
  const progress = (
    <Box key="kpi" flexDirection="column" rowGap="sm" borderStyle="round" borderColor="suggestion" borderDimColor paddingX="md" paddingY="sm">
      <Box flexDirection="row" alignItems="center" columnGap="md">
        <Box flexDirection="column" flexGrow={1} flexShrink={1}>
          <Text size="title" weight="semibold" tabular>
            {hasRatio ? `${Math.round(ratio * 100)}%` : '—'}
          </Text>
          <Text size="caption" dimColor wrap="truncate-end">
            {isByItems
              ? t('pane.itemsDone', { done: itemsDone, total: items.length })
              : steps.length
                ? t('pane.stepsDone', { done: stepsDone, total: steps.length })
                : t('pane.noItems')}
          </Text>
          {isByItems && breakdown.total > 0 && (
            <Text key="kpi:open" size="caption" wrap="wrap">
              <Text dimColor>{breakdown.prefix}</Text>
              {breakdown.parts.map((part, i) => [
                i > 0 ? <Text key={`kpi:sep:${part.kind}`} dimColor>{t('items.joiner')}</Text> : null,
                <Text key={`kpi:${part.kind}`} color={OPEN_COLOR[part.kind]} dimColor={!OPEN_COLOR[part.kind]}>
                  {part.text}
                </Text>,
              ])}
            </Text>
          )}
        </Box>
      </Box>
      <Box flexDirection="row" flexWrap="wrap" alignItems="center" columnGap="lg" rowGap="xs">
        {metric('kpi:running', kpi.running, t('pane.kpiRunning'), 'success', runningAgents ? t('pane.kpiAgents', { n: runningAgents }) : undefined)}
        {metric('kpi:asking', kpi.asking, t('pane.kpiAsking'), 'warning')}
        {metric('kpi:open', kpi.open, t('pane.kpiOpen'), 'claude')}
      </Box>
    </Box>
  )

  const header = (
    <Box key="header" flexDirection="column" rowGap="sm">
      <Box flexDirection="row" justifyContent="space-between" alignItems="flex-start" columnGap="sm">
        <Box flexDirection="column" flexShrink={1}>
          <Text size="caption" weight="semibold" color="suggestion">
            {`◇ ${isAll ? t('pane.portfolio') : t('pane.project')}`}
          </Text>
          <Text size="heading" weight="semibold" wrap="truncate-end">
            {isAll ? t('pane.allProjects') : (shown[0]?.name ?? '')}
          </Text>
          <Text size="caption" dimColor tabular wrap="truncate-end">
            {t('pane.sessionsCount', { n: everyone.length, role })}
          </Text>
        </Box>
        <Box flexDirection="row" columnGap="xs" flexShrink={0}>
          <Button key="scope:project" label={t('pane.scopeProject')} variant={view === 'project' ? 'primary' : 'secondary'} onPress={() => update($, scope, () => 'project')} />
          <Button key="scope:all" label={t('pane.scopeAll')} variant={view === 'all' ? 'primary' : 'secondary'} onPress={() => update($, scope, () => 'all')} />
        </Box>
      </Box>
      {progress}
    </Box>
  )

  // ── Pieces ──

  const sectionTitle = (key: string, title: string, meta: string) => (
    <Box key={key} flexDirection="row" justifyContent="space-between" alignItems="center" marginTop="md">
      <Text size="caption" weight="semibold">
        <Text color="suggestion">{'⬡　'}</Text>
        <Text dimColor>{title}</Text>
      </Text>
      <Text size="caption" dimColor tabular>
        {meta}
      </Text>
    </Box>
  )

  // Each status's mark moves its own way (T-58); a still one is drawn as a picture, a moving one in a live frame.
  const mark = (key: string, status: Status) =>
    svg(key, markSvg(STATUS[status].hex, status), STATUS[status].label, { width: 16, height: 16 }, isMoving(status)) ?? (
      <Text key={key} color={STATUS[status].color}>
        ●
      </Text>
    )

  const archiveControls = (one: Session, status: Status, warn: string) =>
    asking === one.id ? (
      <Box key={`confirm:${one.id}`} flexDirection="row" flexWrap="wrap" columnGap="sm" rowGap="xs" alignItems="center">
        <Text size="caption" color="warning">
          {warn ? t('pane.confirmArchiveWarn', { warn }) : t('pane.confirmArchive')}
        </Text>
        <Button key={`yes:${one.id}`} variant="primary" label={t('pane.archive')} onPress={() => archive($, one)} />
        <Button key={`no:${one.id}`} variant="secondary" label={t('pane.cancel')} onPress={() => update($, confirm, () => null)} />
      </Box>
    ) : status === 'running' ? null : (
      <Box key={`actions:${one.id}`} flexDirection="row" display="none" hover={{ scope: `card:${one.id}`, display: 'flex' }}>
        <Button
          key={`archive:${one.id}`}
          plain
          dimColor
          label={working === one.id ? t('pane.archiving') : t('pane.archive')}
          onPress={() => (working ? undefined : update($, confirm, () => one.id))}
        />
      </Box>
    )

  const summaryOf = (track: Track | undefined, one: Session) => cardSummary(track, words[one.id])

  // The last resort of the PM's context (T-48): its compaction and its own hand-over both failed. One plain sentence
  // and one button; what it changes is said under it, and once pressed it can be undone.
  const compactButton = (track: Track | undefined) => {
    if (track?.autoCompactSet) {
      return (
        <Box key="autocompact" flexDirection="row" flexWrap="wrap" columnGap="sm" rowGap="xs" alignItems="center">
          <Text size="caption" dimColor>
            {t('context.buttonDone')}
          </Text>
          <Button key="autocompact:undo" plain dimColor label={t('context.buttonUndo')} onPress={() => pressAutoCompact($, true)} />
        </Box>
      )
    }
    if (!needsButton(track)) return null

    return (
      <Box key="autocompact" flexDirection="column" rowGap="xs" marginTop="sm">
        <Box flexDirection="row">
          <Button key="autocompact:set" variant="primary" label={t('context.button')} onPress={() => pressAutoCompact($, false)} />
        </Box>
        <Text size="caption" dimColor wrap="wrap">
          {t('context.buttonScope', { project: self?.projectName ?? '' })}
        </Text>
      </Box>
    )
  }

  const card = (one: Session) => {
    const status = statusOfOne(one)
    const look = STATUS[status]
    const track = all[one.id]
    const plan = track?.plan ?? []
    const left = openSteps(track)
    const caveat = status === 'running' ? null : caveatOfOne(one)
    const summary = summaryOf(track, one)
    const isPm = files[projectKey(one.cwd)]?.pmId === one.id
    const meta = [
      plan.length ? t('pane.steps', { done: plan.length - left.length, total: plan.length }) : '',
      one.hasOpenPr ? t('pane.prOpen') : '',
      isPm ? 'PM' : '',
      track ? '' : t('pane.untracked'),
    ].filter(Boolean)
    const warn = [left.length ? t('pane.warnSteps', { n: left.length }) : '', one.hasOpenPr ? t('pane.warnPr') : '', one.isPinned ? t('pane.warnPinned') : '']
      .filter(Boolean)
      .join(t('list.joiner'))
    const current = left.find(s => s.status === 'in_progress') ?? left[0]
    // Its context, idle time and what waking it costs (T-48); the PM's, its last compaction too.
    const context = contextLine(one, track, liveFigures[one.id], now)
    const compacted = isPm ? compactedLine(track) : null
    // What it left running in the background, also once it reported done beside it (T-114).
    const background = backgroundText(track, now)
    // Its sweep ring (T-63): the steps round a dial with "3/7" in it; with no plan, the dial holds its rune. Where the
    // surface draws no Svg, the card is as before: its mark as a dot.
    const done = plan.length - left.length
    const ring = svg(
      `ring:${one.id}`,
      sweepSvg(plan.map(step => step.status), look.hex, plan.length ? { text: `${done}/${plan.length}` } : { rune: status }, status === 'running'),
      plan.length ? t('pane.steps', { done, total: plan.length }) : look.label,
      { width: 44, height: 44 },
      status === 'running',
    )
    const rune = svg(`rune:${one.id}`, markSvg(look.hex, status), look.label, { width: 14, height: 14 }, isMoving(status))

    return (
      <Box
        key={`card:${one.id}`}
        flexDirection="column"
        rowGap="xs"
        borderStyle="round"
        borderColor={look.color}
        borderDimColor
        paddingX="md"
        paddingY="sm"
        hover={{ scope: `card:${one.id}`, borderColor: look.color, borderDimColor: false }}
      >
        <Box flexDirection="row" alignItems="flex-start" columnGap="md">
          {ring}
          <Box flexDirection="column" rowGap="xs" flexGrow={1} flexShrink={1}>
            <Box flexDirection="row" alignItems="center" columnGap="sm">
              {!ring && mark(`dot:${one.id}`, status)}
              <Box flexGrow={1} flexShrink={1}>
                <Text weight="semibold" wrap="truncate-end">
                  {sessionName(one, track)}
                </Text>
              </Box>
              <Text size="caption" dimColor tabular>
                {ago(one.lastActivityAt, now)}
              </Text>
            </Box>
            <Box flexDirection="row" alignItems="center" columnGap="xs">
              {ring && rune}
              <Box flexShrink={1}>
                <Text size="caption" wrap="truncate-end">
                  <Text color={look.color} weight="medium">
                    {labelOf(one, status)}
                  </Text>
                  {meta.length > 0 && <Text dimColor>{`　·　${meta.join('　·　')}`}</Text>}
                </Text>
              </Box>
            </Box>
          </Box>
        </Box>
        {context && (
          <Text key={`context:${one.id}`} size="footnote" dimColor tabular wrap="truncate-end">
            {context}
          </Text>
        )}
        {compacted && (
          <Text key={`compacted:${one.id}`} size="footnote" dimColor tabular wrap="truncate-end">
            {compacted}
          </Text>
        )}
        {background && (
          <Text key={`background:${one.id}`} size="footnote" dimColor wrap="truncate-end">
            {background}
          </Text>
        )}
        {current && (
          <Text size="footnote" wrap="truncate-end" color={status === 'open' ? 'claude' : undefined}>
            {`▸ ${current.content}${left.length > 1 ? t('pane.moreSteps', { n: left.length - 1 }) : ''}`}
          </Text>
        )}
        {caveat ? (
          <Text size="footnote" wrap="truncate-end">
            <Text color="warning" weight="medium">
              {t('pane.caveat')}
            </Text>
            <Text dimColor>{`　${clip(caveat, 160)}`}</Text>
          </Text>
        ) : (
          <Text size="footnote" dimColor wrap="truncate-end">
            {clip(summary, 160)}
          </Text>
        )}
        {track?.report?.detail && (
          <Box flexDirection="row">
            <Button
              key={`detail:${one.id}`}
              plain
              dimColor={detail?.id !== one.id}
              label={detail?.id === one.id ? t('pane.detailHide') : t('pane.detailShow')}
              onPress={() => toggleDetail($, one.id, track.report!.detail!)}
            />
          </Box>
        )}
        {detail?.id === one.id && (
          <Text key={`detailText:${one.id}`} size="footnote" wrap="wrap">
            {detail.text}
          </Text>
        )}
        {archiveControls(one, status, warn)}
      </Box>
    )
  }

  const endedRow = (one: Session) => {
    const status = statusOfOne(one)

    return (
      <Box key={`ended:${one.id}`} flexDirection="column" rowGap="xs" paddingX="md" paddingY="xs" hover={{ scope: `card:${one.id}` }}>
        <Box flexDirection="row" alignItems="center" columnGap="sm">
          {mark(`dot:${one.id}`, status)}
          <Box flexGrow={1} flexShrink={1}>
            <Text size="footnote" wrap="truncate-end">
              {sessionName(one, all[one.id])}
            </Text>
          </Box>
          <Text size="caption" dimColor tabular>
            {ago(one.lastActivityAt, now)}
          </Text>
        </Box>
        {archiveControls(one, status, one.hasOpenPr ? t('pane.warnPr') : '')}
      </Box>
    )
  }

  const ledgerRow = ({ project, item }: { project: Project; item: LedgerItem }) => {
    // An owner working from another project's folder is still there: only one gone from the list is lost.
    const owner = sessionOwner(item.owner)
    // An agent owner: the PM's agent, by its record (its name without the item code the row already shows).
    const agent = agentOwner(item.owner)
    // Gone from the list, and last seen unfinished (T-114): by name, with where it stood.
    const lost = owner || agent ? undefined : goneOf(gone, item.owner)
    const elsewhere = owner && !project.sessions.includes(owner) ? t('pane.elsewhere') : ''
    const ownerText = !item.owner
      ? t('pane.ownerNone')
      : agent
        ? t('pane.ownerAgent', { name: agentName(agent).replace(/^\s*T-\d+\s*/i, ''), status: agentStateText(agent) })
        : owner
          ? t('pane.owner', { title: sessionName(owner, all[owner.id]), status: labelOf(owner, statusOfOne(owner)), elsewhere })
          : isGoneOpen(lost)
            ? t('pane.ownerGoneOpen', { title: sessionName(lost.session, lost.track), status: goneStatusText(lost, 'label') })
            : t('pane.ownerGone')
    const isKnown = !!owner || !!agent
    const qa = qaOfItem(item, project)

    return (
      <Box key={`ledger:${project.key}:${item.id}`} flexDirection="row" columnGap="sm" alignItems="flex-start" paddingY="xs">
        <Text size="caption" mono dimColor>
          {itemCode(item.id)}
        </Text>
        <Box flexDirection="column" flexGrow={1} flexShrink={1}>
          <Text size="footnote" wrap="wrap">
            {item.text}
          </Text>
          <Box flexDirection="row" columnGap="xs" alignItems="center">
            {agent && agentMark(`ownerMark:${item.id}`, agent.state)}
            <Text size="caption" color={isKnown ? undefined : 'warning'} dimColor={isKnown} wrap="truncate-end">
              {isAll ? `${project.name}　·　${ownerText}` : ownerText}
            </Text>
          </Box>
          {qa && (
            <Text key={`qa:${item.id}`} size="caption" color={QA_COLOR[qa]} dimColor={!QA_COLOR[qa]} wrap="truncate-end">
              {qaText(item, qa, false, whoIs)}
            </Text>
          )}
        </Box>
      </Box>
    )
  }

  // An agent's mark: the rune of the session status of the same meaning (T-63), moving while it runs.
  const agentMark = (key: string, state: AgentState) =>
    svg(key, runeSvg(AGENT_STATUS[state], AGENT_LOOK[state].hex, state === 'running', 14), t(`agent.state.${state}`), { width: 14, height: 14 }, state === 'running') ?? (
      <Text key={key} color={AGENT_LOOK[state].color}>
        ◆
      </Text>
    )

  /** An agent's card: its name and time, its state and kind, its first line, and its usage with its detail file. */
  const agentCard = (one: AgentRecord) => {
    const look = AGENT_LOOK[one.state]
    const meta = [one.type, one.isolated ? t('pane.agentWorktree') : t('pane.agentReadOnly')]
    // Its ring (T-63): one arc, sweeping while it runs; in it, the agent's diamond.
    const isRunning = one.state === 'running'
    const ring = svg(`agentRing:${one.id}`, sweepSvg([isRunning ? 'in_progress' : 'completed'], look.hex, 'agent', isRunning), t(`agent.state.${one.state}`), { width: 44, height: 44 }, isRunning)

    return (
      <Box key={`agent:${one.id}`} flexDirection="column" rowGap="xs" borderStyle="round" borderColor={look.color} borderDimColor paddingX="md" paddingY="sm" hover={{ scope: `agent:${one.id}`, borderColor: look.color, borderDimColor: false }}>
        <Box flexDirection="row" alignItems="flex-start" columnGap="md">
          {ring}
          <Box flexDirection="column" rowGap="xs" flexGrow={1} flexShrink={1}>
            <Box flexDirection="row" alignItems="center" columnGap="sm">
              {!ring && agentMark(`agentMark:${one.id}`, one.state)}
              <Box flexGrow={1} flexShrink={1}>
                <Text weight="semibold" wrap="truncate-end">
                  {agentName(one)}
                </Text>
              </Box>
              <Text size="caption" dimColor tabular>
                {agentTime(one, now)}
              </Text>
            </Box>
            <Box flexDirection="row" alignItems="center" columnGap="xs">
              {ring && agentMark(`agentMark:${one.id}`, one.state)}
              <Box flexShrink={1}>
                <Text size="caption" wrap="truncate-end">
                  <Text color={look.color} weight="medium">
                    {agentStateText(one)}
                  </Text>
                  <Text dimColor>{meta.map(m => `　·　${m}`).join('')}</Text>
                </Text>
              </Box>
            </Box>
          </Box>
        </Box>
        <Text size="footnote" dimColor={one.state === 'running'} wrap="truncate-end">
          {one.result ? clip(one.result, 160) : t('pane.agentWorking')}
        </Text>
        {(one.tokens !== undefined || one.detail) && (
          <Box flexDirection="row" justifyContent="space-between" alignItems="center" columnGap="sm">
            <Text size="caption" dimColor tabular wrap="truncate-end">
              {one.tokens !== undefined ? t('pane.agentUsage', { tokens: Math.round(one.tokens / 1000), tools: one.tools ?? 0 }) : ''}
            </Text>
            {one.detail && (
              <Button
                key={`agentDetail:${one.id}`}
                plain
                dimColor={detail?.id !== one.id}
                label={detail?.id === one.id ? t('pane.detailHide') : t('pane.detailShow')}
                onPress={() => toggleDetail($, one.id, one.detail!)}
              />
            )}
          </Box>
        )}
        {detail?.id === one.id && (
          <Text key={`agentDetailText:${one.id}`} size="footnote" wrap="wrap">
            {detail.text}
          </Text>
        )}
      </Box>
    )
  }

  const ended = (list: Session[]) => list.filter(one => !active(list).includes(one))

  const sessionsBlock = (project: Project) => {
    const live = active(project.sessions)
    const rest = ended(project.sessions)

    return (
      <Box key={`sessions:${project.key}`} flexDirection="column" rowGap="sm">
        {isAll && (
          <Box flexDirection="row" justifyContent="space-between" alignItems="center" marginTop="md">
            <Text weight="semibold" wrap="truncate-end">
              {project.name}
            </Text>
            <Text size="caption" dimColor tabular>
              {t('pane.projectCounts', { live: live.length, ended: rest.length, pm: files[project.key]?.pmId ? t('pane.projectPm') : '' })}
            </Text>
          </Box>
        )}
        {live.length === 0 && (
          <Text size="footnote" dimColor>
            {project.sessions.length ? t('pane.noLive') : t('pane.noSessions')}
          </Text>
        )}
        {live.map(card)}
        {rest.length > 0 && (isEndedOpen ? rest.map(endedRow) : null)}
      </Box>
    )
  }

  // ── One-click setup (T-51) ──
  /** A size in MB, as the card says it: about 100 when the release does not say. */
  const megabytes = (bytes: number | null) => (bytes ? Math.max(1, Math.round(bytes / (1024 * 1024))) : 100)

  /** One of init's changes, with what it says of it below (T-150): only the text it adds to a file (`+ …`) is left out. */
  const changeText = (change: string) => {
    const [first, ...below] = change.split('\n')

    return [first, ...below.flatMap(line => (/^ {4}(?!\+ )\S/.test(line) ? [line.trim()] : []))].join('\n')
  }

  /**
   * The card that sets this project up: one sentence, init's own list of changes, and 設定; a plain message and 再試一次
   * when it stopped; 移除設定 once it is set up (asked once more before anything is undone).
   */
  const setupCard = () => {
    if (!self || self.isScratch || isAll || setupNow.project !== self.projectKey) return null
    const path = self.projectPath
    const key = self.projectKey
    const phase: Setup['phase'] = setupNow.phase
    const isAskingRemove = asking === 'setup:remove'
    if (phase === 'unknown' || (setupNow.isHidden && (phase === 'ready' || phase === 'fetching' || phase === 'removed'))) return null
    // 移除設定, asked once more before anything is undone.
    const removeControls = () =>
      phase === 'removing' ? (
        <Text size="caption" dimColor>
          {t('setup.removing')}
        </Text>
      ) : isAskingRemove ? (
        <Box flexDirection="row" flexWrap="wrap" columnGap="sm" alignItems="center">
          <Button
            key="setup:remove-yes"
            variant="secondary"
            label={t('setup.removeYes')}
            onPress={async () => {
              await update($, confirm, () => null)
              await removeSetup($, path, key)
            }}
          />
          <Button key="setup:remove-no" plain label={t('setup.removeNo')} onPress={() => update($, confirm, () => null)} />
        </Box>
      ) : (
        <Button key="setup:remove" plain dimColor label={t('setup.remove')} onPress={() => update($, confirm, () => 'setup:remove')} />
      )
    // Automatic updates (T-125): turning them on is asked once more, with what it does; off again takes one press.
    const isAuto = isAutoUpdateOn()
    const isAskingAuto = asking === 'setup:auto'
    const turnAuto = async (value: boolean) => {
      const failure = await saveAutoUpdate($, value)
      if (failure !== null) await update($, notice, () => ({ tone: 'bad' as const, text: t('auto.notSaved', { reason: failure }) }))
      await update($, confirm, () => null)
    }
    const autoControls = () =>
      isAskingAuto ? (
        <Box key="setup-auto-ask" flexDirection="column" rowGap="xs">
          <Text size="caption" wrap="wrap">
            {t('auto.ask')}
          </Text>
          <Box flexDirection="row" flexWrap="wrap" columnGap="sm" alignItems="center">
            <Button key="setup:auto-yes" variant="secondary" label={t('auto.yes')} onPress={() => turnAuto(true)} />
            <Button key="setup:auto-no" plain label={t('setup.removeNo')} onPress={() => update($, confirm, () => null)} />
          </Box>
        </Box>
      ) : (
        <Button key="setup:auto" plain dimColor label={t(isAuto ? 'auto.off' : 'auto.on')} onPress={() => (isAuto ? turnAuto(false) : update($, confirm, () => 'setup:auto'))} />
      )
    if (phase === 'set' || phase === 'removing') {
      return (
        <Box key="setup" flexDirection="row" flexWrap="wrap" columnGap="sm" rowGap="xs" alignItems="center" marginTop="sm">
          <Text size="caption" dimColor wrap="wrap">
            {isAskingRemove ? t('setup.removeAsk') : isAuto && setupNow.version ? t('auto.set', { version: setupNow.version }) : t('setup.set')}
          </Text>
          {!isAskingAuto && removeControls()}
          {phase === 'set' && !isAskingRemove && autoControls()}
        </Box>
      )
    }
    const isFailed = phase === 'failed'
    const canRetry = isFailed && setupNow.error !== 'platform'
    // Set up by an older core (T-74): the card offers 更新 instead, and downloads only once it is pressed.
    const upgrade = setupNow.upgrade
    // What a press of 更新 found the person has to agree to first (T-137): the card is about that alone until it is answered.
    // Before a first setup, what of the person's own it writes over (T-141), above the rest of its list.
    const asks = phase === 'ready' ? setupNow.asks : undefined
    // Where its automatic update stands. One cut off while it was applied is said as such once it can no longer be at it.
    // Where a press did not work, what it said stays, and this is below it.
    const own = isAuto && autoNow?.project === key && (isFailed || (upgrade && autoNow.to === upgrade.to)) ? autoNow : null
    const isApplying = own?.state === 'applying' && now - own.at < INSTALL_MS
    const hasNews = isFailed && !!own && !isApplying && (own.state === 'ask' || own.state === 'failed' || own.state === 'applying')
    // Where something of the person's is kept, as the card said it before (T-137), but for what it says as a failure now:
    // written once (T-144), so where the automatic update's words are drawn, among those.
    const said = saidIn(setupNow.notes).filter(line => !isFailed || !setupNow.failed.includes(line))
    const before = said.length > 1 ? said : []
    const isBesideOwn = !!own && !asks && (isFailed || phase === 'ready')
    const autoLines = (): { text: string; isBad?: boolean }[] => {
      if (!isAuto || asks || (isFailed ? !own : !upgrade || phase !== 'ready')) return []
      if (!own) return [{ text: t('auto.soon') }]
      const more = (before.length ? notesOf(own.lines.filter(line => !isFailed || !setupNow.failed.includes(line)), before) : own.lines).map(text => ({ text }))
      if (own.state === 'downloading') return [{ text: t('setup.downloading', { version: own.to, mb: megabytes(own.bytes) }) }, ...more]
      if (own.state === 'waiting') return [{ text: t('auto.waiting') }, ...more]
      if (isApplying) return [{ text: t('setup.upgrading') }, ...more]
      if (own.state === 'ask') return [{ text: t('auto.askFirst'), isBad: true }, ...more]
      // It ran, and the project is older all the same (autoupdate.ts isStillOlder).
      if (own.state === 'failed' && own.error === null) return [{ text: t('auto.stillOlder', { from: own.from, version: own.to }), isBad: true }, ...more, { text: t('auto.stopped') }]
      const why = own.state === 'applying' ? t('auto.noAnswer') : own.error === 'init' ? null : t(`setup.error.${own.error ?? 'download'}`)
      const next = own.tries >= MAX_TRIES ? t('auto.stopped') : t('auto.again', { hours: Math.max(1, Math.ceil((own.nextAt - now) / 3_600_000)) })

      return [{ text: t('auto.failed', { version: own.to }), isBad: true }, ...(why ? [{ text: why }] : []), ...more, { text: next }]
    }
    const autoTexts = () =>
      autoLines().map((line, i) => (
        <Text key={`setup-auto:${i}`} size="caption" color={line.isBad ? 'error' : undefined} wrap="wrap">
          {line.text}
        </Text>
      ))
    /** What a press here agrees to: what this card, as it is drawn now, asks about (T-137). */
    const listed = asks ?? (own?.state === 'ask' ? own.lines : [])
    const notes = isBesideOwn ? setupNow.notes.slice(0, setupNow.notes.length - saidIn(setupNow.notes).length) : setupNow.notes
    const readyText = () => {
      if (phase === 'removed') return t('setup.again')
      if (!upgrade) return t(asks ? 'setup.introAsk' : 'setup.intro')
      if (asks) return t('setup.upgradeAsk', upgrade)
      if (phase === 'applying' && setupNow.download) return t('setup.downloading', { version: setupNow.download.version, mb: megabytes(setupNow.download.bytes) })

      return t('setup.upgradeIntro', upgrade)
    }

    return (
      <Box key="setup" flexDirection="column" rowGap="xs" borderStyle="round" borderColor={isFailed ? 'error' : phase === 'done' ? 'success' : undefined} borderDimColor={!isFailed && phase !== 'done'} paddingX="sm" paddingY="xs" marginTop="sm">
        <Text size="footnote" bold>
          {t('setup.title')}
        </Text>
        {phase === 'done' ? (
          <Text size="footnote" wrap="wrap">
            {isAskingRemove ? t('setup.removeAsk') : upgrade ? t(setupNow.isAuto ? 'auto.upgraded' : 'setup.upgraded', { version: upgrade.to }) : t('setup.done')}
          </Text>
        ) : isFailed ? (
          <Text size="footnote" color="error" wrap="wrap">
            {upgrade && setupNow.error === 'init' ? t(isAllPutBack(setupNow.failed) ? 'setup.error.upgradeInit' : 'setup.error.upgradeLeft') : t(`setup.error.${setupNow.error ?? 'download'}`)}
          </Text>
        ) : phase === 'fetching' ? (
          <Text size="footnote" dimColor wrap="wrap">
            {setupNow.download ? t('setup.downloading', { version: setupNow.download.version, mb: megabytes(setupNow.download.bytes) }) : t('setup.fetching')}
          </Text>
        ) : (
          <Text size="footnote" wrap="wrap">
            {readyText()}
          </Text>
        )}
        {asks?.map((line, i) => (
          <Text key={`setup-ask:${i}`} size="caption" wrap="wrap">
            {line}
          </Text>
        ))}
        {!isFailed && autoTexts()}
        {(phase === 'ready' || phase === 'applying') && setupNow.checked && (
          <Text key="setup-checked" size="caption" dimColor wrap="wrap">
            {t('setup.checked', { version: setupNow.checked.version, mb: megabytes(setupNow.checked.bytes) })}
          </Text>
        )}
        {(phase === 'ready' || phase === 'applying') &&
          setupNow.changes.map((line, i) => (
            <Text key={`setup-change:${i}`} size="caption" wrap="wrap">
              {changeText(line)}
            </Text>
          ))}
        {(phase === 'ready' || phase === 'applying' || phase === 'done' || phase === 'removed') && notes.length > 0 && (
          <Text key="setup-notes" size="caption" dimColor wrap="wrap">
            {[t('setup.notes'), ...notes].join('\n')}
          </Text>
        )}
        {isFailed && (setupNow.error === 'offline' || setupNow.error === 'blocked') && (
          <Text key="setup-manual" size="caption" dimColor wrap="wrap">
            {t('setup.manual', { url: `https://github.com/${REPO}/releases` })}
          </Text>
        )}
        {isFailed &&
          (setupNow.failed.length || !upgrade || setupNow.error !== 'init' ? setupNow.failed : [t('auto.noAnswer')]).map((line, i) => (
            <Text key={`setup-failed:${i}`} size="caption" wrap="wrap">
              {line}
            </Text>
          ))}
        {isFailed && !isBesideOwn && before.length > 0 && (
          <Text key="setup-before" size="caption" wrap="wrap">
            {before.join('\n')}
          </Text>
        )}
        {isFailed && autoTexts()}
        {(phase === 'ready' || phase === 'applying' || phase === 'removed' || canRetry || hasNews) && (
          <Box flexDirection="row" flexWrap="wrap" columnGap="sm" alignItems="center">
            {(phase === 'ready' || hasNews) && !isApplying && (
              <Button key="setup:apply" variant="primary" label={asks ? t(upgrade ? 'setup.upgradeAnyway' : 'setup.anyway') : upgrade || hasNews ? t('setup.upgradeButton') : t('setup.button')} onPress={() => applySetup($, path, key, hasNews ? { from: own!.from, to: own!.to } : undefined, listed)} />
            )}
            {phase === 'applying' && (
              <Text size="footnote" dimColor>
                {upgrade ? t('setup.upgrading') : t('setup.applying')}
              </Text>
            )}
            {phase === 'removed' && <Button key="setup:apply" variant="primary" label={t('setup.button')} onPress={() => checkSetup($, path, key, true)} />}
            {canRetry && !hasNews && <Button key="setup:retry" variant="primary" label={t('setup.retry')} onPress={() => checkSetup($, path, key, true)} />}
            {(phase === 'ready' || phase === 'removed' || hasNews) && <Button key="setup:hide" plain dimColor label={t('setup.hide')} onPress={() => changeCard($, v => (v.phase === 'failed' && own ? { ...NO_SETUP, phase: 'ready' as const, project: key, upgrade: { from: own.from, to: own.to }, isHidden: true } : { ...withoutAsks(v), isHidden: true }))} />}
          </Box>
        )}
        {phase === 'done' && !isAskingAuto && removeControls()}
        {(phase === 'done' || (phase === 'ready' && upgrade) || hasNews) && !isAskingRemove && autoControls()}
      </Box>
    )
  }

  // ── A newer version of the plugin itself (T-169, newversion.ts) ──

  const newVersionCard = () => {
    if (!news) return null
    const copyRow = (what: 'ask' | 'commands') => (
      <Box key={`version:row-${what}`} flexDirection="row" flexWrap="wrap" columnGap="sm" rowGap="xs" alignItems="center">
        <Button key={`version:copy-${what}`} variant={what === 'ask' ? 'primary' : 'secondary'} label={t(what === 'ask' ? 'version.askCopy' : 'version.commandsCopy')} onPress={press => copySteps($, what, press.surface)} />
        {stepsNow?.copied === what && (
          <Text size="caption" color={stepsNow.isCopied ? 'success' : 'warning'} wrap="wrap">
            {t(stepsNow.isCopied ? 'version.copied' : 'version.copyFailed')}
          </Text>
        )}
      </Box>
    )
    /** One of the steps: what it is, how, and the text to take along, which stays there to be selected. */
    const step = (key: string, title: string, how: string, what?: 'ask' | 'commands') => (
      <Box key={key} flexDirection="column" rowGap="xs">
        <Text size="footnote" weight="semibold" wrap="wrap">
          {title}
        </Text>
        <Text size="footnote" wrap="wrap">
          {how}
        </Text>
        {what && (
          <Box key={`version:text-${what}`} flexDirection="column" borderStyle="round" borderDimColor paddingX="sm" paddingY="xs">
            <Text size="caption" mono={what === 'commands'} wrap="wrap">
              {what === 'ask' ? updateAsk() : UPDATE_COMMANDS}
            </Text>
          </Box>
        )}
        {what && copyRow(what)}
      </Box>
    )

    return (
      <Box key="new-version" flexDirection="column" rowGap="sm" borderStyle="round" borderColor="suggestion" paddingX="md" paddingY="sm" marginBottom="sm">
        <Box flexDirection="column">
          <Text weight="semibold" color="suggestion" wrap="wrap">
            {t(stepsNow ? 'version.stepsTitle' : 'version.title', { latest: news.latest })}
          </Text>
          {!stepsNow && (
            <Text size="footnote" wrap="wrap">
              {t('version.text', { current: news.current })}
            </Text>
          )}
        </Box>
        {stepsNow && step('version:ask', t('version.askTitle'), t('version.askHow'), 'ask')}
        {stepsNow && step('version:commands', t('version.commandsTitle'), t('version.commandsHow'), 'commands')}
        {stepsNow && step('version:after', t('version.afterTitle'), t('version.after'))}
        <Box flexDirection="row" flexWrap="wrap" columnGap="md" rowGap="xs" alignItems="center">
          {!stepsNow && <Button key="version:how" variant="primary" label={t('version.how')} onPress={() => toggleUpdateSteps($, true)} />}
          <Text size="footnote">
            <Link href={releasePage(news.latest)}>{t('version.changes')}</Link>
          </Text>
          {stepsNow ? (
            <Button key="version:close" plain dimColor label={t('version.close')} onPress={() => toggleUpdateSteps($, false)} />
          ) : (
            <Button key="version:hide" plain dimColor label={t('version.hide')} onPress={() => hideNewVersion($, news.latest)} />
          )}
        </Box>
      </Box>
    )
  }

  // ── Usage and power (T-159), on the PM's own board ──

  /** The pane's width in CSS px, at the fewest a cell takes (sky.ts), less a card's borders and padding. */
  const room = Math.floor(e.props.bodyColumns * 7.2) - 34
  /** A level bar: a picture `width` px wide; `cells` characters in a terminal, which draws none and shows nothing for one. */
  const bar = (key: string, percent: number, fill: Fill, width: number, cells: number) => {
    const filled = Math.round((Math.min(100, percent) / 100) * cells)

    return (
      (e.surface === 'terminal' ? null : svg(key, barSvg(percent, fill.hex, width), `${Math.round(percent)}%`, { width, height: 7 })) ?? (
        <Text key={key}>
          <Text color={fill.color}>{'━'.repeat(filled)}</Text>
          <Text dimColor>{'─'.repeat(cells - filled)}</Text>
        </Text>
      )
    )
  }
  /** A thin line between two parts of a card, as faint as a bar's track. */
  const rule = (key: string) =>
    (e.surface === 'terminal' ? null : svg(key, `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.max(96, room)}" height="1"><rect width="100%" height="1" fill="#808080" fill-opacity=".35"/></svg>`, '', { width: Math.max(96, room), height: 1 })) ?? (
      <Text key={key} dimColor wrap="truncate-end">
        {'─'.repeat(Math.max(10, e.props.bodyColumns - 6))}
      </Text>
    )
  /** One figure of the first card: what it is, its percent, its bar, and what there is to say beside it. One `isMeasured` between two looks is never known to be 0. */
  const levelRow = (key: string, label: string, percent: number, fill: Fill, detail: string, isMeasured = false) => (
    <Box key={key} flexDirection="row" alignItems="center" columnGap="sm">
      <Box width={9} flexShrink={0}>
        <Text size="footnote" wrap="truncate-end">
          {label}
        </Text>
      </Box>
      <Box width={5} flexShrink={0}>
        <Text weight="semibold" tabular color={fill === FILL.low ? 'warning' : undefined}>
          {isMeasured && percent < 0.5 ? '<1%' : `${Math.round(percent)}%`}
        </Text>
      </Box>
      <Box flexShrink={0}>{bar(`${key}:bar`, percent, fill, Math.max(48, Math.min(200, room - 250)), 10)}</Box>
      <Box flexGrow={1} flexShrink={1} flexDirection="row" justifyContent="flex-end">
        <Text size="caption" dimColor tabular wrap="truncate-end">
          {detail}
        </Text>
      </Box>
    </Box>
  )

  const powerSwitch = () => (
    <Button key="power:switch" plain dimColor label={t(usage.isSaving ? 'power.turnOff' : 'power.turnOn')} onPress={() => pressPower($, !usage.isSaving)} />
  )
  const powerMode = () => (
    <Text size="caption" dimColor>
      {t(usage.isSaving ? 'power.modeOn' : 'power.modeOff')}
    </Text>
  )
  /** New dispatches are held: why, until when, and the person's pass for one. */
  const heldCard = () => (
    <Box key="power:held" flexDirection="column" rowGap="xs" borderStyle="round" borderColor="warning" paddingX="sm" paddingY="xs">
      <Text size="footnote" weight="semibold" color="warning" wrap="wrap">
        {t(usage.battery && usage.battery.percent >= HOLD_BELOW ? 'power.heldStill' : 'power.heldTitle')}
      </Text>
      <Text size="footnote" wrap="wrap">
        {t(usage.passedAt !== null ? 'power.passing' : 'power.heldText')}
      </Text>
      <Box flexDirection="row" flexWrap="wrap" justifyContent="space-between" alignItems="center" columnGap="sm" rowGap="xs">
        <Box flexDirection="row" alignItems="center" columnGap="xs">
          {powerMode()}
          {powerSwitch()}
        </Box>
        {usage.passedAt === null && <Button key="power:pass" variant="secondary" label={t('power.pass')} onPress={() => letOnePass($)} />}
      </Box>
    </Box>
  )

  /** The account's quota and this computer: only the figures there are. */
  const levelsCard = () => {
    const { limits, battery, cpu } = usage
    const isLow = !!battery && isBatteryLow(battery)
    const hasComputer = !!battery || cpu !== null || usage.isSaving
    if (!limits.length && !hasComputer) return null

    return (
      <Box key="usage" flexDirection="column" rowGap="xs">
        {sectionTitle('h:usage', t('usage.title'), '')}
        <Box key="usage:levels" flexDirection="column" rowGap="xs" borderStyle="round" borderDimColor paddingX="md" paddingY="sm">
          {limits.length > 0 && (
            <Text key="usage:quota" size="footnote" weight="semibold">
              {t('usage.quota')}
            </Text>
          )}
          {limits.map(one => levelRow(`usage:${one.kind}`, t(`usage.${one.kind}`), one.percent, FILL.quota, one.resetsAt === null ? '' : resetWords(one.resetsAt, now)))}
          {limits.length > 0 && hasComputer && rule('usage:rule')}
          {hasComputer && (
            <Text key="usage:computer" size="footnote" weight="semibold">
              {t('usage.computer')}
            </Text>
          )}
          {battery && levelRow('usage:battery', t('usage.battery'), battery.percent, isLow ? FILL.low : FILL.good, battery.isPluggedIn === null ? '' : t(battery.isPluggedIn ? 'usage.pluggedIn' : 'usage.onBattery'))}
          {cpu !== null && levelRow('usage:cpu', t('usage.cpu'), cpu, FILL.good, t('usage.byClaude'), true)}
          {usage.isHeld
            ? heldCard()
            : (battery || usage.isSaving) && (
                <Box key="power:mode" flexDirection="row" alignItems="center" columnGap="xs">
                  {powerMode()}
                  {powerSwitch()}
                </Box>
              )}
        </Box>
      </Box>
    )
  }

  /** Where the project's last 7 days went, the most first: an estimate, and said so. */
  const sharesCard = () => {
    if (isAll || (!usage.rows.length && !usage.isReading)) return null
    const nameOf = (one: Meter['rows'][number]) => (one.kind === 'item' ? (pmFile?.ledger.find(item => item.id === one.id)?.text ?? '') : t(one.kind === 'pm' ? 'usage.pm' : 'usage.other'))
    const codeOf = (one: { kind: string; id?: number }) => (one.id !== undefined ? itemCode(one.id) : one.kind === 'pm' ? 'PM' : '')

    return (
      <Box key="shares" flexDirection="column" rowGap="xs">
        {sectionTitle('h:shares', t('usage.where'), t('usage.estimate'))}
        <Box key="shares:rows" flexDirection="column" rowGap="sm" borderStyle="round" borderDimColor paddingX="md" paddingY="sm">
          {usage.rows.length === 0 && (
            <Text key="shares:reading" size="footnote" dimColor wrap="wrap">
              {t('usage.reading')}
            </Text>
          )}
          {usage.rows.map(one => {
            const key = `share:${one.kind}:${one.id ?? ''}`

            return (
              <Box key={key} flexDirection="row" columnGap="sm">
                <Box width={6} flexShrink={0}>
                  <Text size="caption" mono dimColor>
                    {codeOf(one)}
                  </Text>
                </Box>
                <Box flexDirection="column" flexGrow={1} flexShrink={1}>
                  <Box flexDirection="row" alignItems="center" columnGap="sm">
                    <Box flexGrow={1} flexShrink={1}>
                      <Text size="footnote" wrap="truncate-end">
                        {nameOf(one)}
                      </Text>
                    </Box>
                    <Text weight="semibold" tabular>
                      {`${one.percent}%`}
                    </Text>
                  </Box>
                  {bar(`${key}:bar`, one.percent, one.kind === 'item' ? FILL.item : FILL.rest, Math.max(96, room - 60), Math.max(10, e.props.bodyColumns - 14))}
                </Box>
              </Box>
            )
          })}
          {usage.why && rule('shares:rule')}
          {usage.why && (
            <Box key="shares:why" flexDirection="column">
              <Text size="footnote" weight="semibold">
                {t('usage.why', { name: codeOf(usage.why) })}
              </Text>
              <Text size="footnote" wrap="wrap">
                {whyWords(usage.why)}
              </Text>
            </Box>
          )}
        </Box>
      </Box>
    )
  }

  const endedTotal = shown.reduce((n, p) => n + ended(p.sessions).length, 0)
  const liveTotal = everyone.length - endedTotal
  const canClaim = !!self?.id && !self.isScratch && !self.isPm && !isAll && !pmFile?.pmId && !wrong[self.projectKey]?.blocked
  // Whether git still runs the push check in the shown projects (T-150), then what is wrong with their data files
  // (T-113): one that cannot be read, and the damaged ones a sound copy stood in for.
  const troubleLines = shown.flatMap(p => {
    const trouble = wrong[p.key]
    const check = lost[p.key]
    const checkLine = check ? [{ key: `${p.key}:push-check`, isBlocked: false, text: lostCheckText(check) }] : []

    return !trouble ? checkLine : [...checkLine, ...(trouble.blocked ? [{ key: `${p.key}:blocked`, isBlocked: true, text: blockedText(p.name, trouble.blocked) }] : []), ...trouble.damaged.map(one => ({ key: one.kept ?? one.file, isBlocked: false, text: damagedText(one) }))]
  })
  // Every agent that is not done, and the done ones of the last hour.
  const listedAgents = shownAgents(myAgents, now, false)

  return (
    <Box flexDirection="column" rowGap="xs">
      {newVersionCard()}
      {header}
      {note && (
        <Box key="notice" borderStyle="round" borderColor={note.tone === 'bad' ? 'error' : 'success'} paddingX="sm" paddingY="xs" marginTop="sm">
          <Text size="footnote" wrap="wrap">
            {note.text}
          </Text>
        </Box>
      )}
      {troubleLines.map(line => (
        <Box key={`trouble:${line.key}`} borderStyle="round" borderColor={line.isBlocked ? 'error' : 'warning'} paddingX="sm" paddingY="xs" marginTop="sm">
          <Text size="footnote" wrap="wrap">
            {line.text}
          </Text>
        </Box>
      ))}
      {setupCard()}
      {self?.isPm && compactButton(getMine() ?? (self.id ? all[self.id] : undefined))}
      {canClaim && (
        <Box key="claim" flexDirection="row" flexWrap="wrap" columnGap="sm" alignItems="center" marginTop="sm">
          <Text size="footnote" dimColor>
            {t('pane.noPm')}
          </Text>
          <Button key="claim" variant="secondary" label={t('band.claim')} onPress={() => claimOffered($)} />
        </Box>
      )}
      {self?.isPm && levelsCard()}
      {self?.isPm && sharesCard()}
      {ledgers.length > 0 && sectionTitle('h:ledger', t('pane.items'), t('pane.itemsOpen', { n: ledgers.length }))}
      {ledgers.map(ledgerRow)}
      {listedAgents.length > 0 && sectionTitle('h:agents', t('pane.agents'), t('pane.agentsMeta', { running: runningAgents, ended: myAgents.length - runningAgents }))}
      {listedAgents.map(agentCard)}
      {myAgents.length > listedAgents.length && (
        <Text key="agents-hidden" size="caption" dimColor>
          {t('pane.agentsHidden', { n: myAgents.length - listedAgents.length })}
        </Text>
      )}
      {sectionTitle('h:sessions', t('pane.sessions'), t('pane.sessionsMeta', { live: liveTotal, ended: endedTotal }))}
      {shown.map(sessionsBlock)}
      {endedTotal > 0 && (
        <Box key="ended-toggle" flexDirection="row">
          <Button
            key="ended:toggle"
            plain
            dimColor
            label={isEndedOpen ? t('pane.hideEnded') : t('pane.showEnded', { n: endedTotal })}
            onPress={() => update($, isEndedShown, v => !v)}
          />
        </Box>
      )}
      {isWebHelp && (
        <Box key="web-help" flexDirection="column" rowGap="xs" borderStyle="round" borderDimColor paddingX="sm" paddingY="xs" marginTop="sm">
          <Text size="footnote" bold>
            {t('pane.webHelpTitle')}
          </Text>
          <Text size="footnote" wrap="wrap">
            {t('pane.webHelp')}
          </Text>
          <Box flexDirection="row" flexWrap="wrap" columnGap="sm" alignItems="center">
            <Button key="web-help:close" plain label={t('pane.webHelpClose')} onPress={() => update($, webHelp, () => false)} />
          </Box>
        </Box>
      )}
      <Box key="web" flexDirection="row" flexWrap="wrap" columnGap="sm" alignItems="center" marginTop="sm">
        <Button
          key="web:open"
          variant="secondary"
          label={isWebOpening ? t('pane.webOpening') : t('pane.web')}
          onPress={() => (isWebOpening ? undefined : openWebBoard($, self?.projectPath ?? shown[0]?.path ?? '', isAll ? null : (self?.projectKey ?? null)))}
        />
        <Text size="caption" wrap="wrap">
          {t('pane.webHint')}
        </Text>
      </Box>
      <Box key="footer" flexDirection="row" justifyContent="space-between" alignItems="center" marginTop="sm">
        <Text size="caption" dimColor tabular>
          {t('pane.synced', { ago: ago(state.fetchedAt, now) })}
        </Text>
        <Button key="refresh" plain dimColor label={t('pane.refresh')} onPress={() => refresh($, true)} />
      </Box>
    </Box>
  )
}
