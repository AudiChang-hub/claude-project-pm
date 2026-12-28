// What a press on the board came to, said in one box until the person closes it (T-178). Each says what it is about
// (`topic`): once the same thing has worked, here or by another way (a command, the /config menu, another window), what
// was said of it before is no longer true and goes.

import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Notice } from '../types'

// The engine reads each module's state refs from its own source: these name the same values as the other modules'.
const notice = atom({ plugin: 'project-pm', key: 'notice' } as const, null as Notice | null)

/** Says it on the board, in place of what was said before. */
export async function say($: EngineInterface, topic: string, tone: Notice['tone'], text: string) {
  await update($, notice, () => ({ tone, text, topic }))
}

/** `topic` stands otherwise now: what was said of it goes; anything said of something else stays. */
export async function unsay($: EngineInterface, topic: string) {
  if ((await read($, notice))?.topic === topic) await update($, notice, now => (now?.topic === topic ? null : now))
}

/** The person closed it. */
export async function closeNotice($: EngineInterface) {
  await update($, notice, () => null)
}
