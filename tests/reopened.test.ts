// What the board says of an update in a window opened after it, and in one that was open already (T-285). A window opened
// anew starts with an empty state: only what is on disk and in the mod's store tells it of the update.
import { expect, mock, test } from 'claude-code/testing'

import { HOUR, KEY, LOG, MINUTE, NOW, START, newerLog, paneOf, pass, row, world } from './autoupdate.shared'

const LEFT = 'C:/Users/dev/Projects/Acme Shop/.git/hooks/pre-push.before is your own hook: put it back by hand'
/** The core's log as an update at `at` left it. */
const logAt = (at: number) => JSON.stringify({ ...newerLog, entries: newerLog.entries.map((one: object) => ({ ...one, at })) })
const record = (extra: object) => ({ project: KEY, from: '1.1.0', to: '1.2.0', state: 'applying', at: NOW - HOUR - MINUTE, error: null, lines: [], tries: 1, nextAt: NOW + HOUR, bytes: null, ...extra })

for (const [lang, words] of [
  ['zh-TW', { reopen: /重新打開 Claude|再打開 Claude/ }],
  ['en', { reopen: /reopen Claude|Open Claude again/ }],
] as const) {
  const settings = { options: { language: lang, autoUpdate: true }, timeoutMs: 30_000 }

  test(`T-285 (${lang}): Claude was closed while the update was applied; opened again it runs the new version, and asks for nothing`, settings, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { sessions: [row('local_a')] })
    w.files.set(LOG, logAt(NOW - HOUR))
    w.store.set(`autoUpdate:${KEY}`, record({}))
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 6 * MINUTE)
    expect(!!(await ui.find({ type: 'Text', text: words.reopen }))).toBe(false)
    await ui.unmount()
  })

  test(`T-285 (${lang}): what an earlier update left is said without asking to reopen Claude, until the person has seen it`, settings, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { sessions: [row('local_a')] })
    w.files.set(LOG, logAt(NOW - HOUR))
    w.store.set(`autoUpdate:${KEY}`, record({ state: 'failed', error: 'init', lines: [LEFT] }))
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 6 * MINUTE)
    const shows = async (text: string | RegExp) => !!(await ui.find({ type: 'Text', text }))
    expect([await shows(/pre-push\.before/), await shows(words.reopen)]).toEqual([true, false])
    await ui.press({ key: 'setup:seen' })
    await pass(clock, 12 * MINUTE)
    expect(await shows(/pre-push\.before/)).toBe(false)
    await ui.unmount()
  })
}
