// Lean agents (T-312). An agent of the ordinary type starts with every connector, browser tool and skill of the chat
// described to it, tens of thousands of tokens that it reads again at each of its steps. Two types of the mod's own carry
// a shell and the file tools alone: `worker` for the PM's ordinary agent, `qa` for the QA agent that only reads. The PM
// goes on naming the ordinary types. The change is made as the agent starts (`agent.spawn`), after the engine has held
// the call to the person's rules for the type it names, and never by what the task says: by the call's fields alone.
// The model an agent runs on is held to its bounds at the same place (T-182).

import type { EngineInterface } from 'claude-code'
import type { AgentRecord, LedgerItem } from '../types'
import { t } from './messages'
import { codeOf, isQaDescription, isSameId } from './qa'

type Lean = 'worker' | 'qa'

/** What each may use; a tool the session does not have (PowerShell, or Glob and Grep) is left out by the engine. */
const READS = ['Bash', 'PowerShell', 'Read', 'Glob', 'Grep']
/** Each type's name as the engine gave it; none until it is registered. */
const names = new Map<Lean, string>()

/**
 * Registers the two types, once a load of the module and in every chat: one that becomes the PM later has them at once.
 * Where the engine cannot, the PM's agents start as they always did.
 */
export async function readyLean($: EngineInterface) {
  try {
    if (!names.has('worker')) names.set('worker', (await $.agent.register({ name: 'worker', description: t('lean.worker'), prompt: t('lean.workerPrompt'), tools: [...READS, 'Edit', 'Write'] })).agent)
    // As Explore, which QA ran as before: no CLAUDE.md, no tool that edits.
    if (!names.has('qa')) names.set('qa', (await $.agent.register({ name: 'qa', description: t('lean.qa'), prompt: t('lean.qaPrompt'), tools: READS, omitClaudeMd: true })).agent)
  } catch (err) {
    $.ui.log(`project-pm: lean agents: ${err instanceof Error ? err.message : String(err)}`)
  }
}

/** The ordinary type each stands in for: a PM that read one of their names on its board and writes it means that one. */
const ORDINARY: Readonly<Record<Lean, string>> = { worker: 'general-purpose', qa: 'Explore' }

/** The PM's call with the ordinary type in place of a lean one it names itself: every rule of a dispatch goes by those. */
export function ordinaryCall(input: Record<string, unknown>): Record<string, unknown> {
  const lean = (['worker', 'qa'] as const).find(one => names.has(one) && names.get(one) === input.subagent_type)

  return lean ? { ...input, subagent_type: ORDINARY[lean] } : input
}

/**
 * One Agent call of the PM while it is under way: what its agent runs as, once that was changed; the level it asked for,
 * once that was, and what held it; and for QA the level of the work it checks.
 */
type Call = { isPlain: boolean; lean?: Lean; type?: string; asked?: string; held?: Held; writer?: Level }
/** The limits of the PM's own choice; a level the account does not have; a main chat of no known level, for QA or not. */
type Held = 'bounds' | 'missing' | 'unknown' | 'unknownQa'
const calls = new Map<string, Call>()

/** The PM's Agent call goes out. One that runs elsewhere (`isolation: "remote"`) keeps its type: the mod's are not there. */
export function callBegan(id: string, input: Record<string, unknown>) {
  if (id) calls.set(id, { isPlain: input.isolation === 'remote' })
}

/**
 * Whether one of the two types is kept from the model: always, but while a call of the PM is under way (the engine asks
 * again as it starts the agent) and when one of their agents is sent a message (`agentId`).
 */
export const isLeanHidden = (e: { agent: string; agentId?: string }): boolean => [...names.values()].includes(e.agent) && e.agentId === undefined && calls.size === 0

/** What `agent.spawn` says of an agent, as far as it matters here. */
type Spawn = { tool_use_id: string; subagentType: string; description: string; provider: { plugin: string; tier: string }; fork?: boolean; isTeammate?: boolean; resume?: unknown }

/**
 * The type an agent of the PM's own call is to run as, or null to leave it. Only Claude Code's own `general-purpose`
 * (the type of a call that names none), and its `Explore` where the description says QA; a type of the person's own by
 * either name stays, and so does every other.
 */
export function leanTypeOf(e: Spawn): string | null {
  const call = calls.get(e.tool_use_id)
  if (!call || call.isPlain || e.fork || e.isTeammate || e.resume || e.provider.plugin !== 'engine') return null
  const lean = e.subagentType === 'general-purpose' ? 'worker' : e.subagentType === 'Explore' && isQaDescription(e.description) ? 'qa' : null
  const type = lean && names.get(lean)
  if (!lean || !type) return null
  call.lean = lean
  call.type = type

  return type
}

