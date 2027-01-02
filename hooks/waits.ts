// A PM's agent that waits must not wait its cache away (T-304). What an agent has read is kept for 5 minutes from the start
// of its last request; the request after that pays for all of it again. The engine itself lets no command of an agent hold
// it longer than 3 minutes (the command then runs on in the background), so one wait never costs that. Several in one message
// do: they run one after the other, and two full ones are over 5 minutes. The one that would go over is not started, and the
// agent is told to send it by itself. Nothing that runs is ever shortened, moved or stopped here: on Claude Code 2.1.328 a
// `sleep` whose time is over is killed, on 2.1.358 it is moved to the background (both tried).

/** How long a request's cache lives, and how much of it a step may use up: the rest is for the next request to get there. */
const CACHE_MS = 300_000
const STEP_MS = 285_000
/** How long one command may hold an agent: what its call says, the engine's 2 minutes without it, and 3 at most. */
const DEFAULT_TIMEOUT_MS = 120_000
const MAX_TIMEOUT_MS = 180_000

/** What a call says of itself. */
export type HeldInput = { tool: string; command?: unknown; timeout?: unknown; run_in_background?: unknown }
/** One agent's step: when its request went out, how many of its calls were let run, and whether a wait of it was refused. */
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

export const agentEnded = (agentId: string) => void steps.delete(agentId)

/**
 * Whether this call is not to start: `wait`, a wait that would outlast the cache; `after`, one sent behind such a wait,
 * which must not run before it. Null: it runs. A call that is the first of its message always runs, so none is ever
 * refused twice; and once the cache is gone a wait costs nothing more, so it runs too.
 */
export function heldCall(agentId: string, input: HeldInput, now: number): 'wait' | 'after' | null {
  const step = steps.get(agentId)
  if (!step) return null
  if (step.isHeld) return 'after'
  const spent = now - step.at
  const wait = step.isShort && step.begun > 0 && spent < CACHE_MS ? waitMs(input) : null
  if (wait === null || spent + wait <= STEP_MS) {
    step.begun += 1

    return null
  }
  step.isHeld = true

  return 'wait'
}

/** A command without what it only mentions: here-documents, quoted texts and comments. What `bash -c` is given is run. */
const bare = (command: string) =>
  command
    .replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2(?=\n|$)/g, ' ')
    .replace(/@(['"])\r?\n[\s\S]*?\n\1@/g, ' "" ')
    .replace(/\b(?:ba|z)?sh\s+-\w*c\s+(?:'([^']*)'|"((?:\\.|[^"\\])*)")/g, ' ; $1$2 ; ')
    .replace(/'[^']*'|"(?:\\.|`.|[^"\\`])*"/g, '""')
    .replace(/(^|\s)#[^\n]*/g, '$1')

const UNITS: Record<string, number> = { ms: 1, '': 1000, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }
const START = String.raw`(?:^|[;&|(){}\n]|\b(?:do|then|else|time|command)\s)\s*`
const SLEEP = new RegExp(String.raw`${START}(?:start-)?sleep\b([^;&|(){}\n]*)`, 'gi')
const LOOP = new RegExp(String.raw`${START}(?:until|while|for|foreach|do)\b`, 'i')

/** What the agent is told of the time its message took already. */
export const spentMinutes = (agentId: string, now: number) => Math.max(1, Math.round((now - (steps.get(agentId)?.at ?? now)) / 60_000))

/** How long a command may wait: what its sleeps add up to, or its whole time where that cannot be told. Null: no wait. */
export function waitMs({ tool, command, timeout, run_in_background }: HeldInput): number | null {
  if ((tool !== 'Bash' && tool !== 'PowerShell') || typeof command !== 'string' || run_in_background === true) return null
  const most = Math.min(typeof timeout === 'number' && timeout > 0 ? timeout : DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS)
  const text = bare(command)
  const sleeps = [...text.matchAll(SLEEP)].map(found => found[1]!.trim())
  if (!sleeps.length) return null
  if (LOOP.test(text)) return most
  let sum = 0
  for (const words of sleeps) {
    const isMs = /^-m(?:s|illiseconds)?\b/i.test(words)
    const found = /^(?:-\w+[\s:]+)?(\d*\.?\d+)([smhd]?)(?=\s|$)/i.exec(words)
    if (!found) return most
    sum += Number(found[1]) * UNITS[isMs ? 'ms' : found[2]!.toLowerCase()]!
  }

  return Math.min(sum, most)
}
