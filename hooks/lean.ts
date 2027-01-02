// Lean agents (T-312). An agent of the ordinary type starts with every connector, browser tool and skill of the chat
// described to it, tens of thousands of tokens that it reads again at each of its steps. Two types of the mod's own carry
// a shell and the file tools alone: `worker` for the PM's ordinary agent, `qa` for the QA agent that only reads. The PM
// goes on naming the ordinary types. The change is made as the agent starts (`agent.spawn`), after the engine has held
// the call to the person's rules for the type it names, and never by what the task says: by the call's fields alone.

import type { EngineInterface } from 'claude-code'
import { t } from './messages'
import { isQaDescription } from './qa'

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

/** One Agent call of the PM while it is under way: what its agent runs as, once that was changed. */
type Call = { isPlain: boolean; lean?: Lean; type?: string }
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
  calls.set(id, { isPlain: true })

  return true
}

/**
 * The call is over: the type its agent runs as, where that is another than the call's, and what the PM is told of one that
 * was changed, which is what the agent lacks and the way to one that has it.
 */
export function callEnded(id: string): { ran: { subagent_type?: string }; line: string | null } {
  const { type, lean } = calls.get(id) ?? {}
  calls.delete(id)

  return { ran: type ? { subagent_type: type } : {}, line: lean ? t(lean === 'qa' ? 'lean.sentQa' : 'lean.sent') : null }
}
