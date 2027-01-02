// Automatic updates of the core (T-125, hooks/autoupdate.ts): off by default and then nothing runs; on, an older core's
// project is updated in the background as this chat's turn ends, once, and the person is told or asked. The desktop app, the
// disk, GitHub and the core's program are stood in for from memory; what the program itself does is core/test/update.spec.ts.
// More of these tests are in autoupdate.card.test.ts.
import { expect, mock, test as kitTest } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'
import type { EngineInterface, On } from 'claude-code'

import { isAutoUpdateOn, setAutoUpdate } from '../hooks/autoupdate'
import { sumsByHost } from '../hooks/setup'
import { Sha256 } from '../hooks/sha256'
import { NOW, world, START, paneOf, pass, MINUTE, SUMS_URL, OWN, LOG, newerLog, afterWait, HOUR, KEY, updates, row, OWN_TRACK, track, DIR, olderLog, inTurn, PROGRAM, asBytes } from './autoupdate.shared'
import type { World } from './autoupdate.shared'

for (const lang of ['zh-TW', 'en'] as const) {
  const isEn = lang === 'en'
  // These count the automatic update's own connections: the notice of new versions (T-169), one more a day, is off.
  const test = (name: string, isOn: boolean | undefined, body: TestBody) => kitTest(`T-125 (${lang}): ${name}`, { timeoutMs: 30_000, options: { language: lang, newVersionNotice: false, ...(isOn === undefined ? {} : { autoUpdate: isOn }) } }, body)
  const words = isEn
    ? {
        upgraded: 'Updated by itself to v1.2.0. No hurry. Once the work under way is finished, switch to it:\n1. Quit Claude completely. Closing the window is not enough: on Windows quit from the Claude icon in the system tray, at the bottom right; on a Mac quit from the menu.\n2. Open Claude again and click back into the same chat. Everything in it is still there.',
        done: 'Project PM in Acme Shop updated itself to v1.2.0. No hurry: once the work is finished, quit Claude completely (closing the window is not enough), open it again and click back into the same chat. Everything is still there.',
        failed: 'The automatic update to v1.2.0 didn’t work, for the reason below.',
        checksum: /^The downloaded file doesn’t match the published one/,
        offline: /^Can’t reach GitHub/,
        download: /^The download didn’t finish/,
        waiting: /^The new version is downloaded and checked\. It is applied by itself as soon as this chat ends its turn, with nothing to press/,
        held: /^The new version is downloaded and checked, but it cannot be applied yet, for the reason below/,
        unsure: /^A chat’s record cannot be read \(.+\), so nothing is updated yet$/,
        ask: /^This update stopped to ask you first/,
        stopped: 'This version is not tried again by itself. Press Update below to try once more.',
        again: /^It is tried again in about \d+ h/,
        toastAsk: /needs your OK to update to v1\.2\.0/,
        // The switch says how it stands (T-179), no longer what a press does: off where it can be turned on.
        on: 'Automatic updates: Off',
        off: 'Automatic updates: On',
        what: /every project already set up on this computer.+about 100 MB.+SHA256.+never set up are not touched.+asked first/,
        usage: /^Automatic updates: off\./,
        set: 'Project PM is set up. The core is v1.2.0, and automatic updates are on.',
      }
    : {
        upgraded: '已自動更新到 v1.2.0。不用急，等進行中的工作做完再換成新版：\n1. 完全結束 Claude。只關視窗不算：Windows 從右下角系統匣的 Claude 圖示結束，Mac 從選單結束。\n2. 再打開 Claude，點回同一個對話，紀錄都還在。',
        done: 'Acme Shop 的 Project PM 已自動更新到 v1.2.0。不用急：等工作做完，完全結束 Claude（只關視窗不算）再打開，點回同一個對話就好，紀錄都還在。',
        failed: '自動更新到 v1.2.0 沒有成功，原因如下。',
        checksum: /^下載的檔案和發布時的不一樣/,
        offline: /^連不上 GitHub/,
        download: /^下載沒有完成/,
        waiting: /^新版已下載並核對好。等這個對話做完這一輪，就會自動更新，不用按任何東西/,
        held: /^新版已下載並核對好，但是現在還不能更新，原因寫在下面/,
        unsure: /^有一份對話紀錄讀不到（.+），所以先不更新$/,
        ask: /^這次更新先停下來問你/,
        stopped: '這一版不會再自動嘗試。要再試一次的話，請按下面的「更新」。',
        again: /^大約 \d+ 小時後會自動再試/,
        toastAsk: /要更新到 v1\.2\.0，需要你先同意/,
        on: '自動更新：關',
        off: '自動更新：開',
        what: /每個已經設定好的專案.+約 100 MB.+SHA256.+沒有設定過的專案不會動到.+先問你/,
        usage: /^自動更新：關閉。/,
        set: 'Project PM 已經設定好，核心是 v1.2.0，自動更新已開啟。',
      }

  for (const isOn of [undefined, false]) {
    test(`off (${isOn === undefined ? 'by default' : 'as set'}), nothing is downloaded or run: the card offers Update, as before`, isOn, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const w = world(on)
      await $.session.start(START)
      const ui = await paneOf($)
      await pass(clock, 12 * MINUTE)
      expect([w.curls, w.fetched, w.runs, w.toasts]).toEqual([[], [], [], []])
      expect(await ui.find({ key: 'setup:apply' })).toBeDefined()
      expect(await ui.find({ key: 'setup-auto:0' })).toBeUndefined()
      expect((await ui.find({ key: 'setup:auto' }))?.props.label).toBe(words.on)
      await ui.unmount()
    })
  }

  test('on, an idle project is updated once: downloaded, checked, applied, and the card says the version and to reopen what is open', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on)
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 12 * MINUTE)
    expect(w.fetched[0]).toBe(SUMS_URL)
    expect(w.curls).toEqual([OWN])
    expect(w.runs).toEqual([[OWN, 'update']])
    expect(w.toasts).toEqual([words.done])
    expect(await ui.find({ type: 'Text', text: words.upgraded })).toBeDefined()
    // The download is let go of, and nothing is left to try again.
    expect(w.files.get(OWN)).toBe('')
    expect([...w.store.keys()].filter(key => key.startsWith('autoUpdate'))).toEqual([])
    await ui.unmount()
  })

  test('on, a project already on this version says so and does nothing', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { files: new Map([[LOG, JSON.stringify(newerLog)]]) })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 6 * MINUTE)
    expect([w.curls, w.runs, w.toasts]).toEqual([[], [], []])
    expect(await ui.find({ type: 'Text', text: words.set })).toBeDefined()
    expect((await ui.find({ key: 'setup:auto' }))?.props.label).toBe(words.off)
    await ui.unmount()
  })

  test('on, a file that does not match SHA256SUMS is never run; it is said once, tried again a day later, and given up after three', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { net: 'tampered' })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 6 * MINUTE)
    expect([w.curls.length, w.runs.length, w.toasts.length]).toEqual([1, 0, 1])
    expect(w.files.get(OWN)).toBe('')
    for (const text of [words.failed, words.checksum, words.again]) expect(await ui.find({ type: 'Text', text })).toBeDefined()
    await pass(clock, 12 * MINUTE)
    expect(w.curls.length).toBe(1)
    for (let day = 0; day < 4; day++) await afterWait(w, clock, 24 * HOUR)
    expect([w.curls.length, w.runs.length, w.toasts.length]).toEqual([3, 0, 1])
    expect(await ui.find({ type: 'Text', text: words.stopped })).toBeDefined()
    expect(await ui.find({ key: 'setup:apply' })).toBeDefined()
    await ui.unmount()
  })

  test('on, offline it stays quiet and tries again an hour later', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { net: 'offline' })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 6 * MINUTE)
    expect([w.fetched.length, w.curls.length, w.toasts.length]).toEqual([1, 0, 0])
    expect(await ui.find({ type: 'Text', text: words.offline })).toBeDefined()
    expect((w.store.get(`autoUpdate:${KEY}`) as { tries: number }).tries).toBe(0)
    w.net = 'fine'
    await pass(clock, 6 * MINUTE)
    expect(updates(w)).toBe(0)
    await afterWait(w, clock, HOUR)
    expect(updates(w)).toBe(1)
    await ui.unmount()
  })

  const ended = { answer: 'ok', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' } as never

  test('on, a day of agents, other chats and turns with seconds between them: it is applied as the first turn since ends', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const agents = [{ id: 'a1', description: 'Acme', item: null, type: 'x', isolated: false, state: 'running', startedAt: NOW }]
    const w = world(on, { sessions: [row('local_a', { isRunning: true }), row('local_b', { isRunning: true })] })
    w.files.set(OWN_TRACK, track('local_pm', { agents, background: [{ id: 'b1', label: 'Acme tests', at: NOW }] }))
    w.files.set(`${DIR}/sessions/local_a.json`, track('local_a', { agents }))
    await $.session.start(START)
    await $.turn.start({ turnId: 'turn-0' } as never)
    const ui = await paneOf($)
    // Downloaded meanwhile, once; in the turn nothing is run, and the card says what it waits for.
    await pass(clock, 4 * MINUTE)
    expect([w.curls.length, w.runs.length]).toEqual([1, 0])
    expect(await ui.find({ type: 'Text', text: words.waiting })).toBeDefined()
    await $.turn.complete(ended)
    // The next one begins at once, before anything could be looked at.
    await $.turn.start({ turnId: 'turn-1' } as never)
    await clock.advance(1_000)
    expect([w.curls.length, updates(w), w.toasts]).toEqual([1, 1, [words.done]])
    // The rest of the day: once.
    for (let turn = 2; turn < 6; turn++) {
      await pass(clock, 2 * MINUTE)
      await $.turn.complete(ended)
      await clock.advance(2_000)
      await $.turn.start({ turnId: `turn-${turn}` } as never)
    }
    expect(updates(w)).toBe(1)
    await ui.unmount()
  })

  test('on, a turn that ended while it was still downloaded does not count: it is applied as the one that goes on by then ends', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    let isThere = () => {}
    const w = world(on, { curl: () => new Promise(done => (isThere = () => done('200 '))) })
    await $.session.start(START)
    await $.turn.start({ turnId: 'turn-0' } as never)
    const ui = await paneOf($)
    await pass(clock, 2 * MINUTE)
    await $.turn.complete(ended)
    await $.turn.start({ turnId: 'turn-1' } as never)
    isThere()
    await pass(clock, 6 * MINUTE)
    expect([w.curls.length, updates(w)]).toEqual([1, 0])
    await $.turn.complete(ended)
    await clock.advance(1_000)
    expect(updates(w)).toBe(1)
    await ui.unmount()
  })

  const stands: [string, (w: World) => void, string | RegExp][] = [
    ['a session\'s record cannot be read', w => w.files.set(`${DIR}/sessions/local_a.json`, '{"id":"local_a","ba'), words.unsure],
    ['a record of the core\'s cannot be read', w => w.files.set('C:/home/.project-pm/actors/claude-code%3Aacme2.json', '{ cut off'), words.unsure],
  ]
  for (const [what, make, line] of stands) {
    test(`on, it does not apply where ${what}`, true, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const w = world(on)
      await $.session.start(START)
      // Once the board has its list: a list that never came draws no card.
      const ui = await paneOf($)
      await clock.advance(400)
      make(w)
      await pass(clock, 6 * MINUTE)
      expect(w.runs).toEqual([])
      for (const text of [line, words.held]) expect(await ui.find({ type: 'Text', text })).toBeDefined()
      await ui.unmount()
    })
  }

  for (const [what, make] of [
    ['the app does not say who is at work', w => void (w.isAppAway = true)],
    ['a session\'s last activity is not known', w => void (w.sessions = [row('local_a', { lastActivityAt: '' })])],
  ] as [string, (w: World) => void][]) {
    test(`on, it is applied all the same where ${what}: nobody else is waited for`, true, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const w = world(on)
      await $.session.start(START)
      await clock.advance(400)
      make(w)
      await pass(clock, 6 * MINUTE)
      expect(updates(w)).toBe(1)
    })
  }

  // Once, no words are in it. `seen`: that the call was made at all, so that a name the mod no longer uses shows.
  for (const kind of isEn ? (['fs.exists', 'fs.read', 'fs.write', 'fs.stat', 'fs.list', 'process.run', 'mcp.call', 'store.get', 'store.set', 'session.info', 'ui.toast'] as const) : []) {
    test(`on, ${kind} failing once as the turn ends never leaves it stuck: it is applied, then or at the next try, and once`, true, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      let isArmed = false
      let seen = false
      const shaky = ((name: string, ...rest: unknown[]) => {
        const answer = rest.pop() as (...given: unknown[]) => unknown
        const once = (...given: unknown[]) => {
          if (!isArmed) return answer(...given)
          isArmed = false
          seen = true
          throw new Error('EIO: acme')
        }
        return (on as unknown as (...given: unknown[]) => unknown)(name, ...rest, name === kind ? once : answer)
      }) as unknown as On
      const w = world(shaky)
      await $.session.start(START)
      await $.turn.start({ turnId: 'turn-0' } as never)
      await pass(clock, 4 * MINUTE)
      expect(updates(w)).toBe(0)
      isArmed = true
      await $.turn.complete(ended)
      await $.turn.start({ turnId: 'turn-1' } as never)
      await pass(clock, 6 * MINUTE)
      const record = w.store.get(`autoUpdate:${KEY}`) as { nextAt?: number } | undefined
      if (!updates(w)) {
        // Put off, as the card says: its time comes, and a turn ends.
        expect(record?.nextAt).toBeGreaterThan(NOW)
        w.store.set(`autoUpdate:${KEY}`, { ...record, nextAt: 0 })
        await pass(clock, 4 * MINUTE)
        await $.turn.complete(ended)
        await pass(clock, 2 * MINUTE)
      }
      expect([seen, updates(w)]).toEqual([true, 1])
    })
  }

  test('on, this session\'s own turn counts as work', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on)
    await $.session.start(START)
    const ui = await paneOf($)
    await $.turn.start({ turnId: 'turn-1' } as never)
    await pass(clock, 6 * MINUTE)
    expect(w.runs).toEqual([])
    expect(await ui.find({ type: 'Text', text: words.waiting })).toBeDefined()
    await ui.unmount()
  })

  test('on, a project that was never set up is not set up, nor anything downloaded for it', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    // Without the pane, whose setup card gets the program to list what 設定 would change, as before.
    const w = world(on, { files: new Map([[LOG, JSON.stringify({ version: '1.1.0', entries: [olderLog.entries[0], { ...olderLog.entries[1], project: 'c:/users/dev/projects/acme blog' }] })]]), isPaneAway: true })
    await $.session.start(START)
    await pass(clock, 12 * MINUTE)
    expect([w.curls, w.runs, w.toasts]).toEqual([[], [], []])
  })

  test('on, an update that fails says why once, leaves the older version, and is tried three times in all, a day apart', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { answers: [{ state: 'failed', lines: ['claude mcp list does not show project-pm', 'Every change of this run was put back'] }] })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 12 * MINUTE)
    expect([updates(w), w.toasts.length]).toEqual([1, 1])
    for (const text of [words.failed, 'claude mcp list does not show project-pm', 'Every change of this run was put back', words.again]) expect(await ui.find({ type: 'Text', text })).toBeDefined()
    expect(JSON.parse(w.files.get(LOG)!)).toEqual(olderLog)
    for (let day = 0; day < 5; day++) await afterWait(w, clock, 24 * HOUR)
    expect([updates(w), w.toasts.length, w.curls.length]).toEqual([3, 1, 1])
    expect(await ui.find({ type: 'Text', text: words.stopped })).toBeDefined()
    // The person's own press still works.
    expect(await ui.find({ key: 'setup:apply' })).toBeDefined()
    await ui.unmount()
  })

  test('on, one cut off midway is not started again right after', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const record = { project: KEY, from: '1.1.0', to: '1.2.0', state: 'applying', at: NOW - 20 * MINUTE, error: null, lines: [], tries: 1, nextAt: NOW + 23 * HOUR, bytes: null }
    const w = world(on, { store: new Map([[`autoUpdate:${KEY}`, record]]) })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 12 * MINUTE)
    expect([w.curls, w.runs]).toEqual([[], []])
    expect(await ui.find({ type: 'Text', text: words.failed })).toBeDefined()
    await ui.unmount()
  })

  test('on, where the person has to agree first it asks on the card, by name, and changes nothing until Update is pressed', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { answers: [{ state: 'ask', lines: ['Add hooks to settings.json (not agreed to)'] }] })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 12 * MINUTE)
    expect([updates(w), w.toasts.length]).toEqual([1, 1])
    expect(w.toasts[0]).toMatch(words.toastAsk)
    expect(await ui.find({ type: 'Text', text: words.ask })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: 'Add hooks to settings.json (not agreed to)' })).toBeDefined()
    // The same answer a day later is no news.
    await afterWait(w, clock, 24 * HOUR)
    expect([updates(w), w.toasts.length]).toEqual([2, 1])
    w.answers = [{ state: 'ask', lines: ['Add hooks to settings.json (not agreed to)'] }, { state: 'updated' }]
    await ui.press({ key: 'setup:apply' })
    expect(w.runs.at(-1)!.slice(1)).toEqual(['init', '--yes', '--json'])
    await ui.unmount()
  })

  test('on, a core that says it cannot be done now holds it up without counting as a try', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { answers: [{ state: 'busy', lines: ['Acme terminal is at work'] }, { state: 'busy', lines: ['Acme terminal is at work'] }, { state: 'updated' }] })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, MINUTE)
    expect(await ui.find({ type: 'Text', text: 'Acme terminal is at work' })).toBeDefined()
    expect(w.store.has(`autoUpdate:${KEY}`)).toBe(false)
    await pass(clock, 6 * MINUTE)
    expect([updates(w), w.toasts]).toEqual([3, [words.done]])
    await ui.unmount()
  })

  test('on, another window that did it, or is at it, leaves nothing to do here: the card follows', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { store: new Map([['autoUpdateLease', { by: 'local_other', until: NOW + 10 * MINUTE }]]) })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 6 * MINUTE)
    expect([w.curls, w.runs]).toEqual([[], []])
    expect(await ui.find({ key: 'setup:apply' })).toBeDefined()
    w.files.set(LOG, JSON.stringify(newerLog))
    await pass(clock, 6 * MINUTE)
    expect([w.curls, w.runs, w.toasts]).toEqual([[], [], []])
    expect(await ui.find({ type: 'Text', text: words.upgraded })).toBeDefined()
    await ui.unmount()
  })

  // ── What acceptance found (T-125) ──

  const shown = async (ui: Awaited<ReturnType<typeof paneOf>>, text: string | RegExp) => !!(await ui.find({ type: 'Text', text }))

  for (const answer of [{ state: 'ask', lines: ['Acme: the MCP server was changed'] }, { state: 'failed', lines: ['Acme: put back'] }]) {
    test(`on, a card the person hid is there again when a toast points to it (${answer.state})`, true, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const w = world(on, { answers: [answer], sessions: inTurn() })
      await $.session.start(START)
      const ui = await paneOf($)
      await pass(clock, MINUTE)
      await ui.press({ key: 'setup:hide' })
      await pass(clock, MINUTE)
      // Hidden, it stays so while there is nothing to say.
      expect([await ui.find({ key: 'setup:apply' }), w.toasts]).toEqual([undefined, []])
      w.sessions = [row('local_a')]
      await pass(clock, MINUTE)
      expect(w.toasts.length).toBe(1)
      expect(await shown(ui, answer.lines[0]!)).toBe(true)
      expect(await ui.find({ key: 'setup:apply' })).toBeDefined()
      // Hidden again, the same answer a day later is no news and leaves it so.
      await ui.press({ key: 'setup:hide' })
      await afterWait(w, clock, 24 * HOUR)
      expect([updates(w), w.toasts.length, await ui.find({ key: 'setup:apply' })]).toEqual([2, 1, undefined])
      await ui.unmount()
    })
  }

  test('on, setup removed while an update was under way is not said to be a failed update', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, {
      core: () => {
        w.files.set(LOG, JSON.stringify({ ...olderLog, entries: [] }))

        return { exitCode: 0, stdout: JSON.stringify({ state: 'notSetUp', from: null, version: '1.2.0', lines: [], notes: [] }) }
      },
    })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 12 * MINUTE)
    expect([updates(w), w.toasts, w.files.get(OWN)]).toEqual([1, [], ''])
    expect([await shown(ui, words.failed), [...w.store.keys()].filter(key => key.startsWith('autoUpdate'))]).toEqual([false, []])
    await ui.unmount()
  })

  const NOTE = 'Acme: the check line of pre-push was changed, so it was not touched'
  test('on, what the core has to say beside the update is on the card, and the toast says to look', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { answers: [{ state: 'updated', notes: [NOTE] }] })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 6 * MINUTE)
    expect(w.toasts.length).toBe(1)
    expect(w.toasts[0]).toMatch(isEn ? /to v1\.2\.0, and there is something to look at on the board’s Settings page/ : /到 v1\.2\.0，有些地方要你看一下，寫在看板的「設定」頁/)
    expect(await shown(ui, words.upgraded)).toBe(true)
    expect(await shown(ui, `${isEn ? 'Good to know:' : '要注意：'}\n${NOTE}`)).toBe(true)
    await ui.unmount()
  })

  for (const state of ['ask', 'failed']) {
    test(`on, what the core has to say beside it is on the card too where it is not applied (${state})`, true, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      world(on, { answers: [{ state, lines: ['Acme: why'], notes: [NOTE] }] })
      await $.session.start(START)
      const ui = await paneOf($)
      await pass(clock, 6 * MINUTE)
      for (const text of ['Acme: why', isEn ? 'Good to know:' : '要注意：', NOTE]) expect(await shown(ui, text)).toBe(true)
      await ui.unmount()
    })
  }

  const downloadBy = (id: string, version = '1.2.0') => OWN.replace('local_pm', id).replace('1.2.0', version)
  const checkedAs = (file: string) => ({ [file]: { size: PROGRAM.length, mtimeMs: 1, sha: new Sha256().update(asBytes(PROGRAM)).hex() } })

  test('on, a download another window left after a question or a failure is used again, not made anew', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const theirs = downloadBy('local_gone')
    const w = world(on, { files: new Map([[theirs, PROGRAM]]), store: new Map([['coreChecked', checkedAs(theirs)]]), answers: [{ state: 'ask', lines: ['Acme'] }, { state: 'updated' }] })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 6 * MINUTE)
    expect([w.curls, w.runs]).toEqual([[], [[theirs, 'update']]])
    expect(w.files.get(theirs)).toBe(PROGRAM)
    await afterWait(w, clock, 24 * HOUR)
    expect([w.curls, updates(w)]).toEqual([[], 2])
    // Of no more use then: the window that made it is gone.
    await pass(clock, 6 * MINUTE)
    expect(w.files.get(theirs)).toBe('')
    await ui.unmount()
  })

  test('on, a download is emptied once it is of no use: used up, given up on, or left behind; never one that is still coming', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const [older, coming] = [downloadBy('local_gone', '1.1.0'), downloadBy('local_other')]
    const w = world(on, { files: new Map([[older, PROGRAM], [coming, 'MZ half of it']]), answers: [{ state: 'failed', lines: ['Acme'] }] })
    w.mtimes.set(coming, NOW)
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 6 * MINUTE)
    expect([w.files.get(older), w.files.get(coming), w.files.get(OWN)]).toEqual(['', 'MZ half of it', PROGRAM])
    for (let day = 0; day < 3; day++) await afterWait(w, clock, 24 * HOUR)
    expect([updates(w), w.curls, w.files.get(OWN), w.files.get(coming)]).toEqual([3, [OWN], '', 'MZ half of it'])
    await ui.unmount()
  })

  for (const [what, text] of [['names no session', '{}'], ['has no list of steps', '{"id":"local_a"}']] as const) {
    test(`on, a session whose record ${what} counts as at work`, true, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const w = world(on)
      w.files.set(`${DIR}/sessions/local_a.json`, text)
      await $.session.start(START)
      const ui = await paneOf($)
      await pass(clock, 6 * MINUTE)
      expect(w.runs).toEqual([])
      expect(await shown(ui, words.unsure)).toBe(true)
      await ui.unmount()
    })
  }

  for (const when of ['before the download', 'during the download', 'while it waits'] as const) {
    test(`turned off in another window ${when}, this one starts nothing more, and its card says it is off`, true, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const w = world(on, {
        option: when !== 'before the download',
        sessions: inTurn(),
        curl: async () => {
          if (when === 'during the download' && w.curls.length === 1) w.option = false

          return '200 '
        },
      })
      await $.session.start(START)
      const ui = await paneOf($)
      await pass(clock, MINUTE)
      w.option = false
      w.sessions = [row('local_a')]
      await pass(clock, 6 * MINUTE)
      expect([w.curls.length, w.runs, w.toasts]).toEqual([when === 'before the download' ? 0 : 1, [], []])
      expect(w.files.get(OWN) ?? '').toBe('')
      expect((await ui.find({ key: 'setup:auto' }))?.props.label).toBe(words.on)
      expect(await ui.find({ key: 'setup-auto:0' })).toBeUndefined()
      // On again there: it goes on here too.
      w.option = true
      await pass(clock, 6 * MINUTE)
      expect(updates(w)).toBe(1)
      await ui.unmount()
    })
  }

  // ── What the acceptance of T-257 found ──

  const passing = isEn ? /^The new version is downloaded and checked, but .+ Once that is over, it is applied by itself, with nothing to press\.$/ : /^新版已下載並核對好，但是.+等它結束後就會自動更新，不用按任何東西。$/
  const seenTo = isEn ? /Once that is seen to/ : /處理好之後/
  const otherWindow = isEn ? /^Another window is setting up, updating or removing Project PM right now, so nothing was touched\.$/ : /^另一個視窗正在設定、更新或移除 Project PM，這次先不動任何東西。$/
  const isOnCard = async (ui: Awaited<ReturnType<typeof paneOf>>, text: string | RegExp) => !!(await ui.find({ type: 'Text', text }))
  /** The core says that it cannot do it now, by what ends by itself. */
  const isLater = (lines: string[], notes: string[]) => (argv: string[]) => ({ exitCode: 0, stdout: argv[0] === 'update' ? JSON.stringify({ state: 'busy', lines, notes, isLocked: true }) : '' })

  for (const how of ['in another window', 'here']) {
    test(`T-257: off ${how} and on again in a later turn, it waits for that turn to end, as its card says`, true, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const w = world(on, { option: true, sessions: inTurn() })
      await $.session.start(START)
      const ui = await paneOf($)
      const turn = async (isOn: boolean) => (how === 'here' ? void (await $.command.run({ command: 'pm', args: `auto-update ${isOn ? 'on' : 'off'}` } as never)) : void (w.option = isOn))
      await pass(clock, MINUTE)
      await turn(false)
      await $.turn.complete(ended)
      await pass(clock, MINUTE)
      await turn(true)
      await pass(clock, 12 * MINUTE)
      expect([updates(w), await isOnCard(ui, words.waiting)]).toEqual([0, true])
      w.sessions = [row('local_a')]
      await $.turn.complete(ended)
      await pass(clock, MINUTE)
      expect(updates(w)).toBe(1)
      await ui.unmount()
    })
  }

  test('T-257: a push that holds the core up is no try and no news: every few minutes for an hour, then once an hour', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { option: true, core: isLater(['Acme: a push is running'], ['Acme: wait for it']) })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 4 * MINUTE)
    expect(updates(w)).toBe(2)
    expect([await isOnCard(ui, passing), await isOnCard(ui, 'Acme: a push is running'), await isOnCard(ui, 'Acme: wait for it'), await isOnCard(ui, seenTo), w.toasts]).toEqual([true, true, true, false, []])
    await pass(clock, HOUR)
    const inFirstHour = updates(w)
    await pass(clock, 6 * HOUR)
    const later = updates(w) - inFirstHour
    expect([inFirstHour >= 10 && inFirstHour <= 15, later >= 4 && later <= 6, w.toasts]).toEqual([true, true, []])
    w.core = undefined
    await pass(clock, HOUR + 6 * MINUTE)
    expect([updates(w) - inFirstHour - later, w.toasts.length]).toEqual([1, 1])
    await ui.unmount()
  })

  test('T-257: another window at the setup is waited for, and nobody is told to press or to see to it', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { option: true, core: isLater(['Acme: wait, then try again'], []) })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 2 * MINUTE)
    expect([await isOnCard(ui, passing), await isOnCard(ui, otherWindow), await isOnCard(ui, 'Acme: wait, then try again'), await isOnCard(ui, seenTo)]).toEqual([true, true, false, false])
    await ui.unmount()
  })

  test('T-257: a program changed while the last look before it runs goes on is not run', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { option: true, sessions: inTurn() })
    await $.session.start(START)
    await pass(clock, MINUTE)
    expect(w.files.get(OWN)).toBe(PROGRAM)
    // Changed as the list of chats is asked for, which is after the program was looked for and before it is run.
    w.onList = () => void w.files.set(OWN, `X${PROGRAM.slice(1)}`)
    w.sessions = [row('local_a')]
    await $.turn.complete(ended)
    await pass(clock, MINUTE)
    expect([updates(w), w.files.get(OWN) === PROGRAM]).toEqual([0, false])
  })

  test('T-174: turned off in another window as the download begins: it is not gone on with', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w: World = world(on, {
      option: true,
      curl: async url => {
        if (url.includes('githubusercontent')) return '200 '
        if (w.curls.length === 1) w.option = false

        return '302 https://release-assets.githubusercontent.com/acme?sig=demo'
      },
    })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 6 * MINUTE)
    expect([w.curls.length, w.runs, w.toasts]).toEqual([1, [], []])
    expect(await ui.find({ key: 'setup-auto:0' })).toBeUndefined()
    // On again there: it gets it after all.
    w.option = true
    await pass(clock, 6 * MINUTE)
    expect([w.curls.length, updates(w)]).toEqual([3, 1])
    await ui.unmount()
  })

  test('turned off here, the download goes, but not while the core is at an update that may be running it', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { answers: [{ state: 'ask', lines: ['Acme'] }] })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, MINUTE)
    w.files.set(`${LOG}.lock`, '4242 0a1b2c')
    await ui.press({ key: 'setup:auto' })
    expect(w.files.get(OWN)).toBe(PROGRAM)
    w.files.delete(`${LOG}.lock`)
    await $.command.run({ command: 'pm', args: 'auto-update off' } as never)
    expect(w.files.get(OWN)).toBe('')
    await ui.unmount()
  })

  test('the card turns it on after saying what it does, and off again with one press; /pm auto-update does the same', undefined, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on)
    await $.session.start(START)
    const ui = await paneOf($)
    await clock.advance(1000)
    await ui.press({ key: 'setup:auto' })
    expect(w.saved).toEqual([])
    expect(await ui.find({ type: 'Text', text: words.what })).toBeDefined()
    await ui.press({ key: 'setup:auto-no' })
    expect(w.saved).toEqual([])
    await ui.press({ key: 'setup:auto' })
    await ui.press({ key: 'setup:auto-yes' })
    expect(w.saved).toEqual([{ key: 'project-pm.autoUpdate', value: true }])
    expect((await ui.find({ key: 'setup:auto' }))?.props.label).toBe(words.off)
    await ui.press({ key: 'setup:auto' })
    expect(w.saved.at(-1)).toEqual({ key: 'project-pm.autoUpdate', value: false })
    const pm = async (args: string) => String(((await $.command.run({ command: 'pm', args } as never)) as { text?: unknown }).text)
    expect(await pm('auto-update')).toMatch(words.usage)
    await pm('auto-update on')
    expect(w.saved.at(-1)).toEqual({ key: 'project-pm.autoUpdate', value: true })
    await pm('auto-update off')
    expect(w.saved.at(-1)).toEqual({ key: 'project-pm.autoUpdate', value: false })
    w.isConfigShut = true
    expect(await pm('auto-update on')).toMatch(/the settings file is read only/)
    await pass(clock, 6 * MINUTE)
    expect([w.curls, w.runs]).toEqual([[], []])
    await ui.unmount()
  })
}

