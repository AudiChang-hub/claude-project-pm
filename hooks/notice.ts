// What a press on the board came to, said in one box until the person closes it (T-178). Each says what it is about
// (`topic`): once the same thing has worked, here or by another way (a command, the /config menu, another window), what
// was said of it before is no longer true and goes. A failure stays until then, whatever else works or fails meanwhile:
// the box shows the latest, and says how many more there are. A new load of the mod (an update, /reload-plugins) starts
// without the failures the one before it said.

import { atom, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Notice, Outcome } from '../types'

// The engine reads each module's state refs from its own source: these name the same values as the other modules'.
const notice = atom({ plugin: 'project-pm', key: 'notice' } as const, null as Notice | null)

/** Whether this copy of the module has put away what the one before it left: the state outlives a reload, this does not. */
let isTakenOver = false
let takingOver: Promise<void> | null = null

const failuresOf = (now: Notice | null): Outcome[] => (now?.tone === 'bad' ? [{ text: now.text, topic: now.topic }, ...(now.others ?? [])] : [])
const successOf = (now: Notice | null): Outcome | undefined => (now?.tone === 'good' ? { text: now.text, topic: now.topic } : now?.done)

/** The options being saved in `/config` whose reload has not come yet (keepNotice). Not the box's alone to say: there may be none, and one said meanwhile is as unresolved. */
const keeping = new Set<string>()

/** The box for `failures`, the latest first, and the last success. */
function boxOf([first, ...others]: Outcome[], done: Outcome | undefined): Notice | null {
  if (!first) return done ? { tone: 'good', ...done } : null

  return { tone: 'bad', ...first, ...(others.length ? { others } : {}), ...(done ? { done } : {}), ...(keeping.size ? { isKept: true } : {}) }
}

/** What an earlier copy left, as this one goes on with it: no failures, unless it was the mod's own saving that reloaded it. */
const leftBy = (now: Notice | null) => (now?.isKept ? boxOf(failuresOf(now), successOf(now)) : boxOf([], successOf(now)))

/** What the board shows. A drawing writes nothing: until this copy has taken over, what goes then is left out here. */
export const shownNotice = (now: Notice | null) => (isTakenOver ? now : leftBy(now))

/** At the start of this copy of the mod, or at the first thing it says, whichever comes first. */
export function takeOverNotice($: EngineInterface): Promise<void> {
  // Once, however many come at once: a second time would take what was said since.
  takingOver ??= update($, notice, leftBy).then(
    () => void (isTakenOver = true),
    err => {
      takingOver = null
      throw err
    },
  )

  return takingOver
}

/** Says it on the board, in place of what was said of the same before; failures of anything else stay. */
export async function say($: EngineInterface, topic: string, tone: Notice['tone'], text: string) {
  await takeOverNotice($)
  await update($, notice, now => {
    const others = failuresOf(now).filter(one => one.topic !== topic)

    return tone === 'bad' ? boxOf([{ text, topic }, ...others], undefined) : boxOf(others, { text, topic })
  })
}

/** `topic` stands otherwise now: what was said of it goes; anything said of something else stays. */
export async function unsay($: EngineInterface, topic: string) {
  await takeOverNotice($)
  await update($, notice, now => {
    const done = successOf(now)

    return boxOf(failuresOf(now).filter(one => one.topic !== topic), done?.topic === topic ? undefined : done)
  })
}

/** The person closed it: what it showed goes. A failure it only counted is shown next. */
export async function closeNotice($: EngineInterface) {
  await takeOverNotice($)
  await update($, notice, now => boxOf(failuresOf(now).slice(1), undefined))
}

/**
 * Around the saving of an option (`name`) in `/config`: the engine loads the mod anew once a row has changed. That is
 * none of the person's reloads, and a failure of something else is as unresolved as before.
 */
export async function keepNotice($: EngineInterface, name: string, isKept: boolean) {
  await takeOverNotice($)
  if (isKept) keeping.add(name)
  else keeping.delete(name)
  await update($, notice, now => boxOf(failuresOf(now), successOf(now)))
}
