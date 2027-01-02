// Which turn an automatic update waits for (T-293): one of this chat's that runs, never what one that was cut off with
// its process left in the chat's record. One line of `SITUATIONS` is one situation as Claude is opened, or as the mod is
// loaded anew in a process that runs. Made-up Acme data only.
import { mock, expect, test as kitTest } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { forgetAppWord } from '../hooks/turns'
import { DIR, HOUR, MINUTE, NOW, OWN_TRACK, START, pass, row, track, updates, world } from './autoupdate.shared'
import type { Row, World } from './autoupdate.shared'

const test = (name: string, body: TestBody) => kitTest(`T-293: ${name}`, { timeoutMs: 120_000, options: { language: 'en', newVersionNotice: false, autoUpdate: true } }, body)
const ended = { answer: 'ok', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' } as never
const pm = (isRunning: boolean): Row => row('local_pm', { isRunning })
const listOf = (rows: Row[]) => rows.map(({ sessionId: id, title, cwd, isRunning, lastActivityAt }) => ({ id, title, cwd, isRunning, lastActivityAt, isPinned: false, hasOpenPr: false }))
const ME = { id: 'local_pm', title: 'PM', cwd: 'C:\\Users\\dev\\Projects\\Acme Shop' }

type Situation = {
  /** How long before now the record says this chat's turn began; left out: it says none. */
  ago?: number
  /** The app's list of chats; null: it answers with an error. */
  app: Row[] | null
  /** Who ran by the round the process before this one kept. */
  lastRound?: Row[]
  /** What `$.state` holds since an earlier copy of the mod in this process. */
  kept?: Record<string, unknown>
}
const SITUATIONS: [string, Situation, { held: number; within?: number }][] = [
  // Cut off with its process, and the app says that nobody is at work: no longer than the first looks take.
  ['cut off 10 minutes before Claude was opened again', { ago: 10 * MINUTE, app: [pm(false)] }, { held: 0, within: 2 * MINUTE }],
  ['cut off 20 hours before', { ago: 20 * HOUR, app: [pm(false)] }, { held: 0, within: 2 * MINUTE }],
  ['cut off 25 hours before', { ago: 25 * HOUR, app: [pm(false)] }, { held: 0, within: 2 * MINUTE }],
  ['cut off, and the last round says that it ran', { ago: 10 * MINUTE, app: [pm(false)], lastRound: [pm(true)] }, { held: 0, within: 2 * MINUTE }],
  ['cut off seconds before: the list may be of a moment before it', { ago: 10_000, app: [pm(false)] }, { held: MINUTE, within: 4 * MINUTE }],
  // The app has not listed its chats: not known, so it waits, but not without end.
  ['cut off, and the app gives no list', { ago: 10 * MINUTE, app: null }, { held: MINUTE, within: 5 * MINUTE }],
  ['cut off, the app gives no list, and the last round says that it ran', { ago: 10 * MINUTE, app: null, lastRound: [pm(true)] }, { held: MINUTE, within: 5 * MINUTE }],
  // One that runs is waited for, however long.
  ['the app says that it runs', { ago: 10 * MINUTE, app: [pm(true)] }, { held: 20 * MINUTE }],
  ['the app says that it runs, for more than a day', { ago: 25 * HOUR, app: [pm(true)] }, { held: 20 * MINUTE }],
  ['the mod loaded anew in the middle of it', { ago: 10 * MINUTE, app: [pm(true)], kept: { turnNow: { id: 'turn-0', isOn: true, at: NOW - 10 * MINUTE }, processAt: NOW - HOUR } }, { held: 20 * MINUTE }],
  ['the mod loaded anew in the middle of it, and the app gives no list', { ago: 10 * MINUTE, app: null, kept: { turnNow: { id: 'turn-0', isOn: true, at: NOW - 10 * MINUTE }, processAt: NOW - HOUR } }, { held: 20 * MINUTE }],
  ['one whose start was not heard, seconds after the end of the one before: its record and the app say so', { ago: 10 * MINUTE, app: [pm(true)], kept: { turnNow: { id: 'turn-0', isOn: false, at: NOW }, processAt: NOW - HOUR } }, { held: 20 * MINUTE }],
  // Only its record tells of it, and nobody can say that it ended: a day, as before.
  ['the mod updated in the middle of it from a version without a word of its turns, and the app gives no list', { ago: 10 * MINUTE, app: null, kept: { me: ME } }, { held: 20 * MINUTE }],
  ['the same, begun more than a day ago', { ago: 25 * HOUR, app: null, kept: { me: ME } }, { held: 0, within: 5 * MINUTE }],
  // Nobody else holds it up (T-257).
  ['cut off, while another chat of the project is in a turn', { ago: 10 * MINUTE, app: [pm(false), row('local_a', { isRunning: true })] }, { held: 0, within: 2 * MINUTE }],
  ['none, while another chat of the project is in a turn', { app: [pm(false), row('local_a', { isRunning: true })] }, { held: 0, within: 2 * MINUTE }],
]

function made(on: any, { ago, app, lastRound, kept = {} }: Situation): World {
  forgetAppWord()
  const w = world(on, { sessions: app ?? [], isAppAway: app === null, isTrackAsIs: true })
  w.files.set(OWN_TRACK, track('local_pm', ago === undefined ? {} : { turnStartedAt: NOW - ago }))
  w.files.set(`${DIR}/sessions/local_a.json`, track('local_a', { turnStartedAt: NOW - 10 * MINUTE }))
  if (lastRound) w.files.set(`${DIR}/rounds/local_pm.json`, JSON.stringify({ sessions: { list: listOf(lastRound), fetchedAt: NOW - 11 * MINUTE, error: null }, lastWords: {}, ciChecks: {}, pushChecks: {} }))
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

for (const app of [[pm(false)], null])
  test(`a turn that begins after one that was cut off is waited for, ${app ? 'whatever the list still says' : 'also where the app gives no list'}`, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = made(on, { ago: 10 * MINUTE, app })
    await $.session.start(START)
    await $.turn.start({ turnId: 'turn-1' } as never)
    if (app) w.sessions = [pm(true)]
    await pass(clock, 20 * MINUTE)
    expect([w.curls.length, updates(w)]).toEqual([1, 0])
    await $.turn.complete(ended)
    await clock.advance(1_000)
    expect(updates(w)).toBe(1)
  })
