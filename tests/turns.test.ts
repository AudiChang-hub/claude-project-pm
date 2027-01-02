// A turn that was cut off is nobody at work, and one that runs is (T-286): the mod started for real, with the strip above
// the PM's input box and the board's list drawn in every order. Made-up Acme data only.
import { expect, mock } from 'claude-code/testing'

import { projectKey } from '../hooks/sessions'
import { setLang, t } from '../hooks/messages'
import { BAND_PROPS, DIR, NOW, PANE_PROPS, PROJECT, PROJECT_FILE, SESSIONS, START, ZH, test, textsOf, track, world } from './pm.shared'
import type { Counts, Files, Pane } from './pm.shared'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const QUIET = SESSIONS.map(one => ({ ...one, isRunning: false }))
const pmChat = (isRunning: boolean, minutes = 10) => ({ sessionId: 'local_pm', title: 'Acme PM', cwd: PROJECT, isArchived: false, isRunning, lastActivityAt: new Date(NOW - minutes * MINUTE).toISOString() })
const round = (list: typeof SESSIONS) => JSON.stringify({ sessions: { list: list.map(({ sessionId: id, title, cwd, isRunning, lastActivityAt }) => ({ id, title, cwd, isRunning, lastActivityAt, isPinned: false, hasOpenPr: false })), fetchedAt: NOW - 11 * MINUTE, error: null }, lastWords: {}, ciChecks: {}, pushChecks: {} })
const ended = (turnId: string, reason = 'answer') => ({ answer: '', durationMs: 1, isAborted: reason === 'aborted', turnId, reason }) as never

type Made = { self?: string; owner?: string | null; tracks?: Record<string, object>; sessions?: typeof SESSIONS; lastRound?: typeof SESSIONS; kept?: Record<string, unknown>; isAppAway?: boolean; isHanging?: boolean }

/** One open item, and the files as the process before this one left them; `kept`: what `$.state` holds since an earlier copy of the mod. */
function made($: any, on: any, { self = 'local_pm', owner = null, tracks = {}, sessions = QUIET, lastRound, kept = {}, isAppAway, isHanging }: Made) {
  setLang('zh-TW')
  const files: Files = new Map()
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [{ id: 2, text: 'Acme cart', owner, status: 'open', note: '', createdAt: NOW - HOUR, updatedAt: NOW - HOUR }], nextId: 3 }))
  for (const [id, more] of Object.entries(tracks)) files.set(`${DIR}/sessions/${id}.json`, JSON.stringify(track(id, { lastAnswer: 'Acme', ...more })))
  if (lastRound) files.set(`${DIR}/rounds/${self}.json`, round(lastRound))
  const clock = mock.clock(on, { now: NOW })
  // The app never lists the chat that asks; the code under test still looks for it there (T-298).
  const counts: Counts = { reads: 0, calls: [], sessions, isAppAway, isSelfListed: true }
  // Another chat than the PM's asks the app for its list only while its board stands open.
  const open: Pane[] = self === 'local_pm' ? [] : [{ id: 'project-pm', title: 'PM', isShown: true, isFocused: false, isPlaced: true }]
  if (isHanging) on('mcp.call', { tool: 'list_sessions' } as never, () => new Promise(() => undefined))
  world(on, self, files, [], () => null, [], open, counts)
  const sent: string[] = []
  on('prompt.submit', (_$: unknown, e: { text: string }) => (sent.push(e.text), { text: e.text }))
  on('turn.start', (_$: unknown, e: { turnId: string }) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  const written = new Set<string>()
  for (const [key, value] of Object.entries(kept)) {
    on('state.get', { plugin: 'project-pm', key }, async (_$: unknown, e: unknown, next: (e: unknown) => Promise<object>) => {
      const got = await next(e)

      return written.has(key) ? got : { ...got, value: { ...(got as { value: object }).value, value } }
    })
    on('state.set', { plugin: 'project-pm', key }, (_$: unknown, e: unknown, next: (e: unknown) => unknown) => (written.add(key), next(e)))
  }
  const mount = (component: string, props: object) => $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component, requestId: 'project-pm', props } as never)
  /** What the strip and the board say of it: `nobody` (with the button, on the strip), `pm`, `doing` or `unsure`. */
  const wordOf = (texts: string[]) => {
    const all = texts.join('|')
    const said = [['pm', t('band.pm')], ['nobody', t('band.stalled', { n: 1 })], ['nobody', t('work.none')], ['doing', t('band.doing', { n: 1 })], ['unsure', t('band.unsure')], ['waits', t('band.ci')]].filter(([, words]) => all.includes(words!)).map(([name]) => name)

    return said.join('+') || 'row'
  }
  const band = async (isWorking = false) => {
    const ui = await mount('AbovePrompt', { ...BAND_PROPS, isWorking })
    const said = `${wordOf(await textsOf(ui))}${(await ui.find({ key: 'band:continue' })) ? ' button' : ''}`
    await ui.unmount()

    return said
  }
  const pane = async () => {
    const ui = await mount('Pane', PANE_PROPS)
    const texts = await textsOf(ui)
    await ui.unmount()

    return wordOf(texts)
  }
  /** Each drawn after the other, as `SBSB` says: the strip, the board, and both again. */
  const drawn = async (order: string, isWorking = false) => {
    const said: string[] = []
    for (const one of order) said.push(one === 'S' ? await band(isWorking) : await pane())

    return said
  }

  return { files, clock, sent, mount, band, pane, drawn, counts }
}
const NOBODY = { S: 'nobody button', B: 'nobody' } as Record<string, string>
const PM = { S: 'pm', B: 'pm' } as Record<string, string>
const all = (order: string, words: Record<string, string>) => [...order].map(one => words[one])