/**
 * Whether the engine refused the type this call was changed to (the person turned it off, or it is not there yet): no
 * agent started, and the call is to go out again as the PM wrote it.
 */
export function isLeanRefused(id: string, result: { isError?: boolean; result?: unknown }): boolean {
  const call = calls.get(id)
  const text = typeof result.result === 'string' ? result.result : JSON.stringify(result.result ?? '')
  if (!call?.type || result.isError !== true || !text.includes(call.type)) return false
  calls.set(id, { ...call, isPlain: true, lean: undefined, type: undefined })

  return true
}

/**
 * The call is over: the type its agent runs as, where that is another than the call's, and what the PM is told of one that
 * was changed: what the agent lacks and the way to one that has it, the model it runs on in place of the one asked for
 * (`result` names it), and QA on a weaker one than the work was done on.
 */
export function callEnded(id: string, result?: unknown): { ran: { subagent_type?: string }; line: string | null } {
  const { type, lean, asked, held, writer } = calls.get(id) ?? {}
  calls.delete(id)
  const model = modelOfResult(result)
  const lines = [
    lean ? t(lean === 'qa' ? 'lean.sentQa' : 'lean.sent') : '',
    model && asked && asked !== model ? t('lean.model', { model, asked }) : '',
    // A main chat of no known level has no name to give: the reason says that its model runs.
    held === 'bounds' ? (model && asked !== model ? t('lean.bounds') : '') : held ? t(`lean.${held}`, { asked: asked! }) : '',
    model && writer && isBelow(model, writer) ? t('lean.qaBelow', { model, writer }) : '',
  ].filter(Boolean)

  return { ran: type ? { subagent_type: type } : {}, line: lines.length ? lines.join('\n') : null }
}

// ── The person's word on a model (T-182) ──
// Their last own message, kept apart from the one the guidelines' lock goes by (guidelines.ts promptAfter), which ends
// with every notice and command: this one ends only with their next words, or their next answer to a question.

let word = ''
export const personsWord = () => word
export const heardPerson = (words: string) => void (word = words)

const isNamedIn = (words: string, level: string) => new RegExp(`(?<![a-z])${level}(?![a-z])`, 'i').test(words)
/** What an answer of theirs says: what they chose, and with it the question where that names no level by itself. */
export const answerWords = (question: string, answer: string): string => (LEVELS.some(level => isNamedIn(answer, level)) ? answer : `${question}\n${answer}`)

// ── The model (T-182): the PM names a level in its call, and what it may not choose by itself is held here ──

/** The levels, cheapest first, by the names the Agent tool takes. */
const LEVELS = ['haiku', 'sonnet', 'opus', 'fable'] as const
type Level = (typeof LEVELS)[number]
const isBelow = (one: Level, other: Level) => LEVELS.indexOf(one) < LEVELS.indexOf(other)
const highest = (list: Level[]) => list.reduce((a, b) => (isBelow(a, b) ? b : a))

/** A model's level, by its id or its short name; null for one of no family known here, which is left alone. */
export function levelOf(model: unknown): Level | null {
  const family = typeof model === 'string' ? /haiku|sonnet|opus|fable|mythos/i.exec(model)?.[0].toLowerCase() : undefined

  return family === 'mythos' ? 'fable' : ((family as Level | undefined) ?? null)
}

/** The level an agent runs on, by the answer of the Agent tool that started it. */
export const modelOfResult = (result: unknown): Level | null => levelOf((result as { resolvedModel?: unknown } | undefined)?.resolvedModel)

/** Levels this account turned out not to have, until the next start. */
const missing = new Set<Level>()

/** An agent ended because its model is not there, in the engine's own words (not the agent's): that level is not asked for again. */
export function noteMissingModels(text: string) {
  for (const [, block = ''] of text.matchAll(/<task-notification>([\s\S]*?)<\/task-notification>/g)) {
    const level = levelOf(/issue with the selected model \(([^)]+)\)/.exec(block.replace(/<result>[\s\S]*<\/result>/, ''))?.[1])
    if (level) missing.add(level)
  }
}

/** The level the person set for every agent (Claude Code's own setting), or null. */
async function personsLevel($: EngineInterface): Promise<Level | null> {
  return levelOf(await Promise.resolve($.env.get('CLAUDE_CODE_SUBAGENT_MODEL')).catch(() => null))
}

/**
 * The level the work of the items a QA agent's description names was done on, the highest of them; null unless every one
 * was done by agents whose model is known (a session's is not).
 */
