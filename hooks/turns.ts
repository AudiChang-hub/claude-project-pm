// Whether a chat's turn runs NOW (T-286): said here once, for the strip, the board, the creature and the button. A
// record that says a turn began (Track.turnStartedAt) is no proof: only a turn that ends in the ordinary way clears it,
// and one cut off with its process leaves it behind. Who may say so, of this chat: the last turn.start or turn.complete
// of this process, and the app's own word since then (`isWorking`, which only the strip is given). Of any other chat, and
// of this one until either is heard: the app's list of chats, as this process was told it. Of this chat too the
// app's newest word wins: that list, once it was asked well after the turn's last news and the strip's last word.

import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Me, Session, Sessions, TurnNow } from '../types'
import { BEHIND_MS } from './sessions'

// The engine reads each module's state refs from its own source: these name the same values as the other modules'.
const me = atom({ plugin: 'project-pm', key: 'me' } as const, null as Me | null)
const sessions = atom({ plugin: 'project-pm', key: 'sessions' } as const, { list: [], fetchedAt: 0, error: null } as Sessions)
/** The last turn of this chat that began in this process: what the host holds outlives a reload of the mod, and ends with the process. */
const turnNow = atom({ plugin: 'project-pm', key: 'turnNow' } as const, null as TurnNow | null)
/** When this process began, as far as the mod saw; 0 while that is not known (a mod updated in the middle of one). */
const processAt = atom({ plugin: 'project-pm', key: 'processAt' } as const, 0)

/** The app's last word on this chat's turn, after which start or end it was said, and when: anew each time the strip is drawn. */
let appWord: { isWorking: boolean; after: string; at: number } | null = null
/** When this process last asked the app for the list that `sessions` holds (0: not yet); one that is no news is not written there again. */
let listAskedAt = 0
/** Forgets both (a test's fresh start). */
export function forgetAppWord() {
  appWord = null
  listAskedAt = 0
}
const markOf = (turn: TurnNow | null) => (turn ? `${turn.id}|${turn.isOn}` : '')
const wordOn = (turn: TurnNow | null) => (appWord?.after === markOf(turn) ? appWord : null)

/** A turn of this chat begins, or ends, however it does: Esc and an error end one too. */
export async function noteTurn($: EngineInterface, id: string, isOn: boolean) {
  const at = await $.clock.now()
  await update($, turnNow, () => ({ id, isOn, at }))
}

/** The mod starts: in a process that holds nothing of it yet, or loaded anew in one that does. Asked before anything else is written. */
export async function noteProcess($: EngineInterface) {
  if ((await read($, processAt)) !== 0 || (await read($, me)) !== null || (await read($, sessions)).fetchedAt !== 0) return
  const now = await $.clock.now()
  await update($, processAt, () => now)
}

/**
 * Whether this chat's turn runs, as this process heard of it; undefined where it did not. The app's list is the newer
 * word once it was asked so long after the turn's start (or end) and the strip's word that it tells of no moment before.
 */
function ownNow(turn: TurnNow | null, self: string | null, state: Sessions): boolean | undefined {
  const word = wordOn(turn)
  const own = word ? word.isWorking : turn?.isOn
  const since = Math.max(turn?.at ?? 0, word?.at ?? 0)
  const listed = state.isOld ? undefined : state.list.find(one => one.id === self)

  return own !== undefined && listed && since > 0 && listAskedAt - since >= BEHIND_MS ? listed.isRunning : own
}

/**
 * The app answered with its list of chats, asked for at `at`. Where it says otherwise of this chat than is drawn, both
 * are drawn again: a strip that still stands says its word anew, long before the list would be the newer one.
 */
export async function noteListAsked($: EngineInterface, list: Session[], at: number) {
  const self = (await read($, me))?.id ?? null
  const before = ownNow(await read($, turnNow), self, await read($, sessions))
  listAskedAt = at
  if (before !== undefined && list.some(one => one.id === self && one.isRunning !== before)) $.ui.invalidate('ui.render')
}

/** The app's word on this chat's turn, as the strip is given it: heard whatever is drawn there. */
export async function hearApp($: EngineInterface, isWorking: boolean | undefined) {
  if (isWorking === undefined) return
  const turn = await read($, turnNow)
  const before = ownNow(turn, (await read($, me))?.id ?? null, await read($, sessions))
  appWord = { isWorking, after: markOf(turn), at: await $.clock.now() }
  // The board is not given the word, and nothing may be written while the strip is drawn: it is drawn again.
  if ((before ?? false) !== isWorking) $.ui.invalidate('ui.render')
}

/** Who is in a turn now, by chat id. */
export async function readTurns($: EngineInterface): Promise<(id: string | null) => boolean> {
  const self = (await read($, me))?.id ?? null
  const state = await read($, sessions)
  const own = ownNow(await read($, turnNow), self, state)

  return id => (id !== null && id === self && own !== undefined ? own : !state.isOld && state.list.some(one => one.id === id && one.isRunning))
}

/**
 * Whether what the chat `id` left running in the background at `at` may still run. What an earlier process of this chat
 * began ended with it; whether another chat was closed as well, nobody can tell.
 */
export async function readLeft($: EngineInterface): Promise<(id: string | null, at: number) => boolean> {
  const since = await read($, processAt)
  const self = (await read($, me))?.id ?? null

  return (id, at) => id !== self || at >= since
}
