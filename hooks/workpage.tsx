// The board's first page (T-179): what needs the person, then each work item once, in one row. What an item's owner is
// doing, its QA, its usage and its files are under its row, once the person opens it; what has not started, and the
// chats and agents without a work item that are not at work, are folded away with their count.

import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { AgentRecord, AutoUpdate, LedgerItem, Meter, NewVersion, Session, Setup, Track, UpdateSteps } from '../types'
import { agentName, agentStateText, agentLine } from './agents'
import { STATUS, agentStatus, agentTime, ago, backgroundText, cardSummary, clip, goneOf, goneStatusText, isGoneOpen, itemCode, openQuestionOf, openSteps, projectKey, sessionName, shownAgents } from './sessions'
import { isAgentId, isSameId, qaText } from './qa'
import type { QaShown } from './qa'
import type { Project } from './sessions'
import { archive, claimOffered, getMine, openChat } from './actions'
import { t } from './messages'
import { say, unsay } from './notice'
import { needRank, stepWord } from './progress'
import { damagedText } from './projectfile'
import { lostCheckText } from './pushhook'
import { compactedLine, contextLine } from './context'
import { needsButton, setAutoCompact, undoAutoCompact } from './quota'
import { NO_METER, letOnePass } from './meter'
import { heldWords, meterNow } from './condition'
import { NO_SETUP } from './setup'
import { waitOf } from './setupcard'
import { HOLD_BELOW } from './power'
import { isAutoUpdateAtWork } from './autoupdate'
import { UPDATE_COMMANDS, copySteps, hideNewVersion, releasePage, toggleUpdateSteps, updateAsk } from './newversion'
import type { PaneInputs, PaneModel } from './boardmodel'
import { cellsOf, clipCells, leadOf } from './bandwords'
import { isOffLedger, minutesText } from './whodoes'
import type { Work } from './whodoes'
import { STEP_LOOK } from './paneparts'
import type { Parts } from './paneparts'
import { cardBody, openOfAgent, openOfPm, readPresses } from './askcard'
import type { Open, Press } from './askcard'

// The engine reads each module's state refs from its own source: these name the same values as the other modules'.
const confirm = atom({ plugin: 'project-pm', key: 'confirm' } as const, null as string | null)
const detailShown = atom({ plugin: 'project-pm', key: 'detailShown' } as const, null as { id: string; text: string } | null)
const openFolds = atom({ plugin: 'project-pm', key: 'openFolds' } as const, [] as string[])
const openRow = atom({ plugin: 'project-pm', key: 'openRow' } as const, null as string | null)
const paneTab = atom({ plugin: 'project-pm', key: 'paneTab' } as const, 'work')
const busy = atom({ plugin: 'project-pm', key: 'busy' } as const, null as string | null)
const setup = atom({ plugin: 'project-pm', key: 'setup' } as const, NO_SETUP)
const autoUpdate = atom({ plugin: 'project-pm', key: 'autoUpdate' } as const, null as AutoUpdate | null)
const meter = atom({ plugin: 'project-pm', key: 'meter' } as const, NO_METER)
const newVersion = atom({ plugin: 'project-pm', key: 'newVersion' } as const, null as NewVersion | null)
const updateSteps = atom({ plugin: 'project-pm', key: 'updateSteps' } as const, null as UpdateSteps | null)

/** How much of a report's detail file is shown: the file itself has the rest. */
const DETAIL_SHOWN = 4000
/** This much of a question is shown: the chat itself has the rest. */
const QUESTION_SHOWN = 160

/** Opens a report's detail file under its row, read from disk for the person: the PM never reads it. Pressed again, it closes. */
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

/** The last-resort button (T-48) and its undo: what happened, said in the pane's notice. */
export async function pressAutoCompact($: EngineInterface, isUndo: boolean) {
  const text = isUndo ? await undoAutoCompact($) : await setAutoCompact($)
  const isBad = text.startsWith(t(isUndo ? 'context.buttonNotUndone' : 'context.buttonFailed', { reason: '' }).trim())
  await say($, 'autoCompact', isBad ? 'bad' : 'good', text)
}

/** 去回覆 for an agent: it is the PM that answers it, so the message box gets the first words of what to tell the PM. */
async function draftReply($: EngineInterface, id: string, name: string | null) {
  const isFilled = await $.prompt.fill({ text: name === null ? t('ask.draftPm') : t('ask.draft', { name }), mode: 'insert' }).then(out => out.isFilled, () => false)
  if (isFilled) await unsay($, `reply:${id}`)
  else await say($, `reply:${id}`, 'bad', name === null ? t('ask.notFilled') : t('ask.notDrafted', { name }))
}

/** A work item's QA by its theme color: passed green, failed red, awaiting amber; skipped dimmed (none). */
const QA_COLOR: Record<QaShown, string | undefined> = { pass: 'success', fail: 'error', awaiting: 'warning', skipped: undefined }

