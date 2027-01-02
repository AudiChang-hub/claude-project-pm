// What the board says once an update is done (T-285): nothing is left for the person to do. The old program goes on
// working beside the new mod, and the next start of Claude takes up the new one by itself. A window opened anew starts
// with an empty state: only what is on disk and in the mod's store tells it of the update. A first setup is another
// thing: its tools are there only once Claude was quit and opened again, and the row says so.
import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { MESSAGES } from '../hooks/messages'
import { HOUR, KEY, LOG, MINUTE, NOW, OWN_TRACK, START, newerLog, paneOf, pass, row, track, world } from './autoupdate.shared'

const LEFT = 'C:/Users/dev/Projects/Acme Shop/.git/hooks/pre-push.before is your own hook: put it back by hand'
/** The core's log as an update at `at` left it. */
const logAt = (at: number) => JSON.stringify({ ...newerLog, entries: newerLog.entries.map((one: object) => ({ ...one, at })) })
const record = (extra: object) => ({ project: KEY, from: '1.1.0', to: '1.2.0', state: 'applying', at: NOW - HOUR - MINUTE, error: null, lines: [], tries: 1, nextAt: NOW + HOUR, bytes: null, ...extra })

type Ui = Awaited<ReturnType<typeof paneOf>>
const shows = async (ui: Ui, text: string | RegExp) => !!(await ui.find({ type: 'Text', text }))
/** Whether the Work page has setup's row. */
const asksOnWork = async (ui: Ui) => {
  await ui.press({ key: 'tab:work' })
  const has = !!(await ui.find({ key: 'ask:setup-open' }))
  await ui.press({ key: 'tab:settings' })

  return has
}

