// The band above the prompt: the project's creature on the PM's own session, and "no PM yet" on another one.

import { atom, read, update } from 'claude-code'
import type { ElementConstructor, EngineInterface, RenderInputOf, RenderSurface, SvgProps } from 'claude-code'

import type { Me, ProjectFile, ProjectTrouble, Track } from '../types'
import { GONE_MS, backgroundOf, itemCode, keyFile } from './sessions'
import { claimOffered, dataDir, dismissBand, hideBand, readJson, startPmSession } from './actions'
import { continuePm, turnsOf } from './continue'
import { t } from './messages'
import { blockedText } from './projectfile'
import { NO_METER } from './meter'
import { newYearDay, newYearLine } from './newyear'
import { isNewYearNowOn } from './newyearswitch'
import { conditionOf, quotaOutNow } from './condition'
import type { BodyCell, Condition } from './condition'
import { bandWidth } from './sky'
import { EVOLVE_S, PULSE_S, SPACE, evolutionAfter, growthOf, organismBand, seenOf } from './organism'
import type { Growth, OrganismLeaf, Seen } from './organism'
import { paneModel, readPaneInputs } from './boardmodel'
import type { PaneInputs, PaneModel } from './boardmodel'
import { handsOf, isAwake as isAwakeNow } from './whodoes'
import { bandLines, bodyRows, clipCells } from './bandwords'
import type { Said } from './bandwords'
import { FILL, barSvg, partsOf } from './paneparts'
import { readWorkFacts, workPage } from './workpage'

// The engine reads each module's state refs from its own source: these name the same values as the other modules'.
const me = atom({ plugin: 'project-pm', key: 'me' } as const, null as Me | null)
const projects = atom({ plugin: 'project-pm', key: 'projects' } as const, {} as Record<string, ProjectFile>)
const troubles = atom({ plugin: 'project-pm', key: 'troubles' } as const, {} as Record<string, ProjectTrouble>)
const busy = atom({ plugin: 'project-pm', key: 'busy' } as const, null as string | null)
const isBandOpen = atom({ plugin: 'project-pm', key: 'isBandOpen' } as const, false)
const isBandHidden = atom({ plugin: 'project-pm', key: 'isBandHidden' } as const, false)
const meter = atom({ plugin: 'project-pm', key: 'meter' } as const, NO_METER)
const isAgentsUnsure = atom({ plugin: 'project-pm', key: 'isAgentsUnsure' } as const, false)
const continueAt = atom({ plugin: 'project-pm', key: 'continueAt' } as const, 0)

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

// ── Who is at work (T-286, hooks/whodoes.ts) ──

/** When the band last saw a turn of this chat run: its record says that the turn ended a moment after the app does. */
let pmSeenAt = 0
/** Forgets it (a test's fresh start). */
export function forgetPmSeen() {
  pmSeenAt = 0
}

/** Whether a command it left running is young enough to be its work (a test run): a server left on for hours is not. */
const isBackgroundFresh = (track: Track | undefined, now: number) => backgroundOf(track, now).some(one => now - one.at < 45 * 60_000)

/** Who is at work now, from what the band has read anyway; `isWorking` is the app's word on this chat's own turn. */
async function readHands($: EngineInterface, inputs: PaneInputs, model: PaneModel, isWorking: boolean | undefined) {
  const { self, all, now } = inputs
  const own = await turnsOf($, self!.id)
  const isInTurn = isWorking ?? (own?.turnStartedAt !== undefined && now - own.turnStartedAt < GONE_MS)
  if (isInTurn) pmSeenAt = now
  const pm = model.sessionOwner(self!.id)
  const pmStatus = pm && model.statusOfOne(pm)
  const chatOf = (owner: string) => {
    const one = model.sessionOwner(owner)
    if (!one || one.id === self!.id) return null
    const track = all[one.id]

    return { isRunning: one.isRunning || isBackgroundFresh(track, now), since: track?.turnStartedAt ?? null, endedAt: track?.turnAt ?? Date.parse(one.lastActivityAt) }
  }
  const facts = {
    items: model.cosmosInput.items,
    agents: inputs.myAgents,
    isUnsure: await read($, isAgentsUnsure),
    chatOf,
    isPmWorking: isInTurn || isBackgroundFresh(own, now),
    pmEndedAt: Math.max(own?.turnAt ?? 0, pmSeenAt),
    isCi: model.everyone.some(one => model.statusOfOne(one) === 'ci'),
    isOut: quotaOutNow(await read($, meter), now) !== null,
    limitText: pm && pmStatus === 'limit' ? model.labelOf(pm, pmStatus) : null,
    askedAt: await read($, continueAt),
    pmTurnAt: Math.max(own?.turnAt ?? 0, own?.turnStartedAt ?? 0, pmSeenAt),
  }

  return { hands: handsOf(facts, now), turnSeen: own?.turnStartedAt }
}