// ── 1: cut off, and Claude opened again ──

for (const [name, ago] of [['10 minutes', 10 * MINUTE], ['20 hours', 20 * HOUR], ['25 hours', 25 * HOUR]] as const)
  for (const order of ['SBSB', 'BSBS', 'BB', 'SS'])
    test(`a turn of the PM's cut off ${name} before Claude was opened again is nobody at work: drawn ${order} (T-286)`, ZH, async ($, on) => {
      const w = made($, on, { tracks: { local_pm: { turnStartedAt: NOW - ago } } })
      await $.session.start(START)
      await w.clock.advance(400)
      expect(await w.drawn(order)).toEqual(all(order, NOBODY))
      await w.clock.advance(5 * MINUTE)
      expect(await w.drawn(order)).toEqual(all(order, NOBODY))
    })

test('the last round of the process before says the chats ran: that is not who is at work now (T-286)', ZH, async ($, on) => {
  const ran = [...SESSIONS.map(one => ({ ...one, isRunning: one.sessionId === 'local_open' })), pmChat(true)]
  const w = made($, on, { owner: 'local_open', lastRound: ran, sessions: [...QUIET, pmChat(false)], tracks: { local_pm: { turnStartedAt: NOW - 10 * MINUTE }, local_open: { turnStartedAt: NOW - 10 * MINUTE } } })
  await $.session.start(START)
  // Until the app was asked again, nothing is claimed either way.
  expect(await w.drawn('BSB')).toEqual(['unsure', 'unsure', 'unsure'].map((word, i) => (i === 1 ? word : 'row')))
  await w.clock.advance(2_000)
  expect(await w.drawn('SB')).toEqual(['nobody button', 'row'])
})

test('the app does not answer after a restart: what the last round said runs is not taken for it (T-286)', ZH, async ($, on) => {
  const w = made($, on, { lastRound: [...SESSIONS, pmChat(true)], isAppAway: true, tracks: { local_pm: { turnStartedAt: NOW - 10 * MINUTE } }, kept: { me: { id: 'local_pm', title: 'Acme PM', cwd: PROJECT, projectKey: projectKey(PROJECT), projectName: 'Acme', projectPath: PROJECT, isPm: true, isScratch: false } } })
  await $.session.start(START)
  await w.clock.advance(MINUTE)
  expect(await w.drawn('BSB')).not.toContain('pm')
})

/** An owner chat ran when Claude was closed, and the app was not heard since. */
const ownerRan = [...SESSIONS.map(one => ({ ...one, isRunning: one.sessionId === 'local_open' })), pmChat(false)]
const running = { id: 'a', description: 'T-2 cart', item: 2, state: 'running', startedAt: NOW - 5 * MINUTE, endedAt: null, result: '', worktree: null, commit: null }

test('the app gives no answer about the chats: an agent that runs is said all the same (T-286)', ZH, async ($, on) => {
  const w = made($, on, { isHanging: true, lastRound: ownerRan, kept: { agents: [running] } })
  await $.session.start(START)
  await w.clock.advance(2_000)
  expect(await w.drawn('SBSB')).toEqual(['doing', 'row', 'doing', 'row'])
  const ui = await w.mount('Pane', PANE_PROPS)
  const said = (await textsOf(ui)).join('|')
  await ui.unmount()
  expect([said.includes(t('band.unsure')), said.includes(t('band.minutes', { m: 5 }))]).toEqual([false, true])
  await w.clock.advance(3 * MINUTE)
  expect(await w.drawn('SB')).toEqual(['doing', 'row'])
})