for (const [lang, words] of [
  ['zh-TW', { reopen: /重新打開 Claude|再打開 Claude|完全結束/, title: '已更新到 v1.2.0', body: '不用做任何事。這個視窗下次打開 Claude 時會換成新版，不急。', button: '知道了', first: '設定好了。請完全結束 Claude 再打開，工具才會出現', toast: /不用做任何事/ }],
  ['en', { reopen: /reopen Claude|Open Claude again|Quit Claude/i, title: 'Updated to v1.2.0', body: 'Nothing to do. This window switches to the new version the next time Claude is opened; no hurry.', button: 'Got it', first: 'All set. Quit Claude completely and open it again to get the tools', toast: /Nothing to do/ }],
] as const) {
  const settings = { options: { language: lang, autoUpdate: true, newVersionNotice: false }, timeoutMs: 30_000 }
  const t = (name: string, body: TestBody, options: object = {}) => test(`T-285 (${lang}): ${name}`, { ...settings, options: { ...settings.options, ...options } }, body)
  /** The card of an update that is done: what it says, its button, no step to take and no row on the Work page. */
  const said = async (ui: Ui) => [await shows(ui, words.title), await shows(ui, words.body), (await ui.find({ key: 'setup:seen' }))?.props.label, await shows(ui, words.reopen), await asksOnWork(ui)]
  const DONE = [true, true, words.button, false, false]

  t('updated by itself in this window: nothing to do, and once seen it does not come back', async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { sessions: [row('local_a')] })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 6 * MINUTE)
    expect(await said(ui)).toEqual(DONE)
    expect(w.toasts.filter(one => words.toast.test(one)).length).toBe(1)
    expect(w.toasts.filter(one => words.reopen.test(one))).toEqual([])
    await ui.press({ key: 'setup:seen' })
    await pass(clock, 12 * MINUTE)
    expect([await shows(ui, words.title), await shows(ui, words.body), await asksOnWork(ui)]).toEqual([false, false, false])
    await ui.unmount()
  })

  t('updated by a press: the same card, and no row', async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    world(on, { sessions: [row('local_a')] })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, MINUTE)
    await ui.press({ key: 'setup:apply' })
    expect(await said(ui)).toEqual(DONE)
    await ui.unmount()
  }, { autoUpdate: false })

  t('Claude was closed while the update was applied; opened again it runs the new version, and asks for nothing', async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { sessions: [row('local_a')] })
    w.files.set(LOG, logAt(NOW - HOUR))
    w.store.set(`autoUpdate:${KEY}`, record({}))
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 6 * MINUTE)
    expect(await said(ui)).toEqual(DONE)
    await ui.unmount()
  })

  t('a version seen before is not said again in a window opened later', async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { sessions: [row('local_a')] })
    w.files.set(LOG, logAt(NOW - HOUR))
    w.store.set(`autoUpdate:${KEY}`, record({}))
    w.store.set(`seenUpdate:${KEY}`, '1.2.0')
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 6 * MINUTE)
    expect([await shows(ui, words.title), await shows(ui, words.body), await asksOnWork(ui)]).toEqual([false, false, false])
    await ui.unmount()
  })

  t('what an earlier update left is said without asking to reopen Claude, until the person has seen it', async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { sessions: [row('local_a')] })
    w.files.set(LOG, logAt(NOW - HOUR))
    w.store.set(`autoUpdate:${KEY}`, record({ state: 'failed', error: 'init', lines: [LEFT] }))
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 6 * MINUTE)
    expect([await shows(ui, /pre-push\.before/), await shows(ui, words.reopen), await asksOnWork(ui)]).toEqual([true, false, false])
    await ui.press({ key: 'setup:seen' })
    await pass(clock, 12 * MINUTE)
    expect(await shows(ui, /pre-push\.before/)).toBe(false)
    expect(w.store.get(`autoUpdate:${KEY}`)).toBe(undefined)
    await ui.unmount()
  })

  t('after a first setup the row says to quit Claude and open it again, and why', async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { sessions: [row('local_a')] })
    w.files.set(LOG, JSON.stringify({ version: '1.2.0', entries: [] }))
    w.core = argv => {
      if (argv.includes('--yes')) w.files.set(LOG, JSON.stringify(newerLog))

      return { exitCode: 0, stdout: JSON.stringify({ changes: [], notes: [], failed: [] }) }
    }
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, MINUTE)
    await ui.press({ key: 'setup:apply' })
    await ui.press({ key: 'tab:work' })
    expect(await shows(ui, words.first)).toBe(true)
    await ui.unmount()
  }, { autoUpdate: false })

  t('after that restart the row and the card of a first setup are gone', async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { sessions: [row('local_a')] })
    w.files.set(LOG, logAt(NOW - HOUR))
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 6 * MINUTE)
    expect([await shows(ui, words.first), await shows(ui, words.reopen), await asksOnWork(ui)]).toEqual([false, false, false])
    await ui.unmount()
  })

  t('compaction that is set already asks for nothing: it and its way back are on the Settings page', async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { sessions: [row('local_a')] })
    w.files.set(LOG, logAt(NOW - HOUR))
    w.files.set(OWN_TRACK, track('local_pm', { autoCompactSet: { path: 'C:/Users/dev/Projects/Acme Shop/.claude/settings.local.json', before: null, at: NOW - MINUTE } }))
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, MINUTE)
    const done = MESSAGES[lang]['context.buttonDone']
    expect([await shows(ui, done), !!(await ui.find({ key: 'autocompact:undo' }))]).toEqual([true, true])
    expect((await ui.find({ key: 'tab:work' }))?.props.label).toBe(MESSAGES[lang]['tab.work'])
    await ui.press({ key: 'tab:work' })
    expect([await shows(ui, done), !!(await ui.find({ key: 'autocompact:undo' }))]).toEqual([false, false])
    await ui.unmount()
  })

  test(`T-285 (${lang}): a computer with no version of Project PM is told what to do instead`, () => {
    expect(MESSAGES[lang]['setup.error.platform']).toMatch(lang === 'en' ? /Use Claude on .*computer/ : /請改在.*電腦/)
  })
}