for (const [where, to, isTaken] of [['GitHub’s own file host', 'https://release-assets.githubusercontent.com/acme-sums?sig=demo', true], ['anywhere else', 'https://downloads.acme.example/SHA256SUMS', false], ['GitHub without https', 'http://github.com/acme/SHA256SUMS', false]] as const)
  kitTest(`T-174: the list of checksums redirected to ${where} is ${isTaken ? 'taken' : 'not asked for there'}`, async () => {
    const asked: string[] = []
    // As the engine does it: followed by itself, wherever to, unless it is asked not to. Claude Code 2.1.328 cannot be asked, so the engine itself is not used here.
    const fetch = async (url: string, init?: { redirect?: string }) => {
      asked.push(url)
      if (url === SUMS_URL && init?.redirect === 'manual') return { status: 302, ok: false, headers: { location: to }, text: '' }

      return { status: 200, ok: true, headers: {}, text: 'acme sums' }
    }
    expect(await sumsByHost({ http: { fetch } } as unknown as EngineInterface, SUMS_URL)).toBe(isTaken ? 'acme sums' : 'download')
    expect(asked).toEqual(isTaken ? [SUMS_URL, to] : [SUMS_URL])
  })

kitTest('T-125: anything but true is off', () => {
  for (const value of [undefined, null, 'true', 1, false]) {
    setAutoUpdate(value)
    expect(isAutoUpdateOn()).toBe(false)
  }
  setAutoUpdate(true)
  expect(isAutoUpdateOn()).toBe(true)
  setAutoUpdate(false)
})