test('the app gives no answer at all: not known for as long as a round waits for one, then as where it answers with an error (T-286)', ZH, async ($, on) => {
  const w = made($, on, { isHanging: true, lastRound: ownerRan })
  await $.session.start(START)
  await w.clock.advance(2_000)
  expect(await w.drawn('SBS')).toEqual(['unsure', 'unsure', 'unsure'])
  await w.clock.advance(17_000)
  expect(await w.band()).toBe('unsure')
  await w.clock.advance(2_000)
  expect(await w.drawn('SBSB')).toEqual(all('SBSB', NOBODY))
  await w.clock.advance(30 * MINUTE)
  expect(await w.drawn('SBSB')).toEqual(all('SBSB', NOBODY))
})

// ── 2: loaded anew in the middle of a turn ──

for (const order of ['SBSB', 'BSBS'])
  test(`the mod loaded anew in the middle of a turn: the PM is at work until it ends: drawn ${order} (T-286)`, ZH, async ($, on) => {
    const w = made($, on, { tracks: { local_pm: { turnStartedAt: NOW - 10 * MINUTE, background: [{ id: 'b1', label: 'npm test', at: NOW - 5 * MINUTE }] } }, kept: { turnNow: { id: 'one', isOn: true }, processAt: NOW - HOUR } })
    await $.session.start(START)
    await w.clock.advance(400)
    expect(await w.drawn(order, true)).toEqual(all(order, PM))
    await $.turn.complete(ended('one'))
    await w.clock.advance(2 * MINUTE)
    // What it left running goes on: this process is the one that began it.
    expect(await w.drawn(order)).toEqual(all(order, PM))
    await w.clock.advance(45 * MINUTE)
    expect(await w.drawn(order)).toEqual(all(order, NOBODY))
  })

test('updated from a version that kept no word of its turns, in the middle of one: the app says it runs (T-286)', ZH, async ($, on) => {
  const w = made($, on, { tracks: { local_pm: { turnStartedAt: NOW - 10 * MINUTE } }, sessions: [...QUIET, pmChat(true, 0)], kept: { sessions: { list: [], fetchedAt: NOW - MINUTE, error: null } } })
  await $.session.start(START)
  await w.clock.advance(400)
  expect(await w.drawn('BSB', true)).toEqual(['pm', 'pm', 'pm'])
})

test('session.start once more in the middle of a turn changes nothing (T-286)', ZH, async ($, on) => {
  const w = made($, on, {})
  await $.session.start(START)
  await w.clock.advance(400)
  await $.turn.start({ turnId: 'one' } as never)
  await $.session.start(START)
  expect(await w.drawn('BSB', true)).toEqual(['pm', 'pm', 'pm'])
})

// ── 3: how a turn ends ──

for (const reason of ['answer', 'aborted', 'refusal', 'error'])
  for (const order of ['SB', 'BS'])
    test(`a turn that ended (${reason}) is over for the strip and the board, drawn ${order} (T-286)`, ZH, async ($, on) => {
      const w = made($, on, { tracks: { local_pm: { turnStartedAt: NOW - 20 * HOUR } } })
      await $.session.start(START)
      await w.clock.advance(400)
      await $.turn.start({ turnId: 'one' } as never)
      await w.clock.advance(3 * MINUTE)
      expect(await w.drawn(order, true)).toEqual(all(order, PM))
      await $.turn.complete(ended('one', reason))
      // The next one is on its way for a minute.
      expect(await w.drawn(order)).toEqual(all(order, PM))
      await w.clock.advance(61_000)
      expect(await w.drawn(order)).toEqual(all(order, NOBODY))
    })

test('a turn whose end was not told is over once the app says that none runs, for a board that stands open too (T-286)', ZH, async ($, on) => {
  const w = made($, on, {})
  await $.session.start(START)
  await w.clock.advance(400)
  await $.turn.start({ turnId: 'one' } as never)
  const ui = await w.mount('Pane', PANE_PROPS)
  expect((await textsOf(ui)).join('|')).toContain(t('band.pm'))
  await w.clock.advance(2 * MINUTE)
  // For a minute the next turn may be on its way, as after any other.
  expect(await w.drawn('S')).toEqual(['pm'])
  await w.clock.advance(61_000)
  expect(await w.drawn('S')).toEqual(['nobody button'])
  await w.clock.advance(MINUTE)
  expect((await textsOf(ui)).join('|')).not.toContain(t('band.pm'))
  await ui.unmount()
  expect(await w.drawn('BSB')).toEqual(['nobody', 'nobody button', 'nobody'])
  // The next turn is one again, before the app has drawn the strip for it.
  await $.turn.start({ turnId: 'two' } as never)
  expect(await w.drawn('B')).toEqual(['pm'])
})