export function writerLevel(description: string, ledger: LedgerItem[], agents: AgentRecord[]): Level | null {
  const found = [...description.matchAll(/\bT-(\d+)/gi)].map(([, n]) => {
    const item = ledger.find(one => one.id === Number(n))
    const owners = [...(item?.formerOwners ?? []), item?.owner].filter(one => one?.trim())
    const wrote = [
      ...owners.map(owner => agents.find(one => isSameId(`agent:${one.id}`, owner))),
      ...agents.filter(one => one.item === Number(n) && one.isolated && !isQaDescription(one.description)),
    ].map(one => levelOf(one?.model))

    return wrote.length && !wrote.includes(null) ? highest(wrote as Level[]) : null
  })

  return found.length && !found.includes(null) ? highest(found as Level[]) : null
}

/**
 * The level an agent is to start on, or null for the engine's choice: the main chat's (`main`), or the one the person set
 * for every agent (`set`), which is then the highest the PM may name. One the person named in words (`isNamed`) stands.
 * QA is never below the work it checks, as far as the main chat's own level reaches; work of an unknown model counts as
 * the main chat's. Where the main chat's level is not known (`main` null) the person's setting is the only bound; with
 * neither, the PM may name the lowest level alone.
 */
export function levelFor({ asked, main, set, isNamed, isQa, writer }: { asked: Level | null; main: Level | null; set: Level | null; isNamed: boolean; isQa: boolean; writer: Level | null }): Level | null {
  const top = set ?? main
  const kept = asked && !missing.has(asked) && (isNamed || (top ? isBelow(asked, top) : asked === LEVELS[0])) ? asked : null
  if (!isQa || !top) return kept
  const bound = main ?? top
  const least = !writer ? top : isBelow(writer, bound) && !missing.has(writer) ? writer : bound
  if (!isBelow(kept ?? top, least)) return kept

  return least === top ? null : least
}

/**
 * What `agent.spawn` is to change of the model of an agent of the PM's own call: nothing, or `model`, undefined for the
 * main chat's. `words` is what the person wrote last; `writer` is asked for QA alone.
 */
export async function modelChange($: EngineInterface, e: Spawn & { model?: string; parentModel: string }, words: string, writer: () => Promise<Level | null>): Promise<{ model?: string }> {
  const call = calls.get(e.tool_use_id)
  const main = levelOf(e.parentModel)
  const asked = levelOf(e.model)
  if (!call || e.fork || e.resume) return {}
  const isQa = isQaDescription(e.description)
  if (!e.model && !isQa) return {}
  const set = await personsLevel($)
  // No level to hold QA to: it runs on the main chat's own model, whatever was asked.
  if (isQa && !main && !set) {
    if (e.model) Object.assign(call, { asked: asked ?? e.model, held: 'unknownQa' })

    return { model: e.parentModel }
  }
  // A model asked for whose level is not known here: nothing to go by.
  if (e.model && !asked) return {}
  const wrote = isQa ? await writer().catch(err => (void $.ui.log(`project-pm: the model of the work: ${String(err)}`), null)) : null
  const isNamed = !!asked && isNamedIn(words, asked)
  const level = levelFor({ asked, main, set, isNamed, isQa, writer: wrote })
  if (asked && asked !== level) Object.assign(call, { asked, held: missing.has(asked) ? 'missing' : main || set ? 'bounds' : 'unknown' })
  if (wrote) call.writer = wrote
  if (level && level === asked) return {}
  // Claude Code starts its own Explore below a main chat on the highest level: there, that one is given by its id.
  if ((level && level === main) || (!level && !set && e.subagentType === 'Explore' && main === 'fable')) return { model: e.parentModel }

  return level ? { model: level } : asked ? { model: undefined } : {}
}

/**
 * What the PM is told as it records that `item` failed its QA: where an agent did the work on a level below what the PM
 * may use, the next round is to go one up. Null for work on the highest, and for a session's.
 */
export async function nextRoundLine($: EngineInterface, item: LedgerItem, agents: AgentRecord[]): Promise<string | null> {
  const owner = item.owner?.trim() || item.formerOwners?.at(-1)
  const was = owner ? levelOf(agents.find(one => isSameId(`agent:${one.id}`, owner))?.model) : null
  const top = (await personsLevel($)) ?? levelOf(await Promise.resolve($.session.model()).catch(() => null))
  if (!was || !top || !isBelow(was, top)) return null
  const next = LEVELS.find(one => isBelow(was, one) && !missing.has(one)) ?? top
  const fields = { code: codeOf(item.id), model: was }

  return isBelow(next, top) ? t('lean.nextRound', { ...fields, next }) : t('lean.nextRoundMain', fields)
}
