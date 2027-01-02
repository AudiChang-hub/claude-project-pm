// A question on a card (T-256): its options as buttons, and what one press of them does. The words come from an agent,
// which may have read a stranger's page, and a press makes them the person's: the card shows all of them, and what is
// sent is those words and a sentence of ours that says what they are. One that nobody said is harmless only goes into
// the message box (core/src/question.ts isRisky). So does every option of a question the PM asks in no card's form
// (T-308): nobody said of those that they are harmless.

import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { AgentRecord, Me, ProjectFile, Track } from '../types'
import { agentName, isAskingPerson, markedAgents, questionOfAgent } from './agents'
import { changeMine, getMine, noteAnswered, reason } from './actions'
import { cellsOf } from './bandwords'
import { answerWords, heardPerson, personsWord } from './lean'
import { t } from './messages'
import { say, unsay } from './notice'
import type { Parts } from './paneparts'
import { clip, itemCode, plainAskedOf, pmQuestion, withoutAsked } from './sessions'
import { isRiskyText, questionText } from '../core/src/question'
import type { Kept, Question } from '../core/src/question'

// The engine reads each module's state refs from its own source: these name the same values as the other modules'.
const me = atom({ plugin: 'project-pm', key: 'me' } as const, null as Me | null)
const projects = atom({ plugin: 'project-pm', key: 'projects' } as const, {} as Record<string, ProjectFile>)
const tracks = atom({ plugin: 'project-pm', key: 'tracks' } as const, {} as Record<string, Track>)
const agents = atom({ plugin: 'project-pm', key: 'agents' } as const, [] as AgentRecord[])
/** What was pressed on each card, by the question as it was drawn: on its way, or not sent. Kept for good once it got there (noteAnswered). */
const presses = atom({ plugin: 'project-pm', key: 'presses' } as const, {} as Record<string, Press>)

export type Press = { label: string; isFailed: boolean }
/**
 * A question with who asks it (an agent, or null for the PM itself) and which one it is, so that an older card answers
 * nothing. `isPlain`: asked in no card's form; `isSaid`: what stands under its buttons is what they say, not what follows.
 */
export type Open = Kept & { agent: AgentRecord | null; drawn: string; isPlain?: boolean; isSaid?: boolean }

const drawnAs = (who: string, at: number, question: Question) => `${who}|${at}|${questionText(question)}`

/** The question an agent waits with, answered already or not. */
export function openOfAgent(one: AgentRecord): Open | null {
  const kept = questionOfAgent(one)

  return kept && { ...kept, agent: one, drawn: drawnAs(one.id, one.endedAt ?? 0, kept.question) }
}

/**
 * The PM's own question (sessions.ts askedOf), its chat at work or not: the same card for as long as it stands, so a board
 * drawn some turns ago, or a press on its way, still counts.
 */
export function openOfPm(track: Track | undefined): Open | null {
  const one = pmQuestion(track)
  if (!one) return null
  if ('card' in one) return { ...one.card, agent: null, drawn: drawnAs('pm', 0, one.card.question) }
  const question = { text: one.plain.text, options: one.plain.options.map(o => ({ label: o.label, follows: o.message ?? o.follows ?? '', isRecommended: !!o.isRecommended })), isRisky: true }

  return { question, answered: null, agent: null, isPlain: true, isSaid: one.plain.options.some(o => o.message), drawn: drawnAs('pm', 0, question) }
}

/** A turn of the PM's asked this anew: what was pressed on the same words before is no answer to it. One on its way is. */
export async function forgetPress($: EngineInterface, asked: Open) {
  if (pressing.has(asked.drawn) || !(asked.drawn in (await read($, presses)))) return
  await update($, presses, ({ [asked.drawn]: _was, ...rest }) => rest)
}

/** What was pressed on the cards, for a board to draw. */
export async function readPresses($: EngineInterface): Promise<Record<string, Press>> {
  return read($, presses)
}

/** What the PM is sent, or the person finds in the message box: our sentence, then the card's words, each on a line of its own. */
export function pressText(one: Open, label: string): string {
  const option = one.question.options.find(o => o.label === label)!
  const who = one.agent ? t('ask.pressedAgent', { name: agentName(one.agent).replace(/\s+/g, ' '), id: one.agent.id }) : t('ask.pressedPm')
  const code = one.agent && one.agent.item !== null ? `${t('ask.pressedItem')}${itemCode(one.agent.item)}` : ''

  // The card's words are put in as they are, never read as a message's own places for a name.
  return [t('ask.pressed', { who }), code, t('ask.pressedQuestion') + one.question.text, t('ask.pressedOption') + label, option.follows && t(one.isSaid ? 'ask.pressedSays' : 'ask.pressedFollows') + option.follows].filter(Boolean).join('\n')
}

