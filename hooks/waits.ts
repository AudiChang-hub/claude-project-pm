// The commands a PM's agent sends in one message must not together outlast its cache (T-304). What an agent has read is
// kept for 5 minutes from the start of its last request; the request after that pays for all of it again. The engine lets
// no command of an agent hold it longer than 3 minutes (the command then runs on in the background), so one alone never
// costs that. Several in one message do: they run one after the other, and two full ones are over 5 minutes. The one that
// may go over is not started, and the agent is told to send it by itself. What a command says is never read, only how long
// it may take. Nothing that runs is ever shortened, moved or stopped here: on Claude Code 2.1.328 a `sleep` whose time is
// over is killed, on 2.1.358 it is moved to the background (both tried).

/** How long a request's cache lives, and how much of it a step may use up: the rest is for the next request to get there. */
const CACHE_MS = 300_000
const STEP_MS = 285_000
/**
 * How long one command may hold an agent: what its call says, 3 minutes at most. A call that says nothing gets 2 minutes from
 * the engine and is counted as 1: on 2,604 real messages that kept every re-write away that 2 minutes did, and refused fewer
 * quick commands for nothing (55 messages, not 70).
 */
const UNSAID_MS = 60_000
const MAX_TIMEOUT_MS = 180_000

/** What a call says of itself. */
export type HeldInput = { tool: string; timeout?: unknown; run_in_background?: unknown }
/** One agent's step: when its request went out, how many of its calls were let run, and whether a command of it was refused. */
type Step = { at: number; begun: number; isHeld: boolean; isShort: boolean }
const steps = new Map<string, Step>()

/** An agent's request goes out. Whether its cache is the 5-minute one stays as its last answer said. */
export function stepBegan(agentId: string, at: number) {
  steps.set(agentId, { at, begun: 0, isHeld: false, isShort: steps.get(agentId)?.isShort ?? false })
}

/** What the answer's usage says of its cache; one that wrote nothing says nothing. */
export function stepAnswered(agentId: string, usage: { ephemeral_5m_input_tokens?: number; ephemeral_1h_input_tokens?: number } | null) {
  const step = steps.get(agentId)
  if (!step || !usage) return
  if ((usage.ephemeral_5m_input_tokens ?? 0) > 0) step.isShort = true
  else if ((usage.ephemeral_1h_input_tokens ?? 0) > 0) step.isShort = false
}

/** The agent is done, or its step cannot be followed: none of its calls is refused until its next request. */
export const agentEnded = (agentId: string) => void steps.delete(agentId)

/** How long a call may hold the agent. Null: it does not, as only a command in the foreground does. */
function holdMs({ tool, timeout, run_in_background }: HeldInput): number | null {
  if ((tool !== 'Bash' && tool !== 'PowerShell') || run_in_background === true) return null

  return Math.min(typeof timeout === 'number' && timeout > 0 ? timeout : UNSAID_MS, MAX_TIMEOUT_MS)
}

/**
 * Whether this call is not to start: `late`, a command that may outlast the cache; `after`, any call sent behind such a
 * one, which must not run before it (a read neither: it would show a log or a file as it was before the command). Null: it
 * runs. A call that is the first of its message always runs, so none is ever refused twice; and once the cache is gone a
 * command costs nothing more, so it runs too.
 */
export function heldCall(agentId: string, input: HeldInput, now: number): 'late' | 'after' | null {
  const step = steps.get(agentId)
  if (!step) return null
  if (step.isHeld) return 'after'
  const spent = now - step.at
  const hold = step.isShort && step.begun > 0 && spent < CACHE_MS ? holdMs(input) : null
  if (hold === null || spent + hold <= STEP_MS) {
    step.begun += 1

    return null
  }
  step.isHeld = true

  return 'late'
}

/** What the agent is told of the time its message took already. */
export const spentMinutes = (agentId: string, now: number) => Math.max(1, Math.round((now - (steps.get(agentId)?.at ?? now)) / 60_000))
