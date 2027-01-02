// Whether a chat's turn runs NOW (T-286): said here once, for the strip, the board, the creature and the button. A
// record that says a turn began (Track.turnStartedAt) is no proof: only a turn that ends in the ordinary way clears it,
// and one cut off with its process leaves it behind. Who may say so, of this chat: the last turn.start or turn.complete
// of this process, and the app's own word since then (`isWorking`, which only the strip is given). Of any other chat, and
// of this one until either is heard: the app's list of chats, as this process was told it.

import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Me, Sessions, Track, TurnNow } from '../types'

// The engine reads each module's state refs from its own source: these name the same values as the other modules'.
const me = atom({ plugin: 'project-pm', key: 'me' } as const, null as Me | null)
const sessions = atom({ plugin: 'project-pm', key: 'sessions' } as const, { list: [], fetchedAt: 0, error: null } as Sessions)
/** The last turn of this chat that began in this process: what the host holds outlives a reload of the mod, and ends with the process. */
const turnNow = atom({ plugin: 'project-pm', key: 'turnNow' } as const, null as TurnNow | null)
/** When this process began, as far as the mod saw; 0 while that is not known (a mod updated in the middle of one). */
const processAt = atom({ plugin: 'project-pm', key: 'processAt' } as const, 0)

/** The app's last word on this chat's turn, and after which start or end it was said: it stands until the next one. */
let appWord: { isWorking: boolean; after: string } | null = null
/** Forgets it (a test's fresh start). */
export function forgetAppWord() {
  appWord = null
}

const markOf = (turn: TurnNow | null) => (turn ? `${turn.id}|${turn.isOn}` : '')
const ownWord = (turn: TurnNow | null) => (appWord && appWord.after === markOf(turn) ? appWord.isWorking : turn?.isOn)

/** A turn of this chat begins, or ends, however it does: Esc and an error end one too. */
export async function noteTurn($: EngineInterface, id: string, isOn: boolean) {
  await update($, turnNow, () => ({ id, isOn }))
}

/** The mod starts: in a process that holds nothing of it yet, or loaded anew in one that does. Asked before anything else is written. */
export async function noteProcess($: EngineInterface) {
  if ((await read($, processAt)) !== 0 || (await read($, me)) !== null || (await read($, sessions)).fetchedAt !== 0) return
  const now = await $.clock.now()
  await update($, processAt, () => now)
}

/** Who is in a turn now, by chat id; `isWorking` is the app's word on this chat, where the caller was given one. */
export async function readTurns($: EngineInterface, isWorking?: boolean): Promise<(id: string | null) => boolean> {
  const turn = await read($, turnNow)
  const self = (await read($, me))?.id ?? null
  const state = await read($, sessions)
  if (isWorking !== undefined) {
    const before = ownWord(turn)
    appWord = { isWorking, after: markOf(turn) }
    // The board is not given the word, and nothing may be written while the strip is drawn: it is drawn again.
    if ((before ?? false) !== isWorking) $.ui.invalidate('ui.render')
  }
  const own = ownWord(turn)

  return id => (id !== null && id === self && own !== undefined ? own : !state.isOld && state.list.some(one => one.id === id && one.isRunning))
}

/**
 * Whether what a chat left running in the background at `at` may still run: what an earlier process began ended with it.
 * Another chat's process may be older than this one: it is, where the chat was heard of since and still names it, as a
 * chat that starts anew clears its own.
 */
export async function readLeft($: EngineInterface): Promise<(track: Track | undefined, at: number) => boolean> {
  const since = await read($, processAt)

  return (track, at) => at >= since || Math.max(track?.turnAt ?? 0, track?.turnStartedAt ?? 0) >= since
}