/** Whether the app may cut `text` in the room of `cells`, as its letters are not all of one width: capitals and the like take more than a cell. Rather once too often. */
const mayBeCut = (text: string, cells: number) => cellsOf(text) + (text.match(/[A-Z]/g)?.length ?? 0) * 0.35 + (text.match(/[MWmw@%&—…]/g)?.length ?? 0) * 0.4 > cells

/** What the pages are drawn from beside the model: the person's own state of the board. */
export type WorkFacts = {
  asking: string | null
  working: string | null
  detail: { id: string; text: string } | null
  folds: string[]
  row: string | null
  setup: Setup
  auto: AutoUpdate | null
  usage: Meter
  news: NewVersion | null
  steps: UpdateSteps | null
  presses: Record<string, Press>
}

/**
 * One thing that needs the person: what it is, what it is about, what more there is to it, and what to press. `key`
 * names its row. Another kind of thing is one more function that gives a list of these (asksOf). `isQuiet`: it asks
 * nothing any more, as its card says, and is not counted.
 */
export type Ask = { key: string; title: string; sub?: string; body?: unknown; actions?: unknown[]; isQuiet?: boolean }

/** Reads what the person opened and what the plugin itself says, for the board and for the band. */
export async function readWorkFacts($: EngineInterface, now: number): Promise<WorkFacts> {
  const folds = await read($, openFolds)

  return {
    asking: await read($, confirm),
    working: await read($, busy),
    detail: await read($, detailShown),
    folds: Array.isArray(folds) ? folds : [],
    row: await read($, openRow),
    setup: await read($, setup),
    auto: await read($, autoUpdate),
    usage: meterNow(await read($, meter), now),
    news: await read($, newVersion),
    steps: await read($, updateSteps),
    presses: await readPresses($),
  }
}