/** The same question as it stands now, or null: answered, asked anew, dropped, or passed on since the card was drawn. */
async function stillOpen($: EngineInterface, drawn: Open): Promise<Open | null> {
  const self = await read($, me)
  if (!self?.isPm) return null
  const all = drawn.agent ? markedAgents(await read($, agents), (await read($, projects))[self.projectKey]?.agentMarks) : []
  const one = drawn.agent ? all.find(a => a.id === drawn.agent!.id) : undefined
  const now = drawn.agent ? one && isAskingPerson(one) && openOfAgent(one) : openOfPm(getMine() ?? (self.id ? (await read($, tracks))[self.id] : undefined))

  return now && !now.answered && now.drawn === drawn.drawn ? now : null
}

/** The presses being looked at: a second one of the same card, on any surface, does nothing. */
const pressing = new Set<string>()
/** Forgets them (a test's fresh start). */
export const forgetPressing = () => (pressing.clear(), boxed.clear())
/** Whether a press is on its way to the PM now: that turn is told of it already. */
export const isPressing = () => pressing.size > 0

/** What a press last put into the message box, by its card: another option of the card takes its place there. */
const boxed = new Map<string, string>()

/** Puts a press's words into the message box: in the place of the card's last ones while they stand there unchanged, else beside what is there. */
async function putInBox($: EngineInterface, drawn: string, text: string): Promise<boolean> {
  const last = boxed.get(drawn)
  const there = last === undefined ? '' : await $.prompt.read().then(box => box.text, () => '')
  const isThere = last !== undefined && there.includes(last)
  const isFilled = await $.prompt.fill(isThere ? { text: there.replace(last, () => text), mode: 'replace' } : { text, mode: 'insert' }).then(out => out.isFilled, () => false)
  if (isFilled) boxed.set(drawn, text)

  return isFilled
}

/**
 * One press of an option. Sent once, as a turn of the PM's chat; where the PM is at work it waits for its turn. The card
 * says at once what was answered. Kept with the question once it got there, so not where Claude was closed before: the
 * options are there again then. One that nobody said is harmless goes into the message box, for the person to read and send.
 */
export async function pressOption($: EngineInterface, drawn: Open, label: string) {
  if (pressing.has(drawn.drawn)) return
  pressing.add(drawn.drawn)
  const set = (one: Press | null) =>
    update($, presses, was => {
      const { [drawn.drawn]: _was, ...rest } = was

      return one ? { ...rest, [drawn.drawn]: one } : rest
    })
  try {
    const before = (await read($, presses))[drawn.drawn]
    if (before && !before.isFailed) return
    const now = await stillOpen($, drawn)
    if (!now || !now.question.options.some(one => one.label === label)) return void (await say($, 'answer', 'bad', t('ask.over')))
    await unsay($, 'answer')
    const text = pressText(now, label)
    if (now.question.isRisky) {
      if (!(await putInBox($, now.drawn, text))) await say($, 'answer', 'bad', t('ask.notFilled'))

      return
    }
    await set({ label, isFailed: false })
    // The person's newest word on a model (lean.ts): before it is sent, the turn it enters may start agents at once.
    const said = personsWord()
    heardPerson(answerWords(now.question.text, label))
    try {
      const entered = await $.prompt.submit({ text })
      if (entered.drop !== undefined) throw new Error(entered.drop)
    } catch (err) {
      $.ui.log(`project-pm: ${reason(err)}`)
      heardPerson(said)

      return void (await set({ label, isFailed: true }))
    }
    // It got there: a failure to write that down never brings the options back in this process.
    if (await stillOpen($, drawn)) await noteAnswered($, drawn.agent?.id ?? null, label).catch(err => $.ui.log(`project-pm: ${reason(err)}`))
  } finally {
    pressing.delete(drawn.drawn)
  }
}

/** The person's own message with each card's words in it cut to what they chose and its question: what follows is the asker's. */
export function ownOf(text: string, answers: readonly { open: Open; label: string }[]): string {
  return answers.reduce((now, { open, label }) => now.replace(pressText(open, label), () => answerWords(open.question.text, label)), text.replace(/\r\n/g, '\n'))
}

/** Whether a choice may mean something that cannot be taken back: nobody said so of a question in plain words, so those tell. */
const isHarmful = ({ isPlain, question }: Open) => !isPlain || isRiskyText([question.text, ...question.options.flatMap(one => [one.label, one.follows])].join('\n'))

