// 叫 PM 繼續 (T-286): what the band's button does when there is open work and nobody is at it.

import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Me, ProjectFile, Track } from '../types'
import { getMine, reason } from './actions'
import { conditionOf, quotaOutNow } from './condition'
import { t } from './messages'
import { NO_METER } from './meter'
import { readTurns } from './turns'
import { isStillAsked } from './whodoes'

// The engine reads each module's state refs from its own source: these name the same values as the other modules'.
const me = atom({ plugin: 'project-pm', key: 'me' } as const, null as Me | null)
const projects = atom({ plugin: 'project-pm', key: 'projects' } as const, {} as Record<string, ProjectFile>)
const tracks = atom({ plugin: 'project-pm', key: 'tracks' } as const, {} as Record<string, Track>)
const meter = atom({ plugin: 'project-pm', key: 'meter' } as const, NO_METER)
/** When the person last asked the PM to carry on; 0 for never. */
const continueAt = atom({ plugin: 'project-pm', key: 'continueAt' } as const, 0)

/** A press of 叫 PM 繼續 that is being sent: the next ones do nothing. */
let isContinuing = false
/** Forgets it (a test's fresh start). */
export function forgetContinue() {
  isContinuing = false
}

/** A session's record with when its turns began and ended: this one's own as it stands, else as last read. */
export async function turnsOf($: EngineInterface, id: string | null): Promise<Track | undefined> {
  const own = getMine()

  return own && own.id === id ? own : id ? (await read($, tracks))[id] : undefined
}

/**
 * 叫 PM 繼續 (T-286): one short message that has the PM carry on with the open work, as a turn of this chat when it is
 * the PM, else sent to the PM's. A button drawn a while ago may be pressed once the PM runs, rests or is out of quota:
 * nothing is sent then. Sent, the button is gone until the PM's turn (whodoes.ts isStillAsked); not sent, it comes back.
 * `turnSeen` is the turn the PM's record said when the button was drawn: another one is a turn that began since. The
 * same one still there says nothing: it may have been cut off with its process (turns.ts).
 */
export async function continuePm($: EngineInterface, turnSeen?: number) {
  if (isContinuing) return
  isContinuing = true
  try {
    const self = await read($, me)
    const now = await $.clock.now()
    const usage = await read($, meter)
    if (!self || conditionOf(usage, now)?.sleep || quotaOutNow(usage, now)) return
    const pmId = self.isPm ? self.id : ((await read($, projects))[self.projectKey]?.pmId ?? null)
    if (!pmId) return
    if ((await readTurns($))(pmId)) return
    const own = await turnsOf($, pmId)
    if (own?.turnStartedAt !== undefined && own.turnStartedAt !== turnSeen) return
    if (isStillAsked(await read($, continueAt), Math.max(own?.turnAt ?? 0, own?.turnStartedAt ?? 0), now)) return
    await update($, continueAt, () => now)
    try {
      const text = t('band.continueText')
      if (self.isPm) {
        const entered = await $.prompt.submit({ text })
        if (entered.drop !== undefined) throw new Error(entered.drop)
      } else {
        const sent = await $.session.send({ to: pmId, text })
        if (!sent.isDelivered) throw new Error(sent.reason)
      }
    } catch (err) {
      await update($, continueAt, () => 0)
      $.ui.toast(t('band.continueFailed'))
      $.ui.log(`project-pm: ${reason(err)}`)
    }
  } finally {
    isContinuing = false
  }
}