for (const isOpen of [false, true])
  test(`a turn whose end was not told, ${isOpen ? 'a board that stands open' : 'only the board drawn'}: over once the app's list, asked well after its start, says so (T-286)`, ZH, async ($, on) => {
    const w = made($, on, { sessions: [...QUIET, pmChat(false)] })
    await $.session.start(START)
    await w.clock.advance(2_000)
    await $.turn.start({ turnId: 'one' } as never)
    const ui = isOpen ? await w.mount('Pane', PANE_PROPS) : null
    const board = async () => (ui ? ((await textsOf(ui)).join('|').includes(t('band.pm')) ? 'pm' : 'nobody') : await w.pane())
    // A list asked before the start, or so soon after it that it may answer about a moment before, says nothing.
    for (let i = 0; i < 9; i++) {
      expect(await board()).toBe('pm')
      await w.clock.advance(10_000)
    }
    await w.clock.advance(4 * MINUTE)
    // For a minute after it was last seen the next one may be on its way.
    await board()
    await w.clock.advance(61_000)
    expect([await board(), await board()]).toEqual(['nobody', 'nobody'])
    await ui?.unmount()
    // The next turn is one from its first moment, whatever that list said.
    await $.turn.start({ turnId: 'two' } as never)
    expect(await w.drawn('BB')).toEqual(['pm', 'pm'])
  })

test('a turn that runs is not taken for over while the strip has the app say so, whatever the list says (T-286)', ZH, async ($, on) => {
  const w = made($, on, { sessions: [...QUIET, pmChat(false)] })
  await $.session.start(START)
  await w.clock.advance(2_000)
  await $.turn.start({ turnId: 'one' } as never)
  const strip = await w.mount('AbovePrompt', { ...BAND_PROPS, isWorking: true })
  const board = await w.mount('Pane', PANE_PROPS)
  for (let i = 0; i < 20; i++) {
    await w.clock.advance(30_000)
    expect([(await textsOf(strip)).join('|').includes(t('band.pm')), (await textsOf(board)).join('|').includes(t('band.pm'))]).toEqual([true, true])
  }
  await strip.unmount()
  await board.unmount()
})

for (const [word, isRunning] of [[true, false], [false, true]] as const)
  for (const isOpen of [false, true])
    test(`the strip said ${word ? 'that it runs' : 'that none runs'} and is drawn no more: the app's list, asked well after, is the newer word${isOpen ? ', on a board that stands open too' : ''} (T-286)`, { ...ZH, timeoutMs: 120_000 }, async ($, on) => {
      const w = made($, on, { sessions: [...QUIET, pmChat(isRunning)] })
      await $.session.start(START)
      await w.clock.advance(2_000)
      await $.turn.start({ turnId: 'one' } as never)
      await w.band(word)
      const ui = isOpen ? await w.mount('Pane', PANE_PROPS) : null
      const board = async () => (ui ? ((await textsOf(ui)).join('|').includes(t('band.pm')) ? 'pm' : 'nobody') : await w.pane())
      if (word) expect(await board()).toBe('pm')
      await w.clock.advance(4 * MINUTE)
      await board()
      await w.clock.advance(61_000)
      const is = isRunning ? 'pm' : 'nobody'
      for (let i = 0; i < 5; i++) {
        expect(await board()).toBe(is)
        await w.clock.advance(5 * MINUTE)
      }
      await w.clock.advance(150 * MINUTE)
      expect(await board()).toBe(is)
      // The strip is back: what the app says there now is newer than its list.
      await w.band(word)
      await w.clock.advance(61_000)
      expect(await board()).toBe(word ? 'pm' : 'nobody')
      await ui?.unmount()
    })

for (const props of [{ hasSurvey: true }, { surface: 'terminal' }])
  test(`the app's word is heard where the strip draws something else: ${JSON.stringify(props)} (T-286)`, ZH, async ($, on) => {
    const { surface = 'desktop', ...more } = props as { surface?: string }
    const w = made($, on, { sessions: [...QUIET, pmChat(false)] })
    await $.session.start(START)
    await w.clock.advance(2_000)
    await $.turn.start({ turnId: 'one' } as never)
    await w.band(true)
    await $.turn.complete(ended('one'))
    // The app's word falls a moment after the end was told.
    expect(await w.band(true)).toBe('pm')
    const ui = await $.ui.mount({ plugin: 'project-pm', surface, component: 'AbovePrompt', requestId: 'project-pm', props: { ...BAND_PROPS, isWorking: false, ...more } } as never)
    await ui.unmount()
    await w.clock.advance(61_000)
    expect(await w.drawn('BB')).toEqual(['nobody', 'nobody'])
  })