/** The card's words under its question, and its buttons: nothing of it is cut, however narrow the board. */
export function cardBody($: EngineInterface, { Box, Text, Button, columns }: Parts, one: Open, press: Press | undefined, own: unknown) {
  const answered = one.answered ?? (press && !press.isFailed ? press.label : null)
  const key = one.agent?.id ?? 'pm'
  const words = (name: string, text: string, color?: string) => (
    <Text key={`${name}:${key}`} size="footnote" color={color} dimColor={!color} wrap="wrap">
      {text}
    </Text>
  )
  if (answered !== null)
    return (
      <Box key={`answer:${key}`} flexDirection="column">
        <Text key={`answered:${key}`} color="success" wrap="wrap">
          {t('ask.answered') + answered}
        </Text>
        {words('next', t('ask.answeredNext'))}
      </Box>
    )

  return (
    <Box key={`answer:${key}`} flexDirection="column" rowGap="sm" marginTop="xs">
      {press?.isFailed && words('notSent', t('ask.notSent'), 'warning')}
      {one.question.isRisky && (isHarmful(one) ? words('careful', t('ask.careful'), 'warning') : words('careful', t('ask.toBox')))}
      {one.question.options.map((option, i) => {
        // A button may cut its words: one that could is under them, and says only to choose it.
        const isShort = cellsOf(option.label) + (option.label.match(/[A-ZMWmw]/g)?.length ?? 0) * 0.5 <= Math.min(columns, 60) - 12

        return (
          <Box key={`option:${key}:${i}`} flexDirection="column">
            {!isShort && <Text wrap="wrap">{option.label}</Text>}
            <Box flexDirection="row" flexWrap="wrap" columnGap="sm" alignItems="center">
              <Button key={`choose:${key}:${i}`} variant={option.isRecommended ? 'primary' : 'secondary'} label={isShort ? option.label : t('ask.choose')} onPress={() => pressOption($, one, option.label)} />
              {option.isRecommended && (
                <Text size="footnote" color="success">
                  {t('ask.recommended')}
                </Text>
              )}
            </Box>
            {option.follows && words(`follows:${i}`, option.follows)}
          </Box>
        )
      })}
      <Box flexDirection="row">{own as never}</Box>
    </Box>
  )
}

/** The questions that wait for the person now: the PM's own, and its agents'. */
async function openNow($: EngineInterface): Promise<Open[]> {
  const self = await read($, me)
  if (!self?.isPm) return []
  const waits = markedAgents(await read($, agents), (await read($, projects))[self.projectKey]?.agentMarks).filter(isAskingPerson)

  return [openOfPm(getMine() ?? undefined), ...waits.map(openOfAgent)].filter(one => one !== null && one.answered === null) as Open[]
}

/** The open questions that `text`, the person's own message, answers with a card's words: those a press put into the box. Two options of one answer nothing. */
export async function answersIn($: EngineInterface, text: string): Promise<{ open: Open; label: string }[]> {
  const said = text.replace(/\r\n/g, '\n')

  return (await openNow($)).flatMap(open => {
    const labels = open.question.options.map(one => one.label).filter(label => said.includes(pressText(open, label)))

    return labels.length === 1 ? [{ open, label: labels[0]! }] : []
  })
}

/**
 * One short line each for the PM's turn while its own question or its agents' wait on a card: what the person writes may be
 * the answer, and only the PM can tell. '' with none; `answered` are those this very message answers.
 */
export async function waitingLine($: EngineInterface, answered: readonly string[] = []): Promise<string> {
  if (isPressing()) return ''
  // One in plain words ends with what the person writes next (endsPlainAsk): the PM has nothing to say of it.
  const waits = (await openNow($)).filter(one => !one.isPlain && !answered.includes(one.drawn))
  const own = waits.find(one => !one.agent)
  const names = waits.flatMap(({ agent }) => (agent ? [`${agent.item === null ? '' : `${itemCode(agent.item)} `}${agent.id}`] : []))

  return [own && t('ask.ownLine', { text: clip(own.question.text, 60) }), names.length && t('ask.waitingLine', { names: names.join(', ') })].filter(Boolean).join('\n')
}

/**
 * Whether the person's own message ends what the PM asks in plain words (T-308). Nothing tells an answer from another
 * matter, and asking the PM each time would cost a line of every turn: so each of their messages does, but for one that
 * plainly answers a card instead (`answers`, its words; or the reply the board began for an agent).
 */
export async function endsPlainAsk($: EngineInterface, text: string, answers: readonly Open[]): Promise<boolean> {
  // One behind an open card is not on the board, and ends all the same.
  if (!plainAskedOf(getMine() ?? undefined)) return false
  const isForAgent = (await openNow($)).some(one => one.agent && text.trim().startsWith(t('ask.draft', { name: agentName(one.agent) }).trim()))

  return !isForAgent && (!answers.length || answers.some(one => one.isPlain))
}

/** Whether a ledger call is the PM's word that its own question was answered: agent_done, as for an agent's, with itself as the agent. */
export const isOwnDone = (input: Record<string, unknown>) => input.action === 'agent_done' && typeof input.agent === 'string' && /^\s*(?:agent:)?pm\s*$/i.test(input.agent)

/** The PM's own question is over, by its word: what it is answered. */
export async function endOwn($: EngineInterface): Promise<string> {
  const open = openOfPm(getMine() ?? undefined)
  if (!open) return t('ask.noneOpen')
  await changeMine($, track => (open.isPlain ? { ...track, asked: null } : withoutAsked(track, questionText(open.question))))

  return t('ask.ended')
}