// ── The band ──

/** The percent's bar, drawn at its own size. */
const BAR_CELLS = 10
const BAR_W = 86
/** The names of the opened creature's rows, in cells: the longest is 'Stamina'. */
const ROW_NAME = 7
/** From this wide (px) the opened creature has its words beside it; narrower, below it. */
const BESIDE_AT = 580
/** The opened creature's own width. */
const BIG_W = 330
/** From this many cells the percent stands at the right of the two lines; narrower, under them. */
const RIGHT_AT = 56
/** The New Year line's, on the picture's own dark ground (SPACE): it reads in a light theme too. */
const GOLD = '#f2cd7a'
/** The title's most in a narrow band, in cells: with what of it, two lines or so. */
const TITLE_CELLS = 34

/**
 * The PM's band (T-88, T-92, T-179): its project as a small creature beside two lines of words, with how much of the
 * work is done; 展開 shows it large, with how it has grown and how it is. The person collapses it all with the band's own
 * [-]. Only where the surface draws an Svg, and once the sessions were read; one that draws none has its body in words
 * alone (bodyWords, T-160), and nothing where nothing of it can be read.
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
  const model = paneModel(inputs, 'project')
  const { cosmosInput } = model
  const key = inputs.self.projectKey
  const file = inputs.files[key]
  if (!file) return pass()
  const now = inputs.now
  const growth = growthOf(file.ledger, file.releases, inputs.myAgents.map(a => a.id), file.agentMarks ?? [], now)
  const done = file.ledger.filter(i => i.status === 'done').map(i => ({ code: itemCode(i.id), at: i.closedAt ?? i.updatedAt })).sort((a, b) => a.at - b.at)
  const { evolve, pulse } = await onceOf($, key, growth, now, done)
  const isBig = (await read($, isBandOpen)) === true
  // Between the card's borders and its own room; the narrowest band is narrower than a picture of all in one was.
  const width = Math.min(bandWidth(e.props.bodyColumns), Math.floor(e.props.bodyColumns * 7.2)) - 24
  const isBeside = width >= BESIDE_AT
  const condition = conditionOf(noted, now)
  const { hands, turnSeen } = await readHands($, inputs, model, e.props.isWorking)
  // Resting for the battery it sleeps, whoever still finishes something.
  const isAwake = !condition?.sleep && isAwakeNow(hands)
  // The turn of the year (T-210): the small creature's alone, and its switch is asked on these two days only.
  const newYearNow = isBig ? null : newYearDay(now)
  const newYear = newYearNow && (await isNewYearNowOn($)) ? newYearNow : null
  const greeting = newYear ? newYearLine(newYear, file.ledger) : ''
  const draw = (age: (at: number) => number) =>
    organismBand(cosmosInput, growth, key, file.name || inputs.self!.projectName, isBeside ? BIG_W : width, {
      view: isBig ? 'big' : 'small',
      evolve: evolve && { from: evolve.from, age: age(evolve.at) },
      pulse: pulse && { codes: pulse.codes, age: age(pulse.at) },
      condition,
      isAwake,
      newYear: newYear?.day,
    }).leaf
  // Drawn again only when what it shows changes: the same picture carries on its motions (and a moment playing).
  const plain = draw(() => 0)
  const mark = `${evolve?.at ?? ''}|${pulse?.at ?? ''}|${plain.alt}|${plain.source}`
  if (bandDrawn?.mark !== mark) bandDrawn = { mark, leaf: draw(at => (now - at) / 1000) }
  const leaf = bandDrawn.leaf
  const { Box, Text, Button } = els
  const facts = await readWorkFacts($, now)
  // What the board's 要你處理 holds, so that both say the same.
  const { asks } = workPage($, partsOf($, e), inputs, model, facts)
  const { lead, doing, more, title, what } = bandLines(cosmosInput.items, asks, condition, noted, now, hands)
  const percent = model.hasRatio ? Math.round(model.ratio * 100) : null
  const isRight = e.props.bodyColumns >= RIGHT_AT

  const picture = <Svg key={leaf.key} source={leaf.source} alt={leaf.alt} width={leaf.width} height={leaf.height} isInteractive />
  /** One line: what it is about gives way, what of it is always whole; narrow, the two wrap. */
  const line = (key: string, about: string, of: Said) =>
    isRight ? (
      <Box key={key} flexDirection="row">
        {about && (
          <Box flexShrink={1}>
            <Text size="footnote" wrap="truncate-end">
              {about}
            </Text>
          </Box>
        )}
        {of.text && (
          <Box key={`${key}:what`} flexShrink={about ? 0 : 1}>
            <Text size="footnote" color={of.color} wrap={about ? 'truncate-end' : 'wrap'}>
              {of.text}
            </Text>
          </Box>
        )}
      </Box>
    ) : (
      <Box key={key}>
        <Text size="footnote" wrap="wrap">
          {clipCells(about, TITLE_CELLS)}
          {of.text && <Text color={of.color}>{of.text}</Text>}
        </Text>
      </Box>
    )
  const lines = (
    <Box key="band:lines" flexDirection="column" flexGrow={1} flexShrink={1}>
      <Box key="band:lead">
        <Text weight="semibold" wrap="wrap">
          {lead.map((one, i) => (
            <Text key={`band:lead:${i}`} color={one.color}>
              {one.text}
            </Text>
          ))}
        </Text>
      </Box>
      {doing && line('band:doing', doing.title, doing.what)}
      {(title || what.text) && line('band:what', title, what)}
      {more === 'continue' ? (
        <Box key="band:more" flexDirection="row" marginTop="xs">
          <Button key="band:continue" variant="primary" label={t('band.continue')} onPress={() => continuePm($, turnSeen)} />
        </Box>
      ) : null}
      {greeting ? (
        <Box key="band:new-year" flexDirection="row">
          <Box flexShrink={1} paddingX="xs" backgroundColor={SPACE}>
            <Text size="footnote" color={GOLD} wrap="wrap">
              {greeting}
            </Text>
          </Box>
        </Box>
      ) : null}
    </Box>
  )
  const progress = (
    <Box key="band:done" flexDirection={isRight ? 'column' : 'row'} flexShrink={0} alignItems={isRight ? 'flex-end' : 'center'} columnGap="sm" rowGap="xs">
      <Text tabular>
        <Text weight="semibold">{percent === null ? '—' : `${percent}%`}</Text>
        <Text size="footnote" dimColor>{` ${t('band.done')}`}</Text>
      </Text>
      {isRight && <Svg key="band:bar" source={barSvg(percent ?? 0, FILL.quota.hex, BAR_CELLS)} alt="" width={BAR_W} height={6} />}
      <Button key="band:toggle" plain dimColor label={`${t(isBig ? 'band.close' : 'band.open')} ${isBig ? '▴' : '▾'}`} onPress={() => update($, isBandOpen, () => !isBig)} />
    </Box>
  )
  const head = (
    <Box key="band:head" flexDirection={isRight ? 'row' : 'column'} alignItems={isRight ? 'center' : 'stretch'} columnGap="md" rowGap="xs" flexGrow={1} flexShrink={1}>
      {lines}
      {progress}
    </Box>
  )
  const card = (children: unknown) => (
    <Box key="pm:sky" flexDirection="row" alignItems="center" columnGap="md" borderStyle="round" borderDimColor paddingX="sm" paddingY="xs">
      {children as never}
    </Box>
  )
  if (!isBig) return card([picture, head])

  const about = (
    <Box key="band:about" flexDirection="column">
      {bodyRows(cosmosInput, growth, key, condition, isAwake).map(one => (
        <Box key={`band:${one.key}`} flexDirection="row" columnGap="sm">
          <Box width={ROW_NAME} flexShrink={0}>
            <Text size="footnote" dimColor>
              {one.name}
            </Text>
          </Box>
          <Box flexGrow={1} flexShrink={1}>
            <Text size="footnote" color={one.color} wrap="wrap">
              {one.text}
            </Text>
          </Box>
        </Box>
      ))}
    </Box>
  )
  const words = (
    <Box key="band:words" flexDirection="column" rowGap="sm" flexGrow={1} flexShrink={1}>
      {head}
      {about}
    </Box>
  )

  return card(isBeside ? [picture, words] : [
    <Box key="band:stack" flexDirection="column" rowGap="sm" flexGrow={1} flexShrink={1}>
      {head}
      {picture}
      {about}
    </Box>,
  ])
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