// ── T-206: main names a version whose files GitHub does not have yet ──
for (const lang of ['zh-TW', 'en'] as const) {
  const words =
    lang === 'en'
      ? {
          auto: 'The files for v1.2.0 are still being prepared. The current version keeps working, and it updates by itself once they are ready. There is nothing to do.',
          press: 'The files for v1.2.0 are still being prepared. The current version keeps working. The Update button comes back here once they are ready.',
          first: 'The files for v1.2.0 are still being prepared. The Set up button appears here once they are ready.',
          givenUp: 'v1.2.0 is not available yet. The current version keeps working.',
          givenUpFirst: 'v1.2.0 is not available yet. You can check again later.',
          remove: 'The files for v1.2.0 are still being prepared, so setup can’t be removed just yet. Nothing was changed, and the current version keeps working.',
          check: 'Check again',
        }
      : {
          auto: 'v1.2.0 的檔案還在準備中。目前的版本照常可以用；準備好之後會自己更新，什麼都不用做。',
          press: 'v1.2.0 的檔案還在準備中。目前的版本照常可以用；準備好之後，這裡會再出現「更新」按鈕。',
          first: 'v1.2.0 的檔案還在準備中。準備好之後，這裡會出現「設定」按鈕。',
          givenUp: 'v1.2.0 目前還沒辦法取得。目前的版本照常可以用。',
          givenUpFirst: 'v1.2.0 目前還沒辦法取得，可以晚一點再檢查。',
          remove: 'v1.2.0 的檔案還在準備中，所以現在還不能移除設定。什麼都沒有改，目前的版本照常可以用。',
          check: '再檢查一次',
        }
  const test = (name: string, isOn: boolean, body: TestBody) => kitTest(`T-206 (${lang}): ${name}`, { timeoutMs: 30_000, options: { language: lang, newVersionNotice: false, autoUpdate: isOn } }, body)
  type Ui = Awaited<ReturnType<typeof paneOf>>
  const says = async (ui: Ui, text: string) => !!(await ui.find({ type: 'Text', text }))
  const has = async (ui: Ui, key: string) => !!(await ui.find({ key }))
  /** Nothing of an alarm, and nothing to press: no red, no 重試, no 更新. */
  const isPlain = async (ui: Ui) => {
    expect((await ui.find({ key: 'setup' }))?.props.borderColor).toBeUndefined()
    expect([await has(ui, 'setup:retry'), await has(ui, 'setup:apply'), await has(ui, 'setup-auto:0')]).toEqual([false, false, false])
  }
  const start = async ($: Parameters<TestBody>[0], on: On, given: Partial<World>) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, given)
    await $.session.start(START)
    const ui = await paneOf($)

    return { clock, w, ui }
  }
  const held = (checks: number, nextAt: number) => new Map<string, unknown>([['coreNotReady', { version: '1.2.0', checks, nextAt }]])

  for (const net of ['notOut', 'noAsset'] as const) {
    test(`on, ${net === 'notOut' ? 'SHA256SUMS' : 'the program'} not found is no failed try: a plain card, asked again in about 10 minutes, then it updates by itself`, true, async ($, on) => {
      const { clock, w, ui } = await start($, on, { net })
      await pass(clock, 6 * MINUTE)
      expect(await says(ui, words.auto)).toBe(true)
      await isPlain(ui)
      expect([w.fetched.filter(url => url === SUMS_URL).length, w.runs, w.toasts]).toEqual([1, [], []])
      expect((w.store.get(`autoUpdate:${KEY}`) as { tries?: number } | undefined)?.tries).toBeUndefined()
      await pass(clock, 4 * MINUTE)
      expect(w.fetched.filter(url => url === SUMS_URL).length).toBe(1)
      await pass(clock, 3 * MINUTE)
      expect(w.fetched.filter(url => url === SUMS_URL).length).toBe(2)
      w.net = 'fine'
      await pass(clock, 12 * MINUTE)
      expect([updates(w), await says(ui, words.auto), w.toasts.length, w.store.has('coreNotReady')]).toEqual([1, false, 1, false])
      await ui.unmount()
    })
  }

  test('on, files that never come are asked for 18 times in all and no more, then said once, plainly; a press asks once more', true, async ($, on) => {
    // 16 asked for already: the two left, then none.
    const { clock, w, ui } = await start($, on, { net: 'notOut', store: held(16, 0) })
    await pass(clock, 30 * MINUTE)
    expect([w.fetched.length, w.curls, w.toasts]).toEqual([2, [], []])
    expect((w.store.get('coreNotReady') as { checks: number }).checks).toBe(18)
    expect(await says(ui, words.givenUp)).toBe(true)
    expect(await says(ui, words.auto)).toBe(false)
    await isPlain(ui)
    await pass(clock, 30 * MINUTE)
    expect(w.fetched.length).toBe(2)
    expect((await ui.find({ key: 'setup:check' }))?.props.label).toBe(words.check)
    await ui.press({ key: 'setup:check' })
    expect([w.fetched.length, await says(ui, words.givenUp)]).toEqual([3, true])
    w.net = 'fine'
    await ui.press({ key: 'setup:check' })
    await pass(clock, 6 * MINUTE)
    expect(updates(w)).toBe(1)
    await ui.unmount()
  })

  for (const isOn of [true, false]) {
    test(`${isOn ? 'on' : 'off'}, Claude Code opened again after it was given up on asks nothing by itself`, isOn, async ($, on) => {
      const { clock, w, ui } = await start($, on, { net: 'notOut', store: held(18, 0) })
      await pass(clock, HOUR)
      expect([w.fetched, w.curls, w.heads]).toEqual([[], [], 0])
      expect(await says(ui, words.givenUp)).toBe(true)
      await isPlain(ui)
      await ui.unmount()
    })
  }

  test('off, opened again while waiting: no Update until the files are there, and nothing is installed without it', false, async ($, on) => {
    const { clock, w, ui } = await start($, on, { net: 'notOut', store: held(3, NOW + 10 * MINUTE) })
    await pass(clock, 8 * MINUTE)
    expect([w.fetched.length, await says(ui, words.press)]).toEqual([0, true])
    await isPlain(ui)
    await pass(clock, 3 * MINUTE)
    expect(w.fetched.length).toBe(1)
    w.net = 'fine'
    await pass(clock, 11 * MINUTE)
    expect([await says(ui, words.press), await has(ui, 'setup:apply'), w.curls, w.runs]).toEqual([false, true, [], []])
    await ui.unmount()
  })

  for (const net of ['notOut', 'noAsset'] as const) {
    test(`off, Update pressed before ${net === 'notOut' ? 'SHA256SUMS' : 'the program'} is there: a plain card, and Update again once it is`, false, async ($, on) => {
      const { clock, w, ui } = await start($, on, { net })
      await pass(clock, MINUTE)
      await ui.press({ key: 'setup:apply' })
      expect(await says(ui, words.press)).toBe(true)
      await isPlain(ui)
      const curls = w.curls.length
      await pass(clock, 12 * MINUTE)
      expect([await says(ui, words.press), w.curls.length, w.runs]).toEqual([true, curls, []])
      w.net = 'fine'
      await pass(clock, 11 * MINUTE)
      expect([await says(ui, words.press), w.curls.length, w.runs]).toEqual([false, curls, []])
      await ui.press({ key: 'setup:apply' })
      expect(updates(w)).toBe(1)
      await ui.unmount()
    })
  }

  test('a first setup waits the same way, and lists its changes once the files are there', false, async ($, on) => {
    const { clock, w, ui } = await start($, on, { net: 'notOut', files: new Map([[LOG, JSON.stringify({ entries: [] })]]) })
    await pass(clock, MINUTE)
    expect(await says(ui, words.first)).toBe(true)
    await isPlain(ui)
    await pass(clock, 7 * MINUTE)
    expect(w.fetched.length).toBe(1)
    w.net = 'fine'
    await pass(clock, 4 * MINUTE)
    expect([await says(ui, words.first), await has(ui, 'setup:apply')]).toEqual([false, true])
    expect(w.runs.map(argv => argv.slice(1))).toEqual([['init', '--json']])
    await ui.unmount()
  })

  test('a first setup given up on says so, with no word of a current version', false, async ($, on) => {
    const { clock, w, ui } = await start($, on, { net: 'notOut', files: new Map([[LOG, JSON.stringify({ entries: [] })]]), store: held(18, 0) })
    await pass(clock, HOUR)
    expect([w.fetched, await says(ui, words.givenUpFirst)]).toEqual([[], true])
    await ui.unmount()
  })

  test('Remove setup that needs the program not there yet says so, and asks for no other try', false, async ($, on) => {
    const { clock, w, ui } = await start($, on, { net: 'notOut', files: new Map([[LOG, JSON.stringify(newerLog)]]) })
    await pass(clock, MINUTE)
    await ui.press({ key: 'setup:remove' })
    await ui.press({ key: 'setup:remove-yes' })
    expect([await says(ui, words.remove), w.runs]).toEqual([true, []])
    expect((await ui.find({ key: 'setup' }))?.props.borderColor).toBeUndefined()
    await ui.unmount()
  })
}