export function workPage($: EngineInterface, parts: Parts, inputs: PaneInputs, model: PaneModel, facts: WorkFacts) {
  const { Box, Text, Button, Link, bar, line, heading, fold, columns, isTerminal } = parts
  const { self, words, all, files, wrong, lost, myAgents, liveFigures, gone, now } = inputs
  const { statusOfOne, labelOf, caveatOfOne, isAll, shown, everyone, ownRow, ledgers, active, items, agentOwner, sessionOwner, qaOfItem, whoIs, progressOfItem, byRank, hands } = model
  const { asking, working, detail } = facts
  const listedAgents = shownAgents(myAgents, now, false)
  /** An agent's state in words: one that ran before Claude was closed may run no more, until that was looked at. */
  const agentWord = (one: AgentRecord) => (hands.isAgentsUnsure && one.state === 'running' ? t('band.unsure') : agentStateText(one))

  // ── What a row says once it is open ──

  /** One line of a row's details: wrapped, for here is where all of it is read. */
  const said = (key: string, text: string, color?: string) => (
    <Text key={key} size="footnote" color={color} dimColor={!color} wrap="wrap">
      {text}
    </Text>
  )
  const detailButton = (key: string, id: string, path: string) => (
    <Button key={key} plain dimColor={detail?.id !== id} label={detail?.id === id ? t('pane.detailHide') : t('pane.detailShow')} onPress={() => toggleDetail($, id, path)} />
  )

  const archiveButton = (one: Session) =>
    statusOfOne(one) === 'running' || asking === one.id || one.id === self?.id ? null : (
      <Button
        key={`archive:${one.id}`}
        plain
        dimColor
        label={working === one.id ? t('pane.archiving') : t('pane.archive')}
        onPress={() => (working ? undefined : update($, confirm, () => one.id))}
      />
    )
  /** 封存, asked once more, with what would be left behind. */
  const archiveAsk = (one: Session) => {
    if (asking !== one.id) return null
    const left = openSteps(all[one.id]).length
    const warn = [left ? t('pane.warnSteps', { n: left }) : '', one.hasOpenPr ? t('pane.warnPr') : '', one.isPinned ? t('pane.warnPinned') : ''].filter(Boolean).join(t('list.joiner'))

    return (
      <Box key={`confirm:${one.id}`} flexDirection="row" flexWrap="wrap" columnGap="sm" rowGap="xs" alignItems="center">
        <Text size="caption" color="warning" wrap="wrap">
          {warn ? t('pane.confirmArchiveWarn', { warn }) : t('pane.confirmArchive')}
        </Text>
        <Button key={`yes:${one.id}`} variant="primary" label={t('pane.archive')} onPress={() => archive($, one)} />
        <Button key={`no:${one.id}`} variant="secondary" label={t('pane.cancel')} onPress={() => update($, confirm, () => null)} />
      </Box>
    )
  }

  /** What a session is at, as its card said it: its state, its context, what it left running, its step, and its last words. */
  const sessionDetail = (one: Session, hasArchive: boolean) => {
    const status = statusOfOne(one)
    const track: Track | undefined = all[one.id]
    const plan = track?.plan ?? []
    const left = openSteps(track)
    const isPm = files[projectKey(one.cwd)]?.pmId === one.id
    const meta = [
      plan.length ? t('pane.steps', { done: plan.length - left.length, total: plan.length }) : '',
      one.hasOpenPr ? t('pane.prOpen') : '',
      isPm ? 'PM' : '',
      track ? '' : t('pane.untracked'),
    ].filter(Boolean)
    const current = left.find(s => s.status === 'in_progress') ?? left[0]
    const caveat = status === 'running' ? null : caveatOfOne(one)
    const context = contextLine(one, track, liveFigures[one.id], now)
    const compacted = isPm ? compactedLine(track) : null
    // What it left running in the background, also once it reported done beside it (T-114).
    const background = backgroundText(track, now)

    return (
      <Box key={`card:${one.id}`} flexDirection="column" rowGap="xs">
        <Text key={`state:${one.id}`} size="footnote" wrap="wrap">
          <Text color={STATUS[status].color}>{labelOf(one, status)}</Text>
          {meta.length > 0 && <Text dimColor>{`　·　${meta.join('　·　')}`}</Text>}
        </Text>
        {current && said(`step:${one.id}`, `▸ ${current.content}${left.length > 1 ? t('pane.moreSteps', { n: left.length - 1 }) : ''}`, status === 'open' ? 'claude' : undefined)}
        {caveat ? (
          <Text key={`caveat:${one.id}`} size="footnote" wrap="wrap">
            <Text color="warning" weight="medium">
              {t('pane.caveat')}
            </Text>
            <Text dimColor>{`　${clip(caveat, 160)}`}</Text>
          </Text>
        ) : (
          said(`said:${one.id}`, clip(cardSummary(track, words[one.id]), 160))
        )}
        {context && said(`context:${one.id}`, context)}
        {compacted && said(`compacted:${one.id}`, compacted)}
        {background && said(`background:${one.id}`, background)}
        {(track?.report?.detail || hasArchive) && (
          <Box flexDirection="row" columnGap="md">
            {track?.report?.detail && detailButton(`detail:${one.id}`, one.id, track.report.detail)}
            {hasArchive && archiveButton(one)}
          </Box>
        )}
        {detail?.id === one.id && said(`detailText:${one.id}`, detail.text)}
        {hasArchive && archiveAsk(one)}
      </Box>
    )
  }

  /** What an agent is at: its state and kind, its first line, its usage, and its detail file. */
  const agentDetail = (one: AgentRecord) => (
    <Box key={`agent:${one.id}`} flexDirection="column" rowGap="xs">
      <Text key={`agentState:${one.id}`} size="footnote" wrap="wrap">
        <Text color={STATUS[agentStatus(one)].color}>{agentWord(one)}</Text>
        <Text dimColor>{[one.type, ...(one.model ? [one.model] : []), one.isolated ? t('pane.agentWorktree') : t('pane.agentReadOnly')].map(m => `　·　${m}`).join('')}</Text>
      </Text>
      {said(`agentSaid:${one.id}`, clip(agentLine(one), 160) || t('pane.agentWorking'))}
      {one.tokens !== undefined && said(`agentUsage:${one.id}`, t('pane.agentUsage', { tokens: Math.round(one.tokens / 1000), tools: one.tools ?? 0 }))}
      {one.detail && <Box flexDirection="row">{detailButton(`agentDetail:${one.id}`, one.id, one.detail)}</Box>}
      {detail?.id === one.id && said(`agentDetailText:${one.id}`, detail.text)}
    </Box>
  )

  const agentOf = (one: Work) => myAgents.find(agent => isSameId(`agent:${agent.id}`, one.ref))
  const toggleRow = (id: string) => update($, openRow, was => (was === id ? null : id))
  const opened = (key: string, children: unknown) => (
    <Box key={key} flexDirection="column" rowGap="xs" borderStyle="round" borderDimColor paddingX="sm" paddingY="xs">
      {children as never}
    </Box>
  )

  // ── The work items, one row each ──

  /** An open item's owner in words, and whether it is one that can still be asked. */
  const ownerOf = (item: LedgerItem, project: Project) => {
    // An owner working from another project's folder is still there: only one gone from the list is lost.
    const owner = sessionOwner(item.owner)
    // An agent owner: the PM's agent, by its record (its name without the item code the row already shows).
    const agent = agentOwner(item.owner)
    // Gone from the list, and last seen unfinished (T-114): by name, with where it stood.
    const last = owner || agent ? undefined : goneOf(gone, item.owner)
    const elsewhere = owner && !project.sessions.includes(owner) ? t('pane.elsewhere') : ''
    const text = !item.owner
      ? t('pane.ownerNone')
      : agent
        ? t('pane.ownerAgent', { name: agentName(agent).replace(/^\s*T-\d+\s*/i, ''), status: agentWord(agent) })
        : owner
          ? t('pane.owner', { title: sessionName(owner, all[owner.id]), status: labelOf(owner, statusOfOne(owner)), elsewhere })
          : isGoneOpen(last)
            ? t('pane.ownerGoneOpen', { title: sessionName(last.session, last.track), status: goneStatusText(last, 'label') })
            : t('pane.ownerGone')
    const time = agent ? (hands.isAgentsUnsure && agent.state === 'running' ? '' : agentTime(agent, now)) : owner ? ago(owner.lastActivityAt, now) : last ? ago(last.session.lastActivityAt, now) : ''

    return { owner, agent, text, time, isKnown: !!owner || !!agent }
  }

  const itemRow = ({ project, item }: { project: Project; item: LedgerItem }) => {
    const key = `${project.key}:${item.id}`
    const { percent, step } = progressOfItem(item, project)
    const look = STEP_LOOK[step]
    const { owner, agent, text, time: ownerTime, isKnown } = ownerOf(item, project)
    // Those at work on it: the newest says since when, as the strip above the prompt does.
    const works = hands.works.filter(one => one.uids.includes(key))
    const time = works[0] ? minutesText(works[0].since, now) : ownerTime
    const qa = qaOfItem(item, project)
    const isOpen = facts.row === key
    const mark = isOpen ? '▾' : '▸'
    // Cut here, for how a button cuts its words is the surface's own; the row's details have all of it.
    const title = clipCells(item.text, columns - 6)
    const isCut = title !== item.text || (!isTerminal && mayBeCut(item.text, columns - 6))
    // A limit says when it resets, as its session's status does.
    const word = step === 'limit' && owner ? labelOf(owner, 'limit') : stepWord(step, 'work', itemCode(item.id))

    return (
      <Box key={`item:${key}`} flexDirection="column" rowGap="xs" paddingY="xs">
        <Box flexDirection="row" justifyContent="space-between" alignItems="center" columnGap="sm" width={columns}>
          <Box flexGrow={1} flexShrink={1}>
            <Button key={`ledger:${key}`} plain label={item.text} onPress={() => toggleRow(key)}>
              <Text wrap="truncate-end">{title}</Text>
            </Button>
          </Box>
          {step !== 'unassigned' && (
            <Box flexShrink={0}>
              <Text weight="semibold" tabular>
                {`${percent}%`}
              </Text>
            </Box>
          )}
        </Box>
        {step !== 'unassigned' && bar(`bar:${key}`, percent, look)}
        <Box flexDirection="row" justifyContent="space-between" alignItems="center" columnGap="sm" width={columns}>
          <Box flexShrink={1}>
            <Text size="caption" wrap="truncate-end">
              <Text color={step === 'unassigned' ? undefined : look.color} dimColor={step === 'unassigned'}>
                {word}
              </Text>
              {time && <Text dimColor>{`${t('items.joiner')}${time}`}</Text>}
            </Text>
          </Box>
          {isTerminal ? (
            <Text dimColor>{mark}</Text>
          ) : (
            <Button key={`mark:${key}`} plain label={t(isOpen ? 'work.detailHide' : 'work.detailShow', { title: item.text })} onPress={() => toggleRow(key)}>
              <Text size="caption" dimColor>
                {mark}
              </Text>
            </Button>
          )}
        </Box>
        {isOpen &&
          opened(`open:${key}`, [
            isCut && said(`title:${key}`, item.text),
            <Text key={`owner:${key}`} size="footnote" color={isKnown || !item.owner ? undefined : 'warning'} wrap="wrap">
              {`${itemCode(item.id)}　${text}`}
            </Text>,
            qa && (
              <Text key={`qa:${item.id}`} size="footnote" color={QA_COLOR[qa]} dimColor={!QA_COLOR[qa]} wrap="wrap">
                {qaText(item, qa, false, whoIs)}
              </Text>
            ),
            qa === 'fail' && item.qa?.note ? said(`qaNote:${item.id}`, clip(item.qa.note, 160)) : null,
            owner ? sessionDetail(owner, true) : agent ? agentDetail(agent) : null,
            ...works.map(one => agentOf(one)).filter(one => one && one !== agent).map(one => agentDetail(one!)),
          ])}
      </Box>
    )
  }

  // ── The chats and agents without a work item ──

  /** One at work without an item: what it is called, and since when. */
  const workRow = (one: Work) => {
    const agent = agentOf(one)
    const chat = agent ? undefined : sessionOwner(one.ref)
    const time = minutesText(one.since, now)
    const word = one.kind === 'qa' ? stepWord('checking') : t('work.step.started')

    return (
      <Box key={`work:${one.ref}`} paddingY="xs">
        {otherRow(one.ref, `at:${one.ref}`, one.name || t('band.unnamed'), word, STATUS.running.color, time, null, facts.row === one.ref && opened(`open:${one.ref}`, agent ? agentDetail(agent) : chat && sessionDetail(chat, false)))}
      </Box>
    )
  }

  const otherRow = (id: string, key: string, name: string, state: string, color: string, time: string, button: unknown, below: unknown) => (
    <Box key={key} flexDirection="column" rowGap="xs">
      <Box flexDirection="row" alignItems="center" justifyContent="space-between" columnGap="sm">
        <Box flexDirection="column" width={columns - 8}>
          <Button key={`row:${id}`} plain label={name} onPress={() => toggleRow(id)}>
            <Text wrap="truncate-end">{clipCells(name, columns - 8)}</Text>
          </Button>
          <Text size="caption" wrap="truncate-end">
            <Text color={color}>{state}</Text>
            {time && <Text dimColor>{`${t('items.joiner')}${time}`}</Text>}
          </Text>
        </Box>
        {button as never}
      </Box>
      {below as never}
    </Box>
  )

  /** A project's chats and agents that no open work item names and that are not at work; and what of them should not go unseen. */
  const othersOf = (project: Project) => {
    const isFree = (one: Session) => !ledgers.some(({ item }) => isSameId(item.owner, one.id)) && !hands.works.some(w => w.ref === one.id)
    const sessions = ownRow && self?.projectKey === project.key ? [ownRow, ...project.sessions] : project.sessions
    const live = active(sessions).filter(isFree)
    const ended = sessions.filter(one => isFree(one) && !live.includes(one)).sort(byRank)
    const agents = self?.projectKey === project.key ? listedAgents.filter(one => !hands.works.some(w => w.ref === `agent:${one.id}`) && !ledgers.some(({ item }) => isAgentId(item.owner) && isSameId(item.owner, `agent:${one.id}`))) : []
    const states = [...live.map(statusOfOne), ...agents.map(one => agentStatus(one))]
    const count = (...wanted: string[]) => states.filter(s => wanted.includes(s)).length
    const total = live.length + ended.length + agents.length
    const isAllEnded = live.length === 0 && agents.every(one => agentStatus(one) === 'done')
    const [waits, failed, caveats] = [count('asking'), count('failed', 'open', 'limit'), live.filter(one => !!caveatOfOne(one)).length]
    const notes: { text: string; color?: string }[] = [
      { text: total === 0 ? t('work.othersNone') : t(isAllEnded ? 'work.ended' : 'work.count', { n: total }) },
      ...(waits ? [{ text: t('work.asking', { n: waits }), color: 'warning' }] : []),
      ...(failed ? [{ text: t('work.failed', { n: failed }), color: 'error' }] : []),
      ...(caveats ? [{ text: t('work.caveat', { n: caveats }), color: 'warning' }] : []),
    ]
    const hidden = self?.projectKey === project.key ? myAgents.length - listedAgents.length : 0

    return { sessions: [...live, ...ended], ended, agents, notes, total, hidden }
  }

  const foldOf = (kind: 'waiting' | 'others', project: Project) => {
    const id = `${kind}:${project.key}`

    return {
      key: isAll ? `fold:${id}` : `fold:${kind}`,
      isOpen: facts.folds.includes(id),
      toggle: () => update($, openFolds, was => (Array.isArray(was) && was.includes(id) ? was.filter(one => one !== id) : [...(Array.isArray(was) ? was : []), id])),
    }
  }

  const between = (key: string, rows: unknown[]) => rows.flatMap((row, i) => (i ? [line(`${key}:line:${i}`), row] : [row]))

  /** A project's work: what is under way, what has not started, and the other chats. */
  const section = (project: Project) => {
    const own = ledgers.filter(one => one.project === project)
    const isWaiting = (one: { project: Project; item: LedgerItem }) => progressOfItem(one.item, one.project).step === 'unassigned'
    const doing = own
      .filter(one => !isWaiting(one))
      .map(one => ({ one, rank: needRank(progressOfItem(one.item, one.project).step) }))
      .sort((a, b) => a.rank - b.rank)
      .map(({ one }) => one)
    const waiting = own.filter(isWaiting)
    const free = hands.works.filter(one => isOffLedger(one) && (agentOf(one) ? self?.projectKey === project.key : project.sessions.some(s => s.id === one.ref)))
    const count = doing.length + free.length
    // With nothing in the list, why: as the strip above the prompt has it, where it says more than that nobody is at work.
    const lead = self?.projectKey === project.key ? leadOf(model.cosmosInput.items, asks, hands) : null
    const why = lead && !lead.more && lead.text !== t('band.idle') ? lead.text : null
    const others = othersOf(project)
    const [waitingFold, othersFold] = [foldOf('waiting', project), foldOf('others', project)]

    return (
      <Box key={`section:${project.key}`} flexDirection="column" rowGap="xs">
        {isAll && (
          <Box key={`project:${project.key}`} flexDirection="row" alignItems="center" columnGap="sm" marginTop="md">
            <Text size="heading" weight="semibold" wrap="truncate-end">
              {project.name}
            </Text>
            {files[project.key]?.pmId && (
              <Text size="caption" dimColor>
                PM
              </Text>
            )}
          </Box>
        )}
        {heading(`h:doing:${project.key}`, t('work.doing'), wrong[project.key]?.blocked ? '' : String(count))}
        {(count === 0 || wrong[project.key]?.blocked) && (
          <Text key={`none:${project.key}`} size="footnote" dimColor wrap="wrap">
            {(!wrong[project.key]?.blocked && why) || t(wrong[project.key]?.blocked ? 'work.unread' : !isAll && items.length === 0 ? 'work.empty' : 'work.none')}
          </Text>
        )}
        {between(`doing:${project.key}`, [...free.map(workRow), ...doing.map(itemRow)]) as never}
        <Box key={`folds:${project.key}`} flexDirection="column" rowGap="xs" marginTop="sm">
          {waiting.length > 0 && line(`waiting:line:${project.key}`)}
          {waiting.length > 0 && fold(waitingFold.key, t('work.waiting'), [{ text: String(waiting.length) }], waitingFold.isOpen, waitingFold.toggle)}
          {waiting.length > 0 && waitingFold.isOpen && (between(`waiting:${project.key}`, waiting.map(itemRow)) as never)}
          {line(`others:line:${project.key}`)}
          {fold(othersFold.key, t('work.others'), others.notes, othersFold.isOpen, othersFold.toggle)}
          {othersFold.isOpen &&
            others.agents.map(one =>
              otherRow(`agent:${one.id}`, `otherAgent:${one.id}`, agentName(one), agentWord(one), STATUS[agentStatus(one)].color, agentTime(one, now), null, facts.row === `agent:${one.id}` && opened(`open:agent:${one.id}`, agentDetail(one))),
            )}
          {othersFold.isOpen &&
            others.sessions.map(one =>
              otherRow(
                one.id,
                others.ended.includes(one) ? `ended:${one.id}` : `other:${one.id}`,
                sessionName(one, all[one.id]),
                labelOf(one, statusOfOne(one)),
                STATUS[statusOfOne(one)].color,
                ago(one.lastActivityAt, now),
                archiveButton(one),
                [archiveAsk(one), facts.row === one.id && opened(`open:${one.id}`, sessionDetail(one, false))],
              ),
            )}
          {othersFold.isOpen && others.hidden > 0 && (
            <Text key="agents-hidden" size="caption" dimColor wrap="wrap">
              {t('pane.agentsHidden', { n: others.hidden })}
            </Text>
          )}
        </Box>
      </Box>
    )
  }

  // ── What needs the person ──

  const settingsButton = (key: string) => <Button key={key} variant="primary" label={t('ask.toSettings')} onPress={() => update($, paneTab, () => 'settings')} />

  /** The sessions and agents that wait for a reply: what they ask, and which work it is about. */
  const replies = (): Ask[] => {
    const aboutOf = (id: string, name: string) => {
      const own = ledgers.find(({ item }) => isSameId(item.owner, id))
      const about = own ? `${itemCode(own.item.id)} ${own.item.text}` : name

      return isAll && own ? `${own.project.name}${t('items.joiner')}${about}` : about
    }
    const card = (one: Open, key: string, about: string, name: string | null): Ask => {
      const press = facts.presses[one.drawn]
      const id = one.agent?.id ?? 'pm'
      const own = <Button key={`reply:${key}`} plain label={t('ask.own')} onPress={() => draftReply($, id, name)} />

      return { key: `ask:${key}`, title: one.question.text, sub: about, body: cardBody($, parts, one, press, own), isQuiet: one.answered !== null || (!!press && !press.isFailed) }
    }
    // The PM's own, from its own record, for the app lists every chat but this one: it stays while the PM works, and so
    // does what was answered until the PM took it. Asked with nothing to choose from, it is answered in this very chat.
    const own = self?.isPm && self.id ? openOfPm(all[self.id]) : null
    const fromOwn: Ask[] = !own || !self?.id ? [] : own.question.options.length ? [card(own, self.id, '', null)] : [{ key: `ask:${self.id}`, title: own.question.text, sub: t('ask.replyHere') }]
    const fromSessions = everyone.filter(one => !self?.isPm || one.id !== self.id).flatMap((one): Ask[] => {
      const name = sessionName(one, all[one.id])
      const isHere = one.id === self?.id
      if (statusOfOne(one) !== 'asking') return []

      return [{
        key: `ask:${one.id}`,
        title: clip(openQuestionOf(all[one.id]) || all[one.id]?.ask || cardSummary(all[one.id], words[one.id]), QUESTION_SHOWN) || t('ask.noQuestion', { name }),
        sub: [aboutOf(one.id, name), isHere ? t('ask.replyHere') : ''].filter(Boolean).join('\n'),
        actions: isHere ? [] : [<Button key={`reply:${one.id}`} variant="primary" label={t('ask.reply')} onPress={() => openChat($, one.id, name)} />],
      }]
    })
    // One that waits with no question a card can show is the PM's to handle (agents.ts isPmsToHandle).
    const fromAgents = listedAgents.flatMap(one => {
      const open = openOfAgent(one)

      return open ? [card(open, `agent:${one.id}`, aboutOf(`agent:${one.id}`, agentName(one)), agentName(one))] : []
    })

    return [...fromOwn, ...fromSessions, ...fromAgents]
  }

  /** New dispatches are held: why, until when, and the person's pass for one. */
  const heldPower = (): Ask[] => {
    const { usage } = facts
    if (!self?.isPm || !usage.isHeld) return []

    return [
      {
        key: 'power:held',
        title: t(usage.battery && usage.battery.percent >= HOLD_BELOW ? 'power.heldStill' : 'power.heldTitle'),
        sub: heldWords(usage),
        actions: usage.passedAt === null ? [<Button key="power:pass" variant="secondary" label={t('power.pass')} onPress={() => letOnePass($)} />] : [],
      },
    ]
  }

  /**
   * What of setup waits for the person, in one row that leads to the settings page: nothing is changed from here, since
   * the list of what would be changed is there.
   */
  const setupAsk = (): Ask[] => {
    const now = facts.setup
    if (!self || self.isScratch || isAll || now.project !== self.projectKey) return []
    const row = (title: string, sub?: string): Ask[] => [{ key: 'ask:setup', title, sub, actions: [settingsButton('ask:setup-open')] }]
    const to = now.upgrade?.to ?? ''
    // A release whose files are not there yet did not fail (T-206): here only where nothing goes on without the person.
    const wait = waitOf(now, facts.auto)
    if (wait) return wait.needsYou && !now.isHidden ? row(wait.title, wait.sub) : []
    if (now.phase === 'failed') return row(now.isRemoval || now.error === 'remove' ? t('ask.removeFailed') : now.upgrade ? t('ask.updateFailed', { to }) : t('ask.setupFailed'))
    // An update that is done asks for nothing (T-285); a first setup's tools take a restart of Claude.
    if (now.phase === 'done') return now.needsRestart ? row(t('ask.setupDone')) : []
    if (now.phase !== 'ready' || now.isHidden) return []
    if (!now.upgrade) return row(t('ask.setup'), t('ask.setupText'))
    if (now.asks) return row(t('ask.updateAsk', { to }))
    // On its own, an automatic update needs no one, until it stopped to ask or did not work.
    const state = isAutoUpdateAtWork() && facts.auto?.project === self.projectKey ? facts.auto.state : null
    if (state === 'ask') return row(t('ask.updateAsk', { to }))
    if (state === 'failed') return row(t('ask.updateFailed', { to }))

    return isAutoUpdateAtWork() ? [] : row(t('ask.update', { to }))
  }

  /** Where git no longer runs the push check (T-150): its text asks the person to put it back. */
  const warnings = (): Ask[] => shown.flatMap(p => (lost[p.key] ? [{ key: `trouble:${p.key}:push-check`, title: lostCheckText(lost[p.key]!) }] : []))
  /** The damaged data files a sound copy stood in for (T-113): said, and nothing to do. */
  const damagedFiles = (): Ask[] => shown.flatMap(p => (wrong[p.key]?.damaged ?? []).map(one => ({ key: `trouble:${one.kept ?? one.file}`, title: damagedText(one) })))

  /** The last resort of the PM's context (T-48): one sentence and one button. Once pressed it asks nothing more: its undo is on the Settings page (T-285). */
  const compacting = (): Ask[] => {
    if (!self?.isPm) return []
    const track = getMine() ?? (self.id ? all[self.id] : undefined)
    if (!needsButton(track)) return []

    return [
      {
        key: 'autocompact',
        title: t('context.buttonScope', { project: self.projectName }),
        actions: [<Button key="autocompact:set" variant="primary" label={t('context.button')} onPress={() => pressAutoCompact($, false)} />],
      },
    ]
  }

  /** A newer version of the plugin itself (T-169, newversion.ts): one row, and its steps once asked for. */
  const newVersionAsk = (): Ask[] => {
    const { news, steps } = facts
    if (!news) return []
    const copyRow = (what: 'ask' | 'commands') => (
      <Box key={`version:row-${what}`} flexDirection="row" flexWrap="wrap" columnGap="sm" rowGap="xs" alignItems="center">
        <Button key={`version:copy-${what}`} variant={what === 'ask' ? 'primary' : 'secondary'} label={t(what === 'ask' ? 'version.askCopy' : 'version.commandsCopy')} onPress={press => copySteps($, what, press.surface)} />
        {steps?.copied === what && (
          <Text size="caption" color={steps.isCopied ? 'success' : 'warning'} wrap="wrap">
            {t(steps.isCopied ? 'version.copied' : 'version.copyFailed')}
          </Text>
        )}
      </Box>
    )
    /** One of the steps: what it is, how, and the text to take along, which stays there to be selected. */
    const step = (key: string, title: string, how: string, what?: 'ask' | 'commands') => (
      <Box key={key} flexDirection="column" rowGap="xs" marginTop="sm">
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

    return [
      {
        key: 'new-version',
        title: t(steps ? 'version.stepsTitle' : 'version.title', { latest: news.latest }),
        sub: steps ? undefined : t('version.text', { current: news.current }),
        body: steps && [
          step('version:ask', t('version.askTitle'), t('version.askHow'), 'ask'),
          step('version:commands', t('version.commandsTitle'), t('version.commandsHow'), 'commands'),
          step('version:after', t('version.afterTitle'), t('version.after')),
        ],
        actions: [
          !steps && <Button key="version:how" variant="primary" label={t('version.how')} onPress={() => toggleUpdateSteps($, true)} />,
          <Text key="version:changes" size="footnote">
            <Link href={releasePage(news.latest)}>{t('version.changes')}</Link>
          </Text>,
          steps ? (
            <Button key="version:close" plain dimColor label={t('version.close')} onPress={() => toggleUpdateSteps($, false)} />
          ) : (
            <Button key="version:hide" plain dimColor label={t('version.hide')} onPress={() => hideNewVersion($, news.latest)} />
          ),
        ],
      },
    ]
  }

  /** All that the person has to decide or do, the most pressing first. */
  const asksOf = (): Ask[] => [...replies(), ...setupAsk(), ...warnings(), ...compacting(), ...newVersionAsk()]
  const rows = asksOf()
  /** Those counted, here and in the strip above the prompt: a question just answered is none (T-237). */
  const asks = rows.filter(one => !one.isQuiet)
  /** What is only to know, with what may be done about it: under the rest, and never counted (T-237). */
  const notices = [...heldPower(), ...damagedFiles()]

  const rowsBox = (key: string, list: Ask[], hasHeading: boolean) =>
    list.length > 0 && (
      <Box key={key} flexDirection="column" rowGap="xs">
        {hasHeading && heading('h:asks', t('ask.title'), String(asks.length), 'warning')}
        <Box key={`${key}:rows`} flexDirection="column" rowGap="sm" borderStyle="round" borderColor={hasHeading ? 'warning' : undefined} borderDimColor={!hasHeading} paddingX="sm" paddingY="sm">
          {list.flatMap((one, i) => [
            i > 0 && line(`${key}:line:${i}`, columns - 4),
            <Box key={one.key} flexDirection="column" rowGap="xs">
              <Text wrap="wrap">{one.title}</Text>
              {one.sub && (
                <Text size="footnote" dimColor wrap="wrap">
                  {one.sub}
                </Text>
              )}
              {one.body as never}
              {one.actions && one.actions.length > 0 && (
                <Box key={`${one.key}:actions`} flexDirection="row" flexWrap="wrap" columnGap="md" rowGap="xs" alignItems="center" marginTop="xs">
                  {one.actions as never}
                </Box>
              )}
            </Box>,
          ])}
        </Box>
      </Box>
    )

  // Whether there is a PM can be told, and there is none: this session may be it.
  const canClaim = !!self?.id && !self.isScratch && !self.isPm && !isAll && !model.pmFile?.pmId && !wrong[self.projectKey]?.blocked
  const claimRow = () =>
    canClaim && (
      <Box key="claim" flexDirection="row" flexWrap="wrap" columnGap="sm" alignItems="center" marginTop="sm">
        <Text dimColor wrap="wrap">
          {t('pane.noPm')}
        </Text>
        <Button key="claim" variant="secondary" label={t('band.claim')} onPress={() => claimOffered($)} />
      </Box>
    )

  /** Got ready in the background for the first time, half a minute or more: said, for the page is empty until then, and none of what needs the person. */
  const { phase, project, upgrade, isHidden } = facts.setup
  const isPreparing = phase === 'fetching' && !upgrade && !isHidden && !!self && !self.isScratch && !isAll && project === self.projectKey
  const preparing = () =>
    isPreparing && (
      <Text key="setup:preparing" size="footnote" dimColor wrap="wrap">
        {t('work.preparing')}
      </Text>
    )

  return { asks, draw: (hasWork: boolean) => [claimRow(), rowsBox('asks', rows, asks.length > 0), rowsBox('notices', notices, false), preparing(), ...(hasWork ? shown.map(section) : [])] }
}
