// The PM pane. Status reads by a colored mark and a short label; numbers are tabular; actions stay out of sight until
// hovered.

import { atom, read, update } from 'claude-code'
import type { ElementConstructor, EngineInterface, RenderInputOf, RenderSurface, SvgProps } from 'claude-code'

import type { AgentRecord, AgentState, AutoUpdate, LedgerItem, Meter, NewVersion, Notice, Scope, Session, Track, UpdateSteps } from '../types'
import { agentName, agentStateText } from './agents'
import { AGENT_STATUS, STATUS, agentTime, ago, backgroundText, cardSummary, clip, goneOf, goneStatusText, isGoneOpen, itemCode, openSteps, projectKey, sessionName, shownAgents } from './sessions'
import { qaText } from './qa'
import type { OpenKind, QaShown } from './qa'
import type { Project, Status } from './sessions'
import { archive, claimOffered, getMine, refresh } from './actions'
import { t } from './messages'
import { blockedText, damagedText } from './projectfile'
import { lostCheckText } from './pushhook'
import { openWebBoard } from './webboard'
import { NO_SETUP } from './setup'
import { compactedLine, contextLine } from './context'
import { needsButton, setAutoCompact, undoAutoCompact } from './quota'
import { NO_METER, changePower, letOnePass } from './meter'
import { HOLD_BELOW, isBatteryLow } from './power'
import { clockTime, meterNow } from './condition'
import { isMoving, markSvg, runeSvg, sweepSvg } from './scifi'
import { paneModel, readPaneInputs } from './boardmodel'
import { newVersionCard, setupCard } from './setupcard'

// The engine reads each module's state refs from its own source: these name the same values as the other modules'.
const scope = atom({ plugin: 'project-pm', key: 'scope' } as const, 'project' as Scope)
const confirm = atom({ plugin: 'project-pm', key: 'confirm' } as const, null as string | null)
const busy = atom({ plugin: 'project-pm', key: 'busy' } as const, null as string | null)
const notice = atom({ plugin: 'project-pm', key: 'notice' } as const, null as Notice | null)
const isEndedShown = atom({ plugin: 'project-pm', key: 'isEndedShown' } as const, false)
const detailShown = atom({ plugin: 'project-pm', key: 'detailShown' } as const, null as { id: string; text: string } | null)
const webOpening = atom({ plugin: 'project-pm', key: 'webOpening' } as const, false)
const webHelp = atom({ plugin: 'project-pm', key: 'webHelp' } as const, false)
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

export async function renderPane($: EngineInterface, e: RenderInputOf<'Pane', RenderSurface>) {
  const els = $.ui.resolve(e)
  const { Box, Text, Button } = els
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
      {newVersionCard($, e, news, stepsNow)}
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
      {setupCard($, e, { self, isAll, setupNow, asking, autoNow, now })}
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