test('a turn longer than a day is still one (T-286)', { ...ZH, timeoutMs: 120_000 }, async ($, on) => {
  const w = made($, on, { tracks: { local_pm: { turnStartedAt: NOW - 25 * HOUR } }, kept: { turnNow: { id: 'one', isOn: true } } })
  await $.session.start(START)
  await w.clock.advance(400)
  expect(await w.drawn('BSB', true)).toEqual(['pm', 'pm', 'pm'])
})

// ── 4 and 5: other chats ──

for (const [name, isRunning, word] of [['cut off', false, 'nobody'], ['that runs', true, 'pm']] as const)
  test(`a turn ${name} of a PM that is another chat, seen from this one (T-286)`, ZH, async ($, on) => {
    const w = made($, on, { self: 'local_open', sessions: [...QUIET, pmChat(isRunning)], tracks: { local_pm: { turnStartedAt: NOW - 10 * MINUTE } } })
    await $.session.start(START)
    await w.clock.advance(2_000)
    expect(await w.drawn('BB')).toEqual([word, word])
    await w.clock.advance(5 * MINUTE)
    expect(await w.pane()).toBe(word)
  })

for (const owner of ['local_open', null])
  for (const [name, isRunning] of [['cut off', false], ['that runs', true]] as const)
    test(`a turn ${name} of a chat that owns ${owner ? 'the item' : 'nothing'} (T-286)`, ZH, async ($, on) => {
      const sessions = QUIET.map(one => (one.sessionId === 'local_open' ? { ...one, isRunning } : one))
      const w = made($, on, { owner, sessions, tracks: { local_open: { turnStartedAt: NOW - 10 * MINUTE } } })
      await $.session.start(START)
      await w.clock.advance(2_000)
      expect((await w.drawn('BSBS')).filter((_, i) => i % 2)).toEqual(isRunning ? ['doing', 'doing'] : ['nobody button', 'nobody button'])
    })

// ── 6: the button ──

test('after such a restart one press asks the PM once, and nothing is sent by itself (T-286)', ZH, async ($, on) => {
  const w = made($, on, { tracks: { local_pm: { turnStartedAt: NOW - 10 * MINUTE } } })
  await $.session.start(START)
  await w.clock.advance(400)
  await w.drawn('BSB')
  const ui = await w.mount('AbovePrompt', BAND_PROPS)
  expect(w.sent).toEqual([])
  await ui.press({ key: 'band:continue' })
  expect(w.sent).toEqual([t('band.continueText')])
  expect(await ui.find({ key: 'band:continue' })).toBeFalsy()
  await ui.unmount()
  await $.turn.start({ turnId: 'one' } as never)
  expect(await w.drawn('BSB', true)).toEqual(['pm', 'pm', 'pm'])
  await w.clock.advance(5 * MINUTE)
  expect(w.sent.length).toBe(1)
})

// ── 7: what was left running ──

const left = (at: number) => ({ background: [{ id: 'b1', label: 'npm test', at }] })
test('a command the PM left running ended with its process (T-286)', ZH, async ($, on) => {
  const w = made($, on, { tracks: { local_pm: left(NOW - 5 * MINUTE) } })
  await $.session.start(START)
  await w.clock.advance(400)
  expect(await w.drawn('BSBS')).toEqual(all('BSBS', NOBODY))
})
for (const [name, spoke, words] of [['before', {}, ['doing', 'doing']], ['before, and it was heard of since', { turnAt: NOW + MINUTE }, ['doing', 'doing']]] as const)
  test(`a command an owner chat left running ${name} Claude was opened again (T-286)`, ZH, async ($, on) => {
    const w = made($, on, { owner: 'local_open', tracks: { local_open: { ...left(NOW - 5 * MINUTE), ...spoke } } })
    await $.session.start(START)
    await w.clock.advance(3 * MINUTE)
    expect((await w.drawn('BSBS')).filter((_, i) => i % 2)).toEqual([...words])
    // Up to its 45 minutes: nobody can tell whether that chat was closed with this one.
    await w.clock.advance(38 * MINUTE)
    expect(await w.band()).toBe('nobody button')
  })