// ── T-206: something else comes up while the files are waited for ──
for (const lang of ['zh-TW', 'en'] as const) {
  const words =
    lang === 'en'
      ? {
          waiting: /^The files for v1\.2\.0 are still being prepared/,
          givenUp: 'v1.2.0 is not available yet. The current version keeps working.',
          remove: /so setup can’t be removed just yet/,
          tampered: /^The downloaded file doesn’t match the published one/,
          offline: /^Can’t reach GitHub/,
          down: /^The download didn’t finish/,
          blocked: /^This computer’s network rules don’t allow/,
        }
      : {
          waiting: /^v1\.2\.0 的檔案還在準備中/,
          givenUp: 'v1.2.0 目前還沒辦法取得。目前的版本照常可以用。',
          remove: /所以現在還不能移除設定/,
          tampered: /^下載的檔案和發布時的不一樣/,
          offline: /^連不上 GitHub/,
          down: /^下載沒有完成/,
          blocked: /^這台電腦的網路規定不允許/,
        }
  const test = (name: string, isOn: boolean, body: TestBody) => kitTest(`T-206 (${lang}): ${name}`, { timeoutMs: 240_000, options: { language: lang, newVersionNotice: false, autoUpdate: isOn } }, body)
  type Ui = Awaited<ReturnType<typeof paneOf>>
  const says = async (ui: Ui, text: string | RegExp) => !!(await ui.find({ type: 'Text', text }))
  const has = async (ui: Ui, key: string) => !!(await ui.find({ key }))
  const start = async ($: Parameters<TestBody>[0], on: On, given: Partial<World>) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, given)
    await $.session.start(START)
    const ui = await paneOf($)

    return { clock, w, ui }
  }
  const held = (checks: number, nextAt: number) => new Map<string, unknown>([['coreNotReady', { version: '1.2.0', checks, nextAt }]])
  /** Every time GitHub was asked for anything of the release. */
  const asked = (w: World) => w.fetched.length + w.curls.length + w.heads
  const checksOf = (w: World) => (w.store.get('coreNotReady') as { checks: number }).checks
  const NAMES = { tampered: 'a file that does not match', offline: 'offline', down: 'GitHub answering 500', blocked: 'the network refusing it' }

  for (const net of ['tampered', 'offline', 'down', 'blocked'] as const) {
    const wait = net === 'offline' || net === 'down' ? HOUR : 24 * HOUR
    test(`on, waiting and then ${NAMES[net]}: its own message and spacing, and it updates once that is over`, true, async ($, on) => {
      const { clock, w, ui } = await start($, on, { net: 'notOut' })
      await pass(clock, 6 * MINUTE)
      expect(await says(ui, words.waiting)).toBe(true)
      w.net = net
      await pass(clock, 12 * MINUTE)
      expect([await says(ui, words.waiting), await says(ui, words[net])]).toEqual([false, true])
      const count = asked(w)
      await pass(clock, 40 * MINUTE)
      expect(asked(w)).toBe(count)
      w.net = 'fine'
      await afterWait(w, clock, wait)
      expect([updates(w), await says(ui, words[net]), w.store.has('coreNotReady')]).toEqual([1, false, false])
      await ui.unmount()
    })

    test(`off, waiting and then ${NAMES[net === 'tampered' ? 'down' : net]}${net === 'tampered' ? ' (seen by another window as a file that does not match)' : ''}: that is said at once, and nothing more is asked by itself`, false, async ($, on) => {
      const { clock, w, ui } = await start($, on, { net: 'notOut', store: held(3, NOW + 10 * MINUTE) })
      await pass(clock, MINUTE)
      expect(await says(ui, words.waiting)).toBe(true)
      if (net === 'tampered') w.store.set('coreNotReady', { version: '1.2.0', checks: 3, nextAt: NOW + 10 * MINUTE, trouble: 'checksum' })
      else w.net = net
      await pass(clock, 11 * MINUTE)
      expect([await says(ui, words.waiting), await says(ui, words[net]), await has(ui, 'setup:retry')]).toEqual([false, true, true])
      const count = asked(w)
      await pass(clock, HOUR)
      expect(asked(w)).toBe(count)
      await ui.press({ key: 'setup:retry' })
      expect([await has(ui, 'setup:apply'), asked(w)]).toEqual([true, count])
      await ui.unmount()
    })
  }

  test('on, files missing again after being offline go on with the count, and it stops at 18', true, async ($, on) => {
    const { clock, w, ui } = await start($, on, { net: 'notOut', store: held(16, 0) })
    await pass(clock, MINUTE)
    expect(checksOf(w)).toBe(17)
    w.net = 'offline'
    await pass(clock, 11 * MINUTE)
    expect([checksOf(w), await says(ui, words.offline)]).toEqual([17, true])
    w.net = 'notOut'
    await afterWait(w, clock, HOUR)
    expect([checksOf(w), await says(ui, words.givenUp)]).toEqual([18, true])
    const count = asked(w)
    await pass(clock, 2 * HOUR)
    expect(asked(w)).toBe(count)
    await ui.unmount()
  })

  for (const after of ['notOut', 'fine'] as const) {
    test(`off, given up, then refused by the network: one press of Try again asks once (${after === 'fine' ? 'the files are there' : 'still not there'})`, false, async ($, on) => {
      const { clock, w, ui } = await start($, on, { net: 'blocked', store: held(18, 0) })
      await pass(clock, MINUTE)
      await ui.press({ key: 'setup:check' })
      expect([await says(ui, words.blocked), w.fetched.length]).toEqual([true, 1])
      w.net = after
      await ui.press({ key: 'setup:retry' })
      expect(w.fetched.length).toBe(2)
      expect([await says(ui, words.givenUp), await has(ui, 'setup:apply'), w.curls, w.runs]).toEqual([after === 'notOut', after === 'fine', [], []])
      await ui.unmount()
    })
  }

  test('Try again on a removal that found no files tries the removal again', false, async ($, on) => {
    const { clock, w, ui } = await start($, on, { net: 'notOut', files: new Map([[LOG, JSON.stringify(newerLog)]]) })
    await pass(clock, MINUTE)
    await ui.press({ key: 'setup:remove' })
    await ui.press({ key: 'setup:remove-yes' })
    await ui.press({ key: 'setup:retry' })
    expect([await says(ui, words.remove), w.fetched.length, w.runs]).toEqual([true, 2, []])
    w.net = 'fine'
    await ui.press({ key: 'setup:retry' })
    expect(w.runs.map(argv => argv[1])).toEqual(['uninstall'])
    expect(await says(ui, words.remove)).toBe(false)
    await ui.unmount()
  })
}
