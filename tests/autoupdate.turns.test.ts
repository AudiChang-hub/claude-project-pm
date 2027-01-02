// Which turn an automatic update waits for (T-293): one of this chat's that runs, never what one that was cut off with
// its process left in the chat's record. The app's list never has the chat that asks: what this process heard, and when it
// began, is all there is to go by. One line of `SITUATIONS` is one situation as Claude is opened, or as the mod is
// loaded anew in a process that runs. Made-up Acme data only.
import { mock, expect, test as kitTest } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { forgetAppWord } from '../hooks/turns'
import { DIR, HOUR, MINUTE, NOW, OWN_TRACK, START, pass, row, track, updates, world } from './autoupdate.shared'
import type { Row, World } from './autoupdate.shared'
import { BAND_PROPS } from './pm.shared'

const test = (name: string, body: TestBody) => kitTest(`T-293: ${name}`, { timeoutMs: 120_000, options: { language: 'en', newVersionNotice: false, autoUpdate: true } }, body)
const ended = { answer: 'ok', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' } as never
const ME = { id: 'local_pm', title: 'PM', cwd: 'C:\\Users\\dev\\Projects\\Acme Shop' }

type Situation = {
  /** How long before now the record says this chat's turn began; left out: it says none. */
  ago?: number
  /** The app's list of the other chats; null: it answers with an error. */
  app?: Row[] | null
  /** What `$.state` holds since an earlier copy of the mod in this process; left out: the process begins now. */
  kept?: Record<string, unknown>
  /** What the app says of this chat as the strip above its input box is drawn; left out: it is not drawn. */
  isWorking?: boolean
}
/** The mod loaded anew in a process that began an hour ago. */
const reloaded = (turnNow: object | null = null) => ({ me: ME, processAt: NOW - HOUR, ...(turnNow ? { turnNow } : {}) })
/** Updated from a version that kept neither its turns nor when the process began. */
const UPDATED = { me: ME }
const heard = (isOn: boolean, ago: number) => ({ id: 'turn-0', isOn, at: NOW - ago })

/** `held`: for how long nothing is applied; `within`: and by when it is, without an end of the turn. */
const SITUATIONS: [string, Situation, { held: number; within?: number }][] = [
  // Cut off with the process before this one.
  ['cut off seconds before Claude was opened again', { ago: 10_000 }, { held: 0, within: 2 * MINUTE }],
  ['cut off 10 minutes before', { ago: 10 * MINUTE }, { held: 0, within: 2 * MINUTE }],
  ['cut off 20 hours before', { ago: 20 * HOUR }, { held: 0, within: 2 * MINUTE }],
  ['cut off 25 hours before', { ago: 25 * HOUR }, { held: 0, within: 2 * MINUTE }],
  ['cut off, and the app gives no list', { ago: 10 * MINUTE, app: null }, { held: 0, within: 2 * MINUTE }],
  ['cut off, and the mod loaded anew since', { ago: 2 * HOUR, kept: reloaded() }, { held: 0, within: 2 * MINUTE }],
  ['cut off, and the strip says that none runs', { ago: 10 * MINUTE, isWorking: false }, { held: 0, within: 2 * MINUTE }],
  // One that runs is waited for, however long.
  ['the mod loaded anew in the middle of it', { ago: 10 * MINUTE, kept: reloaded(heard(true, 10 * MINUTE)) }, { held: 20 * MINUTE }],
  ['the mod loaded anew in the middle of it, and the app gives no list', { ago: 10 * MINUTE, app: null, kept: reloaded(heard(true, 10 * MINUTE)) }, { held: 20 * MINUTE }],
  ['the mod loaded anew in the middle of one longer than a day', { ago: 25 * HOUR, kept: { ...reloaded(heard(true, 25 * HOUR)), processAt: NOW - 26 * HOUR } }, { held: 20 * MINUTE }],
  ['the mod put in, in the middle of it: the strip says that it runs', { ago: 10 * MINUTE, isWorking: true }, { held: 20 * MINUTE }],
  // Begun in this process by its record, and not heard of.
  ['its start was not heard', { ago: 10 * MINUTE, kept: reloaded() }, { held: 20 * MINUTE }],
  ['its start was not heard, but the end of the one before', { ago: 10 * MINUTE, kept: reloaded(heard(false, 11 * MINUTE)) }, { held: 20 * MINUTE }],
  // Over, though its start stands in the record.
  ['its end was heard, and the record not written', { ago: 10 * MINUTE, kept: reloaded(heard(false, 5 * MINUTE)) }, { held: 0, within: 2 * MINUTE }],
  ['its end was not told, and the strip says that none runs', { ago: 10 * MINUTE, kept: reloaded(heard(true, 10 * MINUTE)), isWorking: false }, { held: 0, within: 2 * MINUTE }],
  // Not known when this process began: a day, as before.
  ['the mod updated in the middle of it from a version without a word of its turns', { ago: 10 * MINUTE, kept: UPDATED }, { held: 20 * MINUTE }],
  ['the same, and a day is over in 5 minutes', { ago: 24 * HOUR - 5 * MINUTE, kept: UPDATED }, { held: 4 * MINUTE, within: 7 * MINUTE }],
  ['the same, begun more than a day ago', { ago: 25 * HOUR, kept: UPDATED }, { held: 0, within: 2 * MINUTE }],
  ['the same, and the strip says that it runs', { ago: 25 * HOUR, kept: UPDATED, isWorking: true }, { held: 20 * MINUTE }],
  // Nobody else holds it up (T-257).
  ['cut off, while another chat of the project is in a turn', { ago: 10 * MINUTE, app: [row('local_a', { isRunning: true })] }, { held: 0, within: 2 * MINUTE }],
  ['none, while another chat of the project is in a turn', { app: [row('local_a', { isRunning: true })] }, { held: 0, within: 2 * MINUTE }],
]

function made(on: any, { ago, app = [row('local_a')], kept = {} }: Situation): World {
  forgetAppWord()
  const w = world(on, { sessions: app ?? [], isAppAway: app === null })
  w.files.set(OWN_TRACK, track('local_pm', ago === undefined ? {} : { turnStartedAt: NOW - ago }))
  w.files.set(`${DIR}/sessions/local_a.json`, track('local_a', { turnStartedAt: NOW - 10 * MINUTE }))
  const written = new Set<string>()
  for (const [key, value] of Object.entries(kept)) {
    on('state.get', { plugin: 'project-pm', key }, async (_$: unknown, e: unknown, next: (e: unknown) => Promise<object>) => {
      const got = await next(e)

      return written.has(key) ? got : { ...got, value: { ...(got as { value: object }).value, value } }
    })
    on('state.set', { plugin: 'project-pm', key }, (_$: unknown, e: unknown, next: (e: unknown) => unknown) => (written.add(key), next(e)))
  }

  return w
}

for (const [name, situation, { held, within }] of SITUATIONS)
  test(`${name}: ${within === undefined ? 'waited for until it ends' : held ? 'waited for, but not for long' : 'not waited for'}`, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = made(on, situation)
    await $.session.start(START)
    if (situation.isWorking !== undefined) {
      const strip = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'AbovePrompt', requestId: 'project-pm', props: { ...BAND_PROPS, isWorking: situation.isWorking } } as never)
      await strip.unmount()
    }
    await pass(clock, held)
    expect(updates(w)).toBe(0)
    if (within !== undefined) await pass(clock, within - held)
    else {
      // It was there to be applied all along: as the turn ends, it is.
      expect(w.curls.length).toBe(1)
      await $.turn.complete(ended)
      await clock.advance(1_000)
    }
    expect([w.curls.length, updates(w)]).toEqual([1, 1])
  })

for (const app of [undefined, null])
  test(`a turn that begins after one that was cut off is waited for${app === null ? ', also where the app gives no list' : ''}`, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = made(on, { ago: 10 * MINUTE, app })
    await $.session.start(START)
    await $.turn.start({ turnId: 'turn-1' } as never)
    await pass(clock, 20 * MINUTE)
    expect([w.curls.length, updates(w)]).toEqual([1, 0])
    await $.turn.complete(ended)
    await clock.advance(1_000)
    expect(updates(w)).toBe(1)
  })

test('the made-up app leaves this chat out of its list, as the real one does', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = made(on, { app: [row('local_pm', { isRunning: true }), row('local_a')] })
  await $.session.start(START)
  await pass(clock, MINUTE)
  // What the mod was told, as it keeps it for its next process.
  const round = JSON.parse(w.files.get(`${DIR}/rounds/local_pm.json`)!) as { sessions: { list: { id: string }[] } }
  expect([w.sessions.length, round.sessions.list.map(one => one.id)]).toEqual([2, ['local_a']])
})
