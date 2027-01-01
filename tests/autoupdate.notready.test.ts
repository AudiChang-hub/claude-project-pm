// A release whose files GitHub does not have yet (T-206, hooks/setup.ts NOT_READY): what the setup card, the board's Work
// page and the words above the input say of it, which are to be the same, and how often GitHub is asked, over days and in
// several windows at once. The engine is pretended from memory (acme.ts), down to the clock. Single windows, on the plugin
// test host, are in autoupdate.test.ts.
import { expect, test as kitTest } from 'claude-code/testing'

import { autoUpdateRound, isGotByItself, setAutoUpdate } from '../hooks/autoupdate'
import { setLang, t } from '../hooks/messages'
import { NO_SETUP, applySetup, checkSetup, isStillChecked, notReadyRound, removeSetup } from '../hooks/setup'
import { Sha256 } from '../hooks/sha256'
import type { AutoUpdate, Setup } from '../types'
import { DAY, HOUR, KEY, MINUTE, NOW, PATH, acmeState, pretend } from './acme'

const KEPT = 'coreNotReady'
const [OLD, NEW, NEWER] = ['1.1.0', '1.2.0', '1.3.0']
const LOG = 'C:/home/.project-pm/install-log.json'
const PROGRAM = 'MZ acme demo program, not a real one'
const SHA = new Sha256().update(new Uint8Array([...PROGRAM].map(c => c.charCodeAt(0)))).hex()
const LANGS = ['zh-TW', 'en'] as const

const test = (name: string, body: () => Promise<void>) =>
  kitTest(`T-206: ${name}`, { timeoutMs: 120_000 }, async () => {
    // The module remembers from one test to the next what it checked: from here on a store that has something says what holds.
    await isStillChecked({ store: { get: async () => ({}) } } as never, '')
    try {
      await body()
    } finally {
      setAutoUpdate(false)
    }
  })

/** Goes on from one test to the next, as the module's own memory of the clock does. */
let now = NOW
let computers = 0
type Net = 'notOut' | 'noAsset' | 'fine' | 'offline' | 'blocked' | 'down' | 'tampered'
type Is = 'older' | 'none' | 'current'

/** Several windows over one computer's store and one GitHub, each with its own card. */
function computer(net: Net = 'notOut') {
  now += 10 * DAY
  setLang('zh-TW')
  // The time of every file: another on each computer, for the module remembers from one test to the next what it checked.
  const c = { net, asks: 0, store: new Map<string, unknown>(), isStoreShut: false, mtimeMs: ++computers }
  const open = (is: Is = 'older', version = NEW) => {
    const files = new Map<string, string>([['C:/Windows/System32/curl.exe', 'MZ']])
    const setUpBy = (by: string) => files.set(LOG, JSON.stringify({ version: by, entries: [{ kind: 'mcp', command: [`C:\\home\\.project-pm\\bin\\project-pm-${by}.exe`, 'mcp'] }, { kind: 'prepush', project: KEY, command: `"C:/home/.project-pm/bin/project-pm-${by}.exe"` }] }))
    if (is === 'none') files.set(LOG, JSON.stringify({ version, entries: [] }))
    else setUpBy(is === 'older' ? OLD : version)
    // Nobody else waits for the person, and nothing is under way.
    const state = acmeState()
    const { list } = state.sessions as { list: { id: string }[] }
    Object.assign(state, { sessions: { list: list.filter(one => one.id === 'local_pm'), fetchedAt: now, error: null }, tracks: {}, agents: [], setup: NO_SETUP })
    ;(state.projects as Record<string, { ledger: unknown[] }>)[KEY]!.ledger = []
    const p = pretend(state)
    const w = { version, updates: 0, downloads: 0, runs: [] as string[] }
    const norm = (file: string) => file.replace(/\\/g, '/')
    const textAt = (file: string) => {
      const text = files.get(norm(file))
      if (text === undefined) throw new Error(`ENOENT ${file}`)

      return text
    }
    const shut = () => {
      if (c.isStoreShut) throw new Error('EROFS: read only')
    }
    Object.assign(p.$, {
      env: { get: async (name: string) => ({ USERPROFILE: 'C:\\home', SystemRoot: 'C:\\Windows' })[name] },
      clock: { now: async () => now, sleep: async () => undefined },
      store: {
        get: async (key: string) => c.store.get(key),
        set: async (key: string, value: unknown) => {
          shut()
          c.store.set(key, JSON.parse(JSON.stringify(value)))
        },
        delete: async (key: string) => {
          shut()
          c.store.delete(key)
        },
        keys: async () => [...c.store.keys()],
      },
      fs: {
        exists: async (file: string) => files.has(norm(file)),
        read: async (file: string, as?: { offset: number; length: number }) => (/plugin\.json$/.test(file) ? `{"version":"${w.version}"}` : as ? { base64: btoa(textAt(file).slice(as.offset, as.offset + as.length)) } : textAt(file)),
        write: async (file: string, text: string) => void files.set(norm(file), text),
        stat: async (file: string) => ({ kind: 'file', size: textAt(file).length, mtimeMs: c.mtimeMs }),
        list: async (folder: string) => [...files].flatMap(([name, text]) => (name.startsWith(`${norm(folder)}/`) ? [{ name: name.slice(folder.length + 1), size: text.length, mtimeMs: c.mtimeMs }] : [])),
      },
      session: { info: async () => ({ platform: 'windows', isHosted: false }), usage: async () => ({ rateLimits: [] }) },
      http: {
        fetch: async (url: string) => {
          c.asks++
          const answer = (status: number, text = '') => ({ ok: status === 200, status, headers: {}, text })
          if (c.net === 'offline') throw new Error('getaddrinfo ENOTFOUND github.com')
          if (c.net === 'blocked') throw new Error('refused by the network policy')
          if (c.net === 'down') return answer(500)

          return url.endsWith('SHA256SUMS') && c.net !== 'notOut' ? answer(200, `${SHA}  project-pm-windows-x64.exe`) : answer(404)
        },
      },
      process: {
        hookEnv: async () => ({ CLAUDE_PLUGIN_DATA: 'C:/data' }),
        run: async (argv: string[]) => {
          const said = (stdout: string, exitCode = 0) => ({ exitCode, stdout, stderr: '' })
          if (argv[0] === 'git') return said('.git')
          if (argv[0]!.endsWith('curl.exe')) {
            if (argv.includes('--head')) return said(c.net === 'noAsset' ? '404' : '302')
            w.downloads++
            files.set(norm(argv[argv.indexOf('--output') + 1]!), c.net === 'tampered' ? `${PROGRAM}!` : PROGRAM)

            return said('200 ')
          }
          expect(textAt(argv[0]!)).toBe(PROGRAM)
          const [verb, ...rest] = argv.slice(1)
          w.runs.push([verb, ...rest].join(' '))
          if (verb === 'update') {
            w.updates++
            setUpBy(w.version)

            return said(JSON.stringify({ state: 'updated', from: OLD, version: w.version, lines: [], notes: [] }))
          }
          if (verb === 'uninstall') files.set(LOG, JSON.stringify({ version: w.version, entries: [] }))

          return said(JSON.stringify({ changes: ['Acme change'], notes: [], failed: [] }))
        },
      },
      mcp: { call: async () => ({ content: [{ type: 'text', text: '[]' }], isError: false }), connect: async () => ({ isConnected: false }) },
    })
    const setup = () => (p.get('setup') ?? NO_SETUP) as Setup

    return { ...p, w, files, setup, look: () => checkSetup(p.$, PATH, KEY), surfaces: () => surfaces(p) }
  }

  return { ...c, c, open }
}
type Window = ReturnType<ReturnType<typeof computer>['open']>

/**
 * The mod's own poll in every window, for `ms`. The windows share one copy of the module here, and so when its automatic
 * update looks next (every 5 minutes): they take turns at being the first.
 */
async function pass(ms: number, windows: Window[], each = 30_000) {
  for (let gone = 0; gone < ms; gone += each) {
    now += each
    for (const one of Math.floor(gone / (5 * MINUTE)) % 2 ? [...windows].reverse() : windows) {
      // As the clock of register.tsx runs them: what one throws goes to the log.
      await autoUpdateRound(one.$).catch(() => undefined)
      await notReadyRound(one.$, () => isGotByItself(one.$)).catch(() => undefined)
    }
  }
}

/** What the three places say: the card's words and its buttons, the row of 要你處理, and the two lines above the input. */
async function surfaces(p: Pick<Window, 'put' | 'pane' | 'band'>) {
  p.put('paneTab', 'settings')
  const settings = await p.pane()
  p.put('paneTab', 'work')
  const work = await p.pane()
  const buttons = (prefix: string, pane: typeof settings) => pane.keys(prefix).filter(key => pane.find(key)?.type === 'Button')

  return { card: settings.has('setup') ? settings.words('setup') : '', buttons: buttons('setup:', settings).filter(key => key !== 'setup:auto' && key !== 'setup:remove'), work: work.has('ask:setup') ? work.words('ask:setup') : '', band: (await p.band()).words(), settings, pane: work }
}

const upgrade = { from: OLD, to: NEW }
const waiting = (checks: number, nextAt: number, more: object = {}) => ({ version: NEW, checks, nextAt, ...more })
const cardOf = (more: Partial<Setup>): Setup => ({ ...NO_SETUP, phase: 'failed', project: KEY, error: 'notReady', ...more })
const askedFor = (c: { store: Map<string, unknown> }) => c.store.get(KEPT) as { version: string; checks: number; nextAt: number; trouble?: string } | undefined

// ── 1. The three places say the same ──

/** Words of something that went wrong, or of the wrong act: none of them is true of files that are not there yet. */
const FAILED = { 'zh-TW': /沒有完成|失敗|出錯/, en: /didn’t finish|failed|error/i }

for (const lang of LANGS)
  for (const isOn of [true, false])
    for (const what of ['update', 'first', 'remove'] as const)
      for (const isGivenUp of [false, true]) {
        test(`${what}, ${isGivenUp ? 'given up on' : 'waiting'}, automatic updates ${isOn ? 'on' : 'off'} (${lang}): the card, 要你處理 and the words above the input agree`, async () => {
          const { open } = computer()
          const a = open(what === 'first' ? 'none' : what === 'remove' ? 'current' : 'older')
          setLang(lang)
          setAutoUpdate(isOn)
          a.put('setup', cardOf({ ...(what === 'update' ? { upgrade } : {}), error: what === 'remove' ? 'notReadyRemove' : 'notReady', notReady: { version: NEW, isGivenUp } }))
          const said = await a.surfaces()
          const key = what === 'remove' ? (isGivenUp ? 'removeGivenUp' : 'remove') : isGivenUp ? (what === 'first' ? 'givenUpFirst' : 'givenUp') : what === 'first' ? 'first' : isOn ? 'auto' : 'press'
          expect(said.card).toContain(t(`setup.notReady.${key}`, { version: NEW }))
          for (const words of [said.card, said.work, said.band]) expect(words).not.toMatch(FAILED[lang])
          expect(said.settings.find('setup')?.props?.borderColor).toBeUndefined()
          const isDaily = what === 'update' && isGivenUp && isOn
          expect(said.card.includes(t('setup.notReady.daily'))).toBe(isDaily)
          // It is the person's turn only where nothing goes on by itself any more, and then all three say so.
          const needsYou = what === 'remove' || (isGivenUp && !isDaily)
          const title = t(what === 'remove' ? 'ask.notReadyRemove' : 'ask.notReady', { version: NEW })
          expect([said.work.includes(title), said.band.includes(title), said.band.includes(t('band.waiting', { n: 1 }))]).toEqual([needsYou, needsYou, needsYou])
          expect([!!said.work, said.pane.has('asks')]).toEqual([needsYou, needsYou])
          expect(said.buttons).toEqual(what === 'remove' ? ['setup:retry'] : !isGivenUp ? [] : isDaily ? ['setup:check'] : ['setup:check', 'setup:hide'])
        })
      }

// ── 2. Windows that did not ask the last time ──

test('off, two windows, four hours of 404: both say it is not to be had and have the button, and the files being there ends it in both', async () => {
  const { c, open } = computer()
  const a = open()
  await a.look()
  a.put('setup', cardOf({ upgrade, notReady: { version: NEW, isGivenUp: false } }))
  await pass(20 * MINUTE, [a])
  const b = open()
  await b.look()
  await pass(4 * HOUR, [a, b])
  expect(c.asks).toBe(18)
  for (const one of [a, b]) {
    const said = await one.surfaces()
    expect([said.card.includes(t('setup.notReady.givenUp', { version: NEW })), said.buttons, said.work.includes(t('ask.notReady', { version: NEW }))]).toEqual([true, ['setup:check', 'setup:hide'], true])
  }
  c.net = 'fine'
  await pass(HOUR, [a, b])
  expect(c.asks).toBe(18)
  await (await a.surfaces()).settings.press('setup:check')
  await pass(MINUTE, [a, b])
  for (const one of [a, b]) expect([one.setup().phase, (await one.surfaces()).buttons]).toEqual(['ready', ['setup:apply', 'setup:hide']])
  expect([a.w.runs, b.w.runs]).toEqual([[], []])
})

for (const is of ['older', 'none'] as const)
  test(`off, a window that opened while another one asked and is the only one left has the button too (${is === 'none' ? 'a first setup' : 'an update'})`, async () => {
    const { c, open } = computer()
    const b = open(is)
    c.store.set(KEPT, waiting(17, now + 5 * MINUTE))
    await b.look()
    expect(b.setup().notReady?.isGivenUp).toBe(false)
    // The other window's last one.
    c.store.set(KEPT, waiting(18, now + DAY))
    await pass(MINUTE, [b])
    expect([c.asks, b.setup().notReady?.isGivenUp, (await b.surfaces()).buttons]).toEqual([0, true, ['setup:check', 'setup:hide']])
  })

// ── 3. Given up on, with the automatic update on ──

test('on, four hours of 404: looked for once a day from then on, and updated by itself once it is there', async () => {
  const { c, open } = computer()
  const a = open()
  setAutoUpdate(true)
  await a.look()
  await pass(4 * HOUR, [a])
  expect([c.asks, askedFor(c)?.checks, a.setup().notReady?.isGivenUp]).toEqual([18, 18, true])
  await pass(3 * DAY, [a], MINUTE)
  expect(c.asks).toBe(21)
  c.net = 'fine'
  await pass(DAY, [a], MINUTE)
  expect([a.w.updates, a.setup().phase, c.store.has(KEPT)]).toEqual([1, 'done', false])
})

test('off, given up on: nothing is asked for by itself, for a week', async () => {
  const { c, open } = computer()
  const a = open()
  c.store.set(KEPT, waiting(18, now))
  await a.look()
  c.net = 'fine'
  await pass(7 * DAY, [a], 5 * MINUTE)
  expect([c.asks, (await a.surfaces()).buttons]).toEqual([0, ['setup:check', 'setup:hide']])
})

// ── 4. A bound in every case ──

for (const [name, is, isOn] of [['off', 'older', false], ['on', 'older', true], ['a first setup', 'none', false]] as const)
  test(`${name}: with a store that takes nothing, 24 hours ask at most 40 times${is === 'older' && !isOn ? ', and the files being there is still seen' : ''}`, async () => {
    const { c, open } = computer()
    const a = open(is)
    setAutoUpdate(isOn)
    await a.look()
    if (is === 'older') a.put('setup', cardOf({ upgrade, notReady: { version: NEW, isGivenUp: false } }))
    c.isStoreShut = true
    await pass(DAY, [a])
    expect(c.asks).toBeLessThanOrEqual(40)
    // The automatic update begins nothing without its lease in the store.
    if (isOn) return
    expect([c.asks, (await a.surfaces()).buttons]).toEqual([18, ['setup:check', 'setup:hide']])
    // For a first setup that press also gets the program, which goes on without the store too: see “A store that takes nothing, at a press”.
    if (is === 'none') return
    c.net = 'fine'
    await (await a.surfaces()).settings.press('setup:check')
    expect(a.setup().phase).toBe('ready')
  })

test('what the store did not take is let go of as soon as it takes another window’s word', async () => {
  const { c, open } = computer()
  const a = open()
  c.store.set(KEPT, waiting(3, now))
  await a.look()
  c.isStoreShut = true
  await pass(25 * MINUTE, [a])
  expect([c.asks, askedFor(c)?.checks]).toEqual([3, 3])
  c.isStoreShut = false
  c.store.set(KEPT, waiting(18, now + DAY))
  await pass(HOUR, [a])
  expect([c.asks, a.setup().notReady?.isGivenUp]).toEqual([3, true])
})

for (const isOn of [true, false])
  test(`${isOn ? 'on' : 'off'}: two windows of two versions, neither there, ask at most 40 times in 24 hours`, async () => {
    const { c, open } = computer()
    const windows = [open('older', NEW), open('older', NEWER)]
    setAutoUpdate(isOn)
    for (const one of windows) {
      await one.look()
      one.put('setup', cardOf({ upgrade: { from: OLD, to: one.w.version }, notReady: { version: one.w.version, isGivenUp: false } }))
    }
    await pass(DAY, windows)
    expect(c.asks).toBeGreaterThan(17)
    expect(c.asks).toBeLessThanOrEqual(40)
    // Each says its own version.
    if (!isOn) for (const one of windows) expect((await one.surfaces()).card).toContain(t('setup.notReady.givenUp', { version: one.w.version }))
  })

// ── 5, 6. What is kept makes no sense ──

for (const isOn of [true, false])
  for (const checks of isOn ? [3, 18] : [3])
    test(`${isOn ? 'on' : 'off'}, ${checks} asked: a next time more than a day off (the clock was put back) is taken as due, and set anew`, async () => {
      const { c, open } = computer()
      const a = open()
      setAutoUpdate(isOn)
      c.store.set(KEPT, waiting(checks, now + 40 * DAY))
      await a.look()
      await pass(6 * MINUTE, [a])
      expect([c.asks, askedFor(c)?.checks]).toEqual([1, checks + 1])
      expect(askedFor(c)!.nextAt - now).toBeLessThanOrEqual(DAY)
      c.net = 'fine'
      await pass(DAY + HOUR, [a], MINUTE)
      expect(isOn ? a.w.updates : a.setup().phase).toBe(isOn ? 1 : 'ready')
    })

for (const trouble of ['acme-unknown', 7, { a: 1 }])
  test(`a reason that no one knows (${JSON.stringify(trouble)}) is told as a download that did not finish, on a board that is drawn`, async () => {
    const { c, open } = computer()
    const a = open()
    c.store.set(KEPT, waiting(3, now + 5 * MINUTE))
    await a.look()
    c.store.set(KEPT, waiting(3, now + 5 * MINUTE, { trouble }))
    await pass(MINUTE, [a])
    const said = await a.surfaces()
    expect([said.card.includes(t('setup.error.download')), said.buttons, c.asks]).toEqual([true, ['setup:retry'], 0])
  })

// ── 7. The mod is another version by now ──

for (const isOn of [true, false])
  test(`${isOn ? 'on' : 'off'}, a newer version is waited for by now: the card names that one, and so does the update once it is there`, async () => {
    const { c, open } = computer()
    const a = open()
    setAutoUpdate(isOn)
    c.store.set(KEPT, waiting(3, now + 5 * MINUTE))
    await a.look()
    if (isOn) await pass(MINUTE, [a])
    expect((await a.surfaces()).card).toContain(NEW)
    a.w.version = NEWER
    await pass(6 * MINUTE, [a])
    const { card } = await a.surfaces()
    expect([card.includes(t(isOn ? 'setup.notReady.auto' : 'setup.notReady.press', { version: NEWER })), card.includes(NEW)]).toEqual([true, false])
    c.net = 'fine'
    await pass(15 * MINUTE, [a])
    if (isOn) expect(a.w.updates).toBe(1)
    else expect((await a.surfaces()).card).toContain(t('setup.upgradeIntro', { from: OLD, to: NEWER }))
  })

// ── 8. A press that finds nothing new ──

for (const lang of LANGS)
  for (const is of ['older', 'none'] as const)
    test(`再檢查一次 that finds no files says that it has just looked, for about a minute (${is === 'none' ? 'a first setup' : 'an update'}, ${lang})`, async () => {
      const { c, open } = computer()
      const a = open(is)
      setLang(lang)
      c.store.set(KEPT, waiting(18, now))
      await a.look()
      const line = t('setup.notReady.asked')
      expect((await a.surfaces()).card).not.toContain(line)
      for (const asks of [1, 2]) {
        await (await a.surfaces()).settings.press('setup:check')
        const said = await a.surfaces()
        expect([c.asks, said.card.includes(line), said.buttons]).toEqual([asks, true, ['setup:check', 'setup:hide']])
      }
      await pass(2 * MINUTE, [a])
      expect((await a.surfaces()).card).not.toContain(line)
      // Something else came of it: that is said, and not this.
      c.net = 'offline'
      await (await a.surfaces()).settings.press('setup:check')
      const { card } = await a.surfaces()
      expect([card.includes(t('setup.error.offline')), card.includes(line)]).toEqual([true, false])
    })

test('重試 on a removal that finds no files says so too, and removes once they are there', async () => {
  const { c, open } = computer()
  const a = open('current')
  a.put('setup', cardOf({ error: 'notReadyRemove', notReady: { version: NEW, isGivenUp: false } }))
  await (await a.surfaces()).settings.press('setup:retry')
  expect([c.asks, (await a.surfaces()).card.includes(t('setup.notReady.asked'))]).toEqual([1, true])
  c.net = 'fine'
  await (await a.surfaces()).settings.press('setup:retry')
  expect([a.w.runs, a.setup().phase]).toEqual([['uninstall --yes --json'], 'removed'])
})

// ── 9. Put off by the person ──

test('on, a card that was put off does not come back by itself for a 404, nor as it is given up on', async () => {
  const { c, open } = computer()
  const a = open()
  setAutoUpdate(true)
  a.put('setup', { ...NO_SETUP, phase: 'ready', project: KEY, upgrade, isHidden: true })
  const isAway = async () => {
    const said = await a.surfaces()

    return [said.card, said.work, said.settings.has('setup:show')]
  }
  await pass(6 * MINUTE, [a])
  expect([c.asks, await isAway()]).toEqual([1, ['', '', true]])
  expect((await a.surfaces()).settings.words('setup:hidden')).toContain(t('ask.preparing', { version: NEW }))
  await pass(4 * HOUR, [a])
  expect([c.asks, await isAway()]).toEqual([18, ['', '', true]])
  // Its own button brings it back, saying how it stands.
  await (await a.surfaces()).settings.press('setup:show')
  expect((await a.surfaces()).card).toContain(t('setup.notReady.givenUp', { version: NEW }))
})

for (const isOn of [true, false])
  test(`${isOn ? 'on' : 'off'}, a card that was put off while its files are waited for stays away as the network goes`, async () => {
    const { c, open } = computer()
    const a = open()
    setAutoUpdate(isOn)
    c.store.set(KEPT, waiting(3, now + 5 * MINUTE))
    a.put('setup', cardOf({ upgrade, notReady: { version: NEW, isGivenUp: false }, isHidden: true }))
    c.net = 'offline'
    await pass(12 * MINUTE, [a])
    const said = await a.surfaces()
    expect([c.asks, said.card, said.settings.has('setup:show')]).toEqual([1, '', true])
  })

for (const is of ['older', 'none'] as const)
  test(`off, given up on, 先不要 puts it away in all three places, and it stays away (${is === 'none' ? 'a first setup' : 'an update'})`, async () => {
    const { c, open } = computer()
    const a = open(is)
    c.store.set(KEPT, waiting(18, now))
    await a.look()
    await (await a.surfaces()).settings.press('setup:hide')
    const away = async () => {
      const said = await a.surfaces()

      return [said.card, said.work, said.band.includes(t('band.waiting', { n: 1 })), said.settings.has('setup:show')]
    }
    expect(await away()).toEqual(['', '', false, true])
    // Another window got the files: an update is offered again from its row, and a first setup is not got behind the person's back.
    c.store.delete(KEPT)
    c.net = 'fine'
    await pass(HOUR, [a])
    expect([await away(), a.w.runs]).toEqual([['', '', false, true], []])
  })

// ── 11. A failed try's own time does not hold up what is waited for ──

test('on, files waited for are asked for when they are due, though an earlier try is not to be made again for a day', async () => {
  const { c, open } = computer('fine')
  const a = open()
  setAutoUpdate(true)
  const before: AutoUpdate = { project: KEY, from: OLD, to: NEW, state: 'failed', at: now - MINUTE, error: 'checksum', lines: [], tries: 1, nextAt: now + 24 * HOUR, bytes: null }
  c.store.set(`autoUpdate:${KEY}`, before)
  c.store.set(KEPT, waiting(1, now + 10 * MINUTE))
  await a.look()
  await pass(9 * MINUTE, [a])
  expect([c.asks, a.w.updates]).toEqual([0, 0])
  await pass(8 * MINUTE, [a])
  expect(a.w.updates).toBe(1)
})

// ── What the third acceptance found ──

for (const net of ['offline', 'blocked', 'tampered'] as const)
  test(`a first setup that was put off stays away as another window comes upon ${net === 'tampered' ? 'a file that does not match' : net}, and says so once it is called back`, async () => {
    const { c, open } = computer()
    const b = open('none')
    c.store.set(KEPT, waiting(18, now))
    await b.look()
    await (await b.surfaces()).settings.press('setup:hide')
    const trouble = net === 'tampered' ? 'checksum' : net
    c.store.set(KEPT, waiting(18, now + DAY, { trouble }))
    await pass(5 * MINUTE, [b])
    const said = await b.surfaces()
    expect([c.asks, said.card, said.work, said.band.includes(t('band.waiting', { n: 1 })), said.settings.has('setup:show')]).toEqual([0, '', '', false, true])
    await said.settings.press('setup:show')
    await pass(MINUTE, [b])
    expect((await b.surfaces()).card).toContain(t(`setup.error.${trouble}`))
  })

test('on, with a store that takes nothing: no promise of an update by itself, Update once the files are there, and by itself again once the store takes what is written', async () => {
  const { c, open } = computer()
  const a = open()
  setAutoUpdate(true)
  c.store.set(KEPT, waiting(3, now + 5 * MINUTE))
  await a.look()
  c.isStoreShut = true
  await pass(12 * MINUTE, [a])
  let said = await a.surfaces()
  expect([said.card.includes(t('setup.notReady.press', { version: NEW })), said.card.includes(t('setup.notReady.auto', { version: NEW }))]).toEqual([true, false])
  await pass(DAY, [a])
  said = await a.surfaces()
  expect([said.buttons, said.card.includes(t('setup.notReady.daily')), said.work.includes(t('ask.notReady', { version: NEW }))]).toEqual([['setup:check', 'setup:hide'], false, true])
  expect(c.asks).toBeLessThanOrEqual(40)
  c.net = 'fine'
  await said.settings.press('setup:check')
  await pass(HOUR, [a])
  said = await a.surfaces()
  expect([said.buttons, said.card.includes(t('auto.soon')), said.work.includes(t('ask.update', { to: NEW })), a.w.updates]).toEqual([['setup:apply', 'setup:hide'], false, true, 0])
  c.isStoreShut = false
  await pass(12 * MINUTE, [a])
  expect(a.w.updates).toBe(1)
})

test('on, with a store that takes nothing, files that come within the first hours bring Update by themselves', async () => {
  const { c, open } = computer()
  const a = open()
  setAutoUpdate(true)
  c.store.set(KEPT, waiting(3, now + 5 * MINUTE))
  await a.look()
  c.isStoreShut = true
  await pass(30 * MINUTE, [a])
  c.net = 'fine'
  await pass(30 * MINUTE, [a])
  expect([a.setup().phase, (await a.surfaces()).buttons]).toEqual(['ready', ['setup:apply', 'setup:hide']])
})

test('on, the clock put back by three days while it waits: it looks again, and updates', async () => {
  const { c, open } = computer()
  const a = open()
  setAutoUpdate(true)
  await a.look()
  await pass(20 * MINUTE, [a])
  expect(a.setup().error).toBe('notReady')
  now -= 3 * DAY
  c.net = 'fine'
  await pass(20 * MINUTE, [a])
  expect(a.w.updates).toBe(1)
})

test('off, seven versions waited for at once ask 18 times each in a day, and no more', async () => {
  const { c, open } = computer()
  const windows = ['1.2.0', '1.3.0', '1.4.0', '1.5.0', '1.6.0', '1.7.0', '1.8.0'].map(version => open('older', version))
  for (const one of windows) one.put('setup', cardOf({ upgrade: { from: OLD, to: one.w.version }, notReady: { version: one.w.version, isGivenUp: false } }))
  await pass(DAY, windows)
  expect(c.asks).toBe(7 * 18)
})

// ── A store that takes nothing, at a press ──

const CHECKS = 'coreChecked'
const DOWNLOADED = `C:/data/core/project-pm-${NEW}.exe`
const INSTALLED = `C:/home/.project-pm/bin/project-pm-${NEW}.exe`
/** As long as the program, and of the same time: only its SHA-256 tells. */
const SWAPPED = PROGRAM.replace('demo', 'evil')
const RUNS = { older: ['update'], none: ['init --json', 'init --json', 'init --yes --json'] }
const press = async (one: Window, key: string) => (await one.surfaces()).settings.press(key)
const named = (is: 'older' | 'none') => (is === 'none' ? 'a first setup' : 'an update')

for (const is of ['older', 'none'] as const)
  for (const has of ['nothing', 'an older check of that file', 'nothing that can be read'] as const)
    test(`${named(is)} is made all the same with a store that takes nothing and has ${has}, by one download`, async () => {
      const { c, open } = computer('fine')
      const a = open(is)
      if (has === 'an older check of that file') c.store.set(CHECKS, { [DOWNLOADED]: { size: 7, mtimeMs: 7, sha: 'acme' } })
      if (has === 'nothing that can be read') Object.assign(a.$.store, { get: async () => Promise.reject(new Error('EBUSY')) })
      c.isStoreShut = true
      await a.look()
      expect((await a.surfaces()).buttons).toEqual(['setup:apply', 'setup:hide'])
      await press(a, 'setup:apply')
      expect([a.setup().phase, a.w.runs, a.w.downloads]).toEqual(['done', RUNS[is], 1])
    })

for (const is of ['older', 'none'] as const)
  test(`${named(is)} with a store that takes nothing never runs a file that was swapped after its check, and forgets it`, async () => {
    const { c, open } = computer('fine')
    const a = open(is)
    c.isStoreShut = true
    // The update's own file is swapped the moment it is marked as checked; a first setup's, between its list and the press.
    let isSwapped = false
    const swap = () => {
      if (!isSwapped) a.files.set(DOWNLOADED, SWAPPED)
      isSwapped = true
    }
    const { set } = a.$.store
    if (is === 'older')
      Object.assign(a.$.store, {
        set: async (key: string, value: never) => {
          if (key === CHECKS) swap()

          return set(key, value)
        },
      })
    await a.look()
    if (is === 'none') swap()
    const before = [...a.w.runs]
    await press(a, 'setup:apply')
    const said = await a.surfaces()
    expect([isSwapped, a.w.runs, said.card.includes(t('setup.error.checksum')), said.buttons]).toEqual([true, before, true, ['setup:retry']])
    // The same file again: it is not taken for checked any more, but got anew.
    a.files.set(DOWNLOADED, SWAPPED)
    await press(a, 'setup:retry')
    await press(a, 'setup:apply')
    expect([a.setup().phase, a.w.downloads]).toEqual(['done', 2])
  })

test('a check the store will not let go of is not trusted again: the next press gets the program anew', async () => {
  const { c, open } = computer('fine')
  const a = open()
  c.store.set(CHECKS, { [INSTALLED]: { size: PROGRAM.length, mtimeMs: c.mtimeMs, sha: SHA } })
  a.files.set(INSTALLED, SWAPPED)
  c.isStoreShut = true
  await a.look()
  await press(a, 'setup:apply')
  expect([(await a.surfaces()).card.includes(t('setup.error.checksum')), a.w.runs, a.w.downloads]).toEqual([true, [], 0])
  await press(a, 'setup:retry')
  await press(a, 'setup:apply')
  expect([a.setup().phase, a.w.runs, a.w.downloads]).toEqual(['done', RUNS.older, 1])
})

for (const what of ['update', 'first', 'remove'] as const)
  test(`${what}: a disk that fails in a way no step foresees is told as a download that did not finish, with a button`, async () => {
    const { open } = computer('fine')
    const a = open(what === 'first' ? 'none' : what === 'remove' ? 'current' : 'older')
    const { exists } = a.$.fs
    let isBroken = true
    Object.assign(a.$.fs, {
      exists: async (file: string) => {
        if (isBroken && file === INSTALLED) throw new Error('EIO: the disk does not answer')

        return exists(file)
      },
    })
    if (what === 'remove') a.put('setup', cardOf({ error: 'notReadyRemove', notReady: { version: NEW, isGivenUp: false } }))
    await a.look().catch(() => undefined)
    if (what !== 'first') await press(a, what === 'remove' ? 'setup:retry' : 'setup:apply').catch(() => undefined)
    const said = await a.surfaces()
    expect([a.setup().phase, said.card.includes(t('setup.error.download')), said.buttons, a.w.runs]).toEqual(['failed', true, ['setup:retry'], []])
    isBroken = false
    await press(a, 'setup:retry')
    expect(a.setup().phase).toBe(what === 'remove' ? 'set' : 'ready')
  })

// ── The automatic update, with something else in the way ──

for (const net of ['tampered', 'blocked'] as const)
  for (const from of ['offered', 'waited for'] as const)
    test(`on, an update that was put off while it was ${from} comes back once as it is ${net}, and not again for the same`, async () => {
      const { c, open } = computer(net)
      const a = open()
      const toasts: string[] = []
      Object.assign(a.$.ui, { toast: (text: string) => void toasts.push(text) })
      setAutoUpdate(true)
      if (from === 'waited for') c.store.set(KEPT, waiting(3, now + 5 * MINUTE))
      a.put('setup', from === 'offered' ? { ...NO_SETUP, phase: 'ready', project: KEY, upgrade, isHidden: true } : cardOf({ upgrade, notReady: { version: NEW, isGivenUp: false }, isHidden: true }))
      const tries = () => (c.store.get(`autoUpdate:${KEY}`) as AutoUpdate | undefined)?.tries
      await pass(12 * MINUTE, [a])
      const said = await a.surfaces()
      const why = t(net === 'tampered' ? 'setup.error.checksum' : 'setup.error.blocked')
      expect([tries(), said.card.includes(why), said.buttons, toasts.length]).toEqual([1, true, ['setup:apply', 'setup:hide'], 1])
      await said.settings.press('setup:hide')
      for (const tried of [2, 3, 3]) {
        // Looked at on the way too: it would be back at any time.
        for (let hours = 0; hours < 25; hours++) {
          await pass(HOUR, [a], 5 * MINUTE)
          expect((await a.surfaces()).card).toBe('')
        }
        expect([tries(), (await a.surfaces()).settings.has('setup:show'), toasts.length]).toEqual([tried, true, 1])
      }
    })

test('on, a store that takes what is written again: the card promises the update by itself again while its files are not there', async () => {
  const { c, open } = computer()
  const a = open()
  setAutoUpdate(true)
  c.store.set(KEPT, waiting(3, now + 5 * MINUTE))
  await a.look()
  const promises = async () => {
    const { card } = await a.surfaces()

    return [card.includes(t('setup.notReady.auto', { version: NEW })), card.includes(t('setup.notReady.press', { version: NEW })), await isGotByItself(a.$)]
  }
  c.isStoreShut = true
  await pass(12 * MINUTE, [a])
  expect(await promises()).toEqual([false, true, false])
  c.isStoreShut = false
  await pass(12 * MINUTE, [a])
  expect([a.setup().error, await promises()]).toEqual(['notReady', [true, false, true]])
})

test('on, a store that stops taking anything as the download ends: the card is not stuck, and Update works', async () => {
  const { c, open } = computer('fine')
  const a = open()
  setAutoUpdate(true)
  await a.look()
  const { run } = a.$.process
  Object.assign(a.$.process, {
    run: async (argv: string[], more: never) => {
      const ran = await run(argv, more)
      if (argv.includes('--output')) c.isStoreShut = true

      return ran
    },
  })
  await pass(12 * MINUTE, [a])
  expect([a.w.updates, a.w.downloads, (await a.surfaces()).buttons]).toEqual([0, 1, ['setup:apply', 'setup:hide']])
  await press(a, 'setup:apply')
  expect([a.w.updates, a.setup().phase]).toEqual([1, 'done'])
})

// ── Whatever fails while the card says that something goes on ──

type Call = (...args: never[]) => Promise<unknown>
/** Every call of the engine goes through `through`, by its name (`fs.stat`), but for what only draws. */
function tap({ $ }: Window, through: (name: string, call: () => Promise<unknown>, args: unknown[]) => Promise<unknown>) {
  for (const [part, calls] of Object.entries($ as unknown as Record<string, Record<string, Call>>)) {
    if (part === 'plugin') continue
    for (const [name, call] of Object.entries(calls)) if (typeof call === 'function' && name !== 'resolve') calls[name] = (...args) => through(`${part}.${name}`, () => call(...args), args)
  }
}

/** The same computer with Linux on it: the system's own programs are elsewhere, and two more of them are asked. */
function onLinux(a: Window) {
  const { info } = a.$.session
  const { run } = a.$.process
  const { fetch } = a.$.http
  a.files.set('/usr/bin/curl', 'ELF')
  Object.assign(a.$.session, { info: async () => ({ ...(await info()), platform: 'linux' }) })
  Object.assign(a.$.http, {
    fetch: async (url: string, more: never) => {
      const got = await fetch(url, more)

      return { ...got, text: got.text.replace('windows-x64.exe', 'linux-x64') }
    },
  })
  Object.assign(a.$.process, {
    run: async ([program, ...args]: string[], more: never) => {
      if (/uname$|chmod$/.test(program!)) return { exitCode: 0, stdout: 'x86_64', stderr: '' }

      return run([program!.replace('/usr/bin/curl', 'curl.exe'), ...args], more)
    },
  })
}

/** The ways something goes on, each from a card at rest: how it gets there, the act itself, and how the card ends. */
const FLOWS = {
  'the list of a first setup': { is: 'none', before: async () => undefined, act: (a: Window) => a.look(), ends: 'ready', runs: RUNS.none.slice(0, 1) },
  'a first setup': { is: 'none', before: (a: Window) => a.look(), act: (a: Window) => applySetup(a.$, PATH, KEY), ends: 'done', runs: RUNS.none },
  'an update': { is: 'older', before: (a: Window) => a.look(), act: (a: Window) => applySetup(a.$, PATH, KEY), ends: 'done', runs: RUNS.older },
  'a removal': { is: 'current', before: (a: Window) => a.look(), act: (a: Window) => removeSetup(a.$, PATH, KEY), ends: 'removed', runs: ['uninstall --yes --json'] },
} as const
type Flow = keyof typeof FLOWS
const ALL = Object.keys(FLOWS) as Flow[]

for (const [flow, system] of [...ALL.map(one => [one, 'Windows'] as const), ['the list of a first setup', 'Linux'] as const])
  for (const how of ['answers with an error', 'throws at once'] as const)
    test(`${flow}, on ${system}: whichever call of the engine ${how}, once, the card does not go on saying that it is at it, and can be pressed`, async () => {
      const { is, before, act, ends, runs } = FLOWS[flow]
      for (let nth = 0, isOver = false; !isOver; nth++) {
        const { open } = computer('fine')
        const a = open(is)
        if (system === 'Linux') onLinux(a)
        await before(a)
        const rest = a.setup().phase
        let count = 0
        let failed = ''
        let isOn = true
        tap(a, (name, call) => {
          if (!isOn || count++ !== nth) return call()
          failed = name
          if (how === 'throws at once') throw new Error('EIO')

          return Promise.reject(new Error('EIO'))
        })
        await act(a).catch(() => undefined)
        isOn = false
        isOver = !failed
        const { phase } = a.setup()
        const at = `${nth} ${failed}`
        if (isOver) expect([at, phase, a.w.runs, a.w.downloads]).toEqual([at, ends, runs, 1])
        // It had not begun (the card is as it was), it did not finish, and says so, or it did all the same.
        expect([at, [rest, 'failed', ends].includes(phase)]).toEqual([at, true])
        // The store alone is no reason not to, nor to say that the file is another one, nor to get it twice.
        if (/^store/.test(failed) && how === 'answers with an error') expect([at, phase, a.w.downloads]).toEqual([at, ends, 1])
        if (phase !== 'failed') continue
        const said = await a.surfaces()
        expect([at, said.buttons, said.card.length > 0]).toEqual([at, ['setup:retry'], true])
        // Once what failed answers again, the same buttons bring it to its end.
        await press(a, 'setup:retry')
        if (a.setup().phase === 'ready') await press(a, 'setup:apply')
        expect([at, is === 'current' ? ['set', 'done', 'removed'].includes(a.setup().phase) : a.setup().phase]).toEqual([at, is === 'current' ? true : 'done'])
      }
    })

test('a lookup of curl that fails is told, with a button, in all three', async () => {
  for (const flow of ALL) {
    const { is, before, act } = FLOWS[flow]
    const { open } = computer('fine')
    const a = open(is)
    await before(a)
    let isBroken = true
    tap(a, (name, call, [file]) => (isBroken && name === 'fs.exists' && /curl\.exe$/.test(String(file)) ? Promise.reject(new Error('EIO')) : call()))
    await act(a).catch(() => undefined)
    isBroken = false
    const said = await a.surfaces()
    expect([flow, a.setup().phase, said.card.includes(t('setup.error.download')), said.buttons, a.w.runs.length]).toEqual([flow, 'failed', true, ['setup:retry'], flow === 'a first setup' ? 1 : 0])
  }
})

// ── What is known of a file, where the store cannot be read, or says something else ──

for (const flow of ALL)
  test(`${flow}: a store that cannot be read any more once the program is checked changes nothing: one download, and no word of another file`, async () => {
    for (const times of [1, Infinity]) {
      const { is, before, act, ends, runs } = FLOWS[flow]
      const { open } = computer('fine')
      const a = open(is)
      let left = 0
      // The wait for the release is forgotten right after the program was marked as checked.
      tap(a, (name, call, [key]) => {
        if (name === 'store.delete' && key === KEPT) left = times
        if (name === 'store.get' && key === CHECKS && left-- > 0) return Promise.reject(new Error('EBUSY'))

        return call()
      })
      await before(a)
      await act(a)
      expect([times, a.setup().phase, a.w.runs, a.w.downloads]).toEqual([times, ends, runs, 1])
    }
  })

test('a file another window does not trust any more is got anew, whatever this one remembers of it, also where the store then cannot be read', async () => {
  for (const isReadable of [true, false]) {
    const { c, open } = computer('fine')
    const a = open('none')
    await a.look()
    expect(a.w.downloads).toBe(1)
    c.store.set(CHECKS, {})
    let looks = 0
    tap(a, (name, call, [key]) => (name === 'store.get' && key === CHECKS && looks++ && !isReadable ? Promise.reject(new Error('EBUSY')) : call()))
    await press(a, 'setup:apply')
    expect([isReadable, a.setup().phase, a.w.downloads]).toEqual([isReadable, 'done', 2])
  }
})

test('a file another window has checked anew goes by that one’s check, not by what this one remembers', async () => {
  const { c, open } = computer('fine')
  const a = open('none')
  await a.look()
  c.store.set(CHECKS, { [DOWNLOADED]: { size: PROGRAM.length, mtimeMs: c.mtimeMs, sha: 'acme' } })
  const before = [...a.w.runs]
  await press(a, 'setup:apply')
  expect([(await a.surfaces()).card.includes(t('setup.error.checksum')), a.w.runs]).toEqual([true, before])
})

const OTHER = { 'C:/data/core/auto-acme-project-pm-1.2.0.exe': { size: 5, mtimeMs: 5, sha: 'acme' } }
for (const what of ['marked', 'forgotten'] as const)
  test(`the other files’ checks stay as one is ${what}, also where the store cannot be read at that moment`, async () => {
    for (const isReadable of [true, false]) {
      const { c, open } = computer('fine')
      const a = open()
      c.store.set(CHECKS, { ...OTHER, ...(what === 'forgotten' ? { [INSTALLED]: { size: PROGRAM.length, mtimeMs: c.mtimeMs, sha: SHA } } : {}) })
      if (what === 'forgotten') a.files.set(INSTALLED, SWAPPED)
      await a.look()
      // The whole file is read right before it is marked, or forgotten.
      let hasRead = false
      tap(a, (name, call, [key]) => {
        if (name === 'fs.read' && (key === INSTALLED || key === DOWNLOADED)) hasRead = true

        return hasRead && !isReadable && name === 'store.get' && key === CHECKS ? Promise.reject(new Error('EBUSY')) : call()
      })
      await press(a, 'setup:apply')
      expect([isReadable, a.setup().phase, c.store.get(CHECKS)]).toEqual([isReadable, what === 'marked' ? 'done' : 'failed', expect.objectContaining(OTHER)])
    }
  })

test('a file that was swapped while the store gave no answer is not trusted once it does, though the store still has its check', async () => {
  const { c, open } = computer('fine')
  const a = open()
  c.store.set(CHECKS, { [INSTALLED]: { size: PROGRAM.length, mtimeMs: c.mtimeMs, sha: SHA } })
  a.files.set(INSTALLED, SWAPPED)
  await a.look()
  let isShut = false
  tap(a, (name, call, [file]) => {
    if (name === 'fs.read' && file === INSTALLED) isShut = true

    return isShut && /^store/.test(name) ? Promise.reject(new Error('EBUSY')) : call()
  })
  await press(a, 'setup:apply')
  expect([(await a.surfaces()).card.includes(t('setup.error.checksum')), a.w.runs, a.w.downloads]).toEqual([true, [], 0])
  tap(a, (_name, call) => {
    isShut = false

    return call()
  })
  expect(c.store.get(CHECKS)).toHaveProperty([INSTALLED])
  await press(a, 'setup:retry')
  await press(a, 'setup:apply')
  expect([a.setup().phase, a.w.runs, a.w.downloads]).toEqual(['done', RUNS.older, 1])
})

// ── Read afresh before it is run ──

test('the list of a first setup is not read from a program that was swapped since its check', async () => {
  const { c, open } = computer('fine')
  const a = open('none')
  c.store.set(CHECKS, { [DOWNLOADED]: { size: PROGRAM.length, mtimeMs: c.mtimeMs, sha: SHA } })
  a.files.set(DOWNLOADED, SWAPPED)
  await a.look()
  const said = await a.surfaces()
  expect([said.card.includes(t('setup.error.checksum')), said.buttons, a.w.runs, a.w.downloads]).toEqual([true, ['setup:retry'], [], 0])
  await press(a, 'setup:retry')
  expect([a.setup().phase, a.w.runs, a.w.downloads]).toEqual(['ready', ['init --json'], 1])
})

for (const flow of [...ALL, 'an update by itself'] as const)
  for (const isHere of [true, false])
    test(`${flow}, ${isHere ? 'with a program checked before' : 'with a download'}: each start of the core comes after the whole program was read, and a download is not read twice for one start`, async () => {
      const { c, open } = computer('fine')
      const a = open(flow === 'an update by itself' ? 'older' : FLOWS[flow].is)
      if (isHere) {
        c.store.set(CHECKS, { [INSTALLED]: { size: PROGRAM.length, mtimeMs: c.mtimeMs, sha: SHA } })
        a.files.set(INSTALLED, PROGRAM)
      }
      let reads = 0
      const starts: number[] = []
      tap(a, (name, call, [first]) => {
        if (name === 'fs.read' && (first === INSTALLED || /\/core\/(auto-.*)?project-pm-/.test(String(first)))) reads++
        if (name === 'process.run' && /project-pm-[\d.]+\.exe$/.test((first as string[])[0]!)) {
          starts.push(reads)
          reads = 0
        }

        return call()
      })
      if (flow === 'an update by itself') {
        setAutoUpdate(true)
        await a.look()
        await pass(12 * MINUTE, [a])
      } else {
        await FLOWS[flow].before(a)
        await FLOWS[flow].act(a)
      }
      expect([starts.length, starts.every(n => n > 0)]).toEqual([flow === 'an update by itself' ? 1 : FLOWS[flow].runs.length, true])
      if (flow === 'the list of a first setup') expect(starts).toEqual([1])
    })

// ── All that the store may do with what is kept of a check ──

const READS = ['reads', 'fails to read', 'always reads as empty'] as const
const WRITES = ['keeps it', 'fails to write', 'says it wrote and did not', 'has it written over at once', 'has it written over later', 'has it taken back later'] as const
/** The store of `a` as `read` and `write` say. What another window does (the last three), it does once. */
function storeThat({ c }: ReturnType<typeof computer>, a: Window, read: (typeof READS)[number], write: (typeof WRITES)[number]) {
  let isDone = false
  // Written from what that window had read before this one wrote.
  const byOther = (now: object) => {
    if (!isDone) c.store.set(CHECKS, now)
    isDone = true
  }
  let hasWritten = false
  tap(a, async (name, call, [key]) => {
    // The wait for the release is forgotten right after the program is marked as checked.
    if (name === 'store.delete' && key === KEPT && hasWritten) {
      if (write === 'has it written over later') byOther(OTHER)
      if (write === 'has it taken back later') byOther({ ...OTHER, [DOWNLOADED]: null })
    }
    if (key !== CHECKS) return call()
    if (name === 'store.get' && read === 'fails to read') throw new Error('EBUSY')
    if (name === 'store.get' && read === 'always reads as empty') return undefined
    if (name !== 'store.set') return call()
    hasWritten = true
    if (write === 'fails to write') throw new Error('EROFS')
    if (write === 'says it wrote and did not') return undefined
    const got = await call()
    if (write === 'has it written over at once') byOther(OTHER)

    return got
  })
}

/** How often the program is got up to the first end: once, but where the store has taken it back, or has lost it before a first setup begins. */
const downloadsOf = (flow: Flow, read: (typeof READS)[number], write: (typeof WRITES)[number]) => (read === 'reads' && (write === 'has it taken back later' || (write === 'has it written over later' && flow === 'a first setup')) ? 2 : 1)

for (const flow of ['an update', 'a first setup', 'a removal'] as const)
  for (const read of READS)
    for (const write of WRITES) {
      const { is, before, act, ends } = FLOWS[flow]
      // Taken back while an update or a removal is at it: not run, and said. A first setup finds out as it begins, and gets it anew.
      const isRefused = read === 'reads' && write === 'has it taken back later' && flow !== 'a first setup'
      // What has begun goes on without the record, but the next press does not go by a program that the store has no check of.
      const isLost = read === 'reads' && write === 'has it written over later' && flow !== 'a first setup'
      const again = async (a: Window) => {
        await press(a, 'setup:retry')
        if (a.setup().phase !== ends) await act(a)
      }
      test(`${flow}, a store that ${read} and ${write}: ${isRefused ? 'not run, and said; 重試 gets it anew' : 'done at the first press'}`, async () => {
        const one = computer('fine')
        const a = one.open(is)
        storeThat(one, a, read, write)
        await before(a)
        const list = [...a.w.runs]
        await act(a)
        if (isRefused) {
          expect([a.setup().error, a.w.runs, a.w.downloads]).toEqual(['checksum', list, 1])
          await again(a)
        }
        expect([a.setup().phase, a.setup().error, a.w.downloads]).toEqual([ends, null, downloadsOf(flow, read, write)])
      })

      test(`${flow}, a store that ${read} and ${write}: 重試 after the core gave no answer ${isLost ? 'gets the program once more, and ends' : 'does not get the program again'}`, async () => {
        const one = computer('fine')
        const a = one.open(is)
        storeThat(one, a, read, write)
        await before(a)
        let hasFailed = false
        const starts = (args: unknown) => /project-pm-[\d.]+\.exe$/.test((args as string[])[0]!)
        tap(a, async (name, call, [argv]) => {
          if (hasFailed || name !== 'process.run' || !starts(argv)) return call()
          hasFailed = true

          return { exitCode: 0, stdout: '', stderr: '' }
        })
        await act(a)
        if (isRefused) await again(a)
        expect([hasFailed, a.setup().phase, a.setup().error]).toEqual([true, 'failed', flow === 'a removal' ? 'remove' : 'init'])
        await again(a)
        expect([a.setup().phase, a.setup().error, a.w.downloads]).toEqual([ends, null, downloadsOf(flow, read, write) + (isLost ? 1 : 0)])
      })
    }

for (const flow of ALL)
  test(`${flow}: an answer of the core that makes no sense is told as what did not finish, and not as a download`, async () => {
    const { is, before, act } = FLOWS[flow]
    const { open } = computer('fine')
    const a = open(is)
    await before(a)
    tap(a, async (name, call, [argv]) => (name === 'process.run' && /project-pm-[\d.]+\.exe$/.test((argv as string[])[0]!) ? { exitCode: 0 } : call()))
    await act(a)
    expect([a.setup().phase, a.setup().error, (await a.surfaces()).buttons]).toEqual(['failed', flow === 'a removal' ? 'remove' : 'init', ['setup:retry']])
  })

for (const flow of ['an update', 'a removal'] as const)
  test(`${flow}: another window’s write that brings back what the store had of the program before is not that window’s word on it`, async () => {
    const { is, before, act, ends } = FLOWS[flow]
    const one = computer('fine')
    const a = one.open(is)
    const old = { ...OTHER, [DOWNLOADED]: null }
    one.c.store.set(CHECKS, old)
    let isMarked = false
    tap(a, async (name, call, [key]) => {
      if (name === 'store.delete' && key === KEPT && isMarked) one.c.store.set(CHECKS, old)
      if (name === 'store.set' && key === CHECKS) isMarked = true

      return call()
    })
    await before(a)
    await act(a)
    expect([isMarked, a.setup().phase, a.setup().error, a.w.downloads]).toEqual([true, ends, null, 1])
  })

test('a program found to be another one stays untrusted, also where another window’s write brings its old check back', async () => {
  const { c, open } = computer('fine')
  const a = open('none')
  await a.look()
  const old = c.store.get(CHECKS)
  const before = [...a.w.runs]
  a.files.set(DOWNLOADED, SWAPPED)
  await press(a, 'setup:apply')
  expect([a.setup().error, a.w.runs]).toEqual(['checksum', before])
  c.store.set(CHECKS, old)
  // As large and as old as the one that was checked: only its SHA-256 tells.
  a.files.set(DOWNLOADED, SWAPPED)
  await press(a, 'setup:retry')
  expect([a.setup().phase, a.setup().error, a.w.downloads]).toEqual(['ready', null, 2])
})

test('that a program is another one is written down for the other windows, and the other files’ checks stay', async () => {
  const { c, open } = computer('fine')
  const a = open('none')
  await a.look()
  c.store.set(CHECKS, { ...OTHER, ...(c.store.get(CHECKS) as object) })
  a.files.set(DOWNLOADED, SWAPPED)
  await press(a, 'setup:apply')
  expect([a.setup().error, c.store.get(CHECKS)]).toEqual(['checksum', { ...OTHER, [DOWNLOADED]: null }])
})

// ── T-251: the rest of what may go wrong ──

/** What is said of a removal that did not finish, in all three places, whatever the reason. */
const REMOVAL = { 'zh-TW': '移除設定沒有完成', en: 'Removing the setup didn’t finish' }
for (const lang of LANGS)
  for (const net of ['offline', 'blocked', 'down', 'tampered'] as const)
    for (const from of ['set up before', 'just updated'] as const)
      test(`a removal (${from}) that is ${net} is told as a removal in all three places, and not as a setup or an update (${lang})`, async () => {
        const { c, open } = computer('fine')
        const a = open(from === 'just updated' ? 'older' : 'current')
        setLang(lang)
        await a.look()
        if (from === 'just updated') await press(a, 'setup:apply')
        c.net = net
        c.store.clear()
        a.files.delete(DOWNLOADED)
        await removeSetup(a.$, PATH, KEY)
        const error = net === 'down' ? 'download' : net === 'tampered' ? 'checksum' : net
        const said = await a.surfaces()
        expect([a.setup().phase, a.setup().error, said.buttons]).toEqual(['failed', error, ['setup:retry']])
        expect([said.card, said.work, said.band].map(words => words.includes(REMOVAL[lang]))).toEqual([true, true, true])
        expect(said.card).toContain(t(`setup.error.${error}`))
        for (const words of [said.card, said.work, said.band].map(all => all.replace(REMOVAL[lang], ''))) for (const key of ['ask.setupFailed', 'ask.updateFailed', 'setup.manual'] as const) expect(words).not.toContain(t(key, { to: NEW, url: 'https://github.com/AudiChang-hub/claude-project-pm/releases' }))
        // Once it is over, a setup that fails is one again.
        await press(a, 'setup:retry')
        expect([a.setup().phase, a.setup().isRemoval]).toEqual(['set', undefined])
      })

for (const net of ['offline', 'blocked'] as const)
  test(`on, ${net}, and then the clock is put back five days: tried again at once, and no more often than before`, async () => {
    const { c, open } = computer(net)
    const a = open()
    setAutoUpdate(true)
    await pass(12 * MINUTE, [a])
    const record = () => c.store.get(`autoUpdate:${KEY}`) as AutoUpdate
    const tries = net === 'blocked' ? 1 : 0
    expect([record().error, record().tries]).toEqual([net, tries])
    const { asks } = c
    now -= 5 * DAY
    await pass(12 * MINUTE, [a])
    // Once, and then as far apart as ever: an hour, or a day and three times in all.
    expect([c.asks, record().tries, record().nextAt - now <= (net === 'blocked' ? DAY : HOUR)]).toEqual([asks + 1, tries * 2, true])
    if (net === 'blocked') {
      for (let nth = 0; nth < 4; nth++) {
        now -= 5 * DAY
        await pass(12 * MINUTE, [a])
      }
      expect([c.asks, record().tries]).toEqual([asks + 2, 3])
      return
    }
    c.net = 'fine'
    now -= 5 * DAY
    await pass(12 * MINUTE, [a])
    expect([a.w.updates, a.setup().phase]).toEqual([1, 'done'])
  })

for (const lang of LANGS)
  for (const net of ['offline', 'blocked', 'down'] as const)
    test(`off, an update that was put off and then is ${net}: called back, it says why, and the next press says it no more (${lang})`, async () => {
      const { c, open } = computer()
      const a = open()
      c.store.set(KEPT, waiting(3, now + 5 * MINUTE))
      await a.look()
      setLang(lang)
      a.put('setup', { ...a.setup(), isHidden: true })
      c.net = net
      await pass(12 * MINUTE, [a])
      const why = t(net === 'down' ? 'setup.error.download' : `setup.error.${net}`)
      // Put off, it stays so, and calls for nobody.
      const hidden = await a.surfaces()
      expect([hidden.card, hidden.work, hidden.settings.has('setup:show')]).toEqual(['', '', true])
      await press(a, 'setup:show')
      const said = await a.surfaces()
      expect([said.card.includes(why), said.buttons]).toEqual([true, ['setup:apply', 'setup:hide']])
      await press(a, 'setup:apply')
      expect([a.setup().phase, a.setup().trouble]).toEqual(['failed', undefined])
      c.net = 'fine'
      await press(a, 'setup:retry')
      if (a.setup().phase === 'ready') await press(a, 'setup:apply')
      expect([a.setup().phase, a.setup().trouble, (await a.surfaces()).card.includes(why)]).toEqual(['done', undefined, false])
    })

test('on, an update that was put off and then is offline: called back, it says why', async () => {
  const { c, open } = computer('offline')
  const a = open()
  setAutoUpdate(true)
  await a.look()
  await press(a, 'setup:hide')
  await pass(12 * MINUTE, [a])
  expect([c.asks > 0, a.setup().isHidden]).toEqual([true, true])
  await press(a, 'setup:show')
  expect((await a.surfaces()).card).toContain(t('setup.error.offline'))
})

/** Reading the program fails `times` times once it has been checked: as its SHA-256 is read afresh. */
function unreadable(a: Window, times = 1) {
  let isChecked = false
  const left = { times }
  tap(a, (name, call, [file]) => {
    if (name === 'store.delete' && file === KEPT) isChecked = true
    if (isChecked && name === 'fs.read' && /project-pm-[\d.]+\.exe$/.test(String(file)) && left.times-- > 0) return Promise.reject(new Error('EBUSY'))

    return call()
  })
}
const UNREAD = { 'zh-TW': '讀不到檔案，請再試一次。', en: 'The file can’t be read. Please try again.' }

for (const flow of ['an update', 'a first setup', 'a removal'] as const)
  for (const lang of LANGS)
    test(`${flow}: a program that cannot be read once, right before it is run, is not run, and is not called another file; 重試 does not get it again (${lang})`, async () => {
      const { is, before, act, ends, runs } = FLOWS[flow]
      const { c, open } = computer('fine')
      const a = open(is)
      await before(a)
      setLang(lang)
      const list = [...a.w.runs]
      // A first setup's program was checked as its changes were listed.
      unreadable(a)
      if (flow === 'a first setup') await a.$.store.delete(KEPT)
      await act(a)
      const said = await a.surfaces()
      expect([a.setup().error, said.card.includes(UNREAD[lang]), said.card.includes(t('setup.error.checksum')), said.buttons, a.w.runs]).toEqual(['unread', true, false, ['setup:retry'], list])
      expect([a.files.get(DOWNLOADED), (c.store.get(CHECKS) as Record<string, { sha: string }>)[DOWNLOADED]?.sha]).toEqual([PROGRAM, SHA])
      await press(a, 'setup:retry')
      if (a.setup().phase !== ends) await act(a)
      expect([a.setup().phase, a.w.downloads, a.w.runs.at(-1)]).toEqual([ends, 1, runs.at(-1)])
    })

test('a program whose reading fails once right after it came, or where init put it, is read again: no second download', async () => {
  for (const where of [DOWNLOADED, INSTALLED]) {
    const { open } = computer('fine')
    const a = open()
    if (where === INSTALLED) a.files.set(INSTALLED, PROGRAM)
    let left = 1
    tap(a, (name, call, [file]) => (name === 'fs.read' && file === where && left-- > 0 ? Promise.reject(new Error('EBUSY')) : call()))
    await a.look()
    await press(a, 'setup:apply')
    expect([where, left < 1, a.setup().phase, a.w.downloads]).toEqual([where, true, 'done', where === INSTALLED ? 0 : 1])
  }
})

test('a program that cannot be read at all after it came is told so, and not run', async () => {
  const { open } = computer('fine')
  const a = open()
  tap(a, (name, call, [file]) => (name === 'fs.read' && file === DOWNLOADED ? Promise.reject(new Error('EBUSY')) : call()))
  await a.look()
  await press(a, 'setup:apply')
  expect([a.setup().error, a.w.runs]).toEqual(['unread', []])
})

test('on, a program that cannot be read right before it is run: three tries, a day apart, by one download, and none of them runs it', async () => {
  const { c, open } = computer('fine')
  const a = open()
  setAutoUpdate(true)
  await a.look()
  unreadable(a, Infinity)
  const tries = () => c.store.get(`autoUpdate:${KEY}`) as AutoUpdate
  await pass(12 * MINUTE, [a])
  expect([tries().error, tries().tries, (await a.surfaces()).card.includes(t('setup.error.unread'))]).toEqual(['unread', 1, true])
  await pass(6 * DAY, [a], 5 * MINUTE)
  expect([tries().tries, a.w.runs, a.w.downloads]).toEqual([3, [], 1])
})

test('on, a program that could not be read once is updated to at the next try, without another download', async () => {
  const { open } = computer('fine')
  const a = open()
  setAutoUpdate(true)
  unreadable(a)
  await pass(25 * HOUR, [a], 5 * MINUTE)
  expect([a.w.updates, a.w.downloads, a.setup().phase]).toEqual([1, 1, 'done'])
})

// What fails is any call of the engine, and then the next write or two of its state: how the card is told that it failed.
for (const flow of ALL)
  for (const more of [1, 2])
    test(`${flow}: whichever call fails, and then the ${more === 1 ? 'next write' : 'next two writes'} of the card too, it does not stay as if it went on`, async () => {
      const { is, before, act, ends } = FLOWS[flow]
      for (let nth = 0, isOver = false; !isOver; nth++) {
        const { open } = computer('fine')
        const a = open(is)
        await before(a)
        const rest = a.setup().phase
        let count = 0
        let failed = ''
        let left = more
        tap(a, (name, call, [atom]) => {
          if (!failed && count++ === nth) failed = name
          else if (!failed || left < 1 || name !== 'state.set' || (atom as { key: string }).key !== 'setup') return call()
          else left--

          return Promise.reject(new Error('EIO'))
        })
        await act(a).catch(() => undefined)
        isOver = !failed
        expect([nth, failed, [rest, 'failed', ends].includes(a.setup().phase)]).toEqual([nth, failed, true])
      }
    })

const LEFT = ['Acme: SKILL.md was kept, for you changed it', 'Acme: delete it yourself when you do not need it']
test('a removal that worked, and whatever small step after it fails: what was not put back, and what to do about it, is still told', async () => {
  let fails = 0
  for (let nth = 0, isOver = false; !isOver; nth++) {
    const { open } = computer('fine')
    const a = open('current')
    await a.look()
    let isRemoved = false
    let count = 0
    let failed = ''
    tap(a, async (name, call, [argv]) => {
      if (isRemoved && !failed && count++ === nth) {
        failed = name
        throw new Error('EIO')
      }
      if (name !== 'process.run' || (argv as string[])[1] !== 'uninstall') return call()
      await call()
      isRemoved = true

      return { exitCode: 0, stdout: JSON.stringify({ undone: 6, notes: LEFT, failed: [] }), stderr: '' }
    })
    await removeSetup(a.$, PATH, KEY)
    isRemoved = false
    isOver = !failed
    if (failed) fails++
    const { settings } = await a.surfaces()
    expect([nth, failed, a.setup().phase, LEFT.map(line => settings.words().includes(line))]).toEqual([nth, failed, 'removed', [true, true]])
  }
  expect(fails).toBeGreaterThan(5)
})

test('a removal that worked where no notice can be shown: the card itself tells what was not put back', async () => {
  const { open } = computer('fine')
  const a = open('current')
  await a.look()
  let isShut = true
  tap(a, async (name, call, [first]) => {
    if (isShut && name.startsWith('state.') && (first as { key: string }).key === 'notice') throw new Error('EIO')
    if (name !== 'process.run' || (first as string[])[1] !== 'uninstall') return call()
    await call()

    return { exitCode: 0, stdout: JSON.stringify({ undone: 6, notes: LEFT, failed: [] }), stderr: '' }
  })
  await removeSetup(a.$, PATH, KEY)
  isShut = false
  const { card } = await a.surfaces()
  expect([a.setup().phase, a.setup().notes, LEFT.map(line => card.includes(line))]).toEqual(['removed', LEFT, [true, true]])
})

for (const what of ['session.info', 'uname', 'uname, with an exit code'] as const)
  for (const flow of ALL)
    test(`${flow}: a computer that does not say what it is (${what}) however often it is asked is not one without a version, and can be tried again`, async () => {
      const { is, before, act, ends } = FLOWS[flow]
      const { open } = computer('fine')
      const a = open(is)
      onLinux(a)
      await before(a)
      let isBroken = true
      tap(a, (name, call, [argv]) => {
        const isAsked = what === 'session.info' ? name === what : name === 'process.run' && /uname$/.test((argv as string[])[0]!)
        if (!isBroken || !isAsked) return call()

        return what === 'uname, with an exit code' ? Promise.resolve({ exitCode: 1, stdout: '', stderr: '' }) : Promise.reject(new Error('EAGAIN'))
      })
      await act(a)
      const said = await a.surfaces()
      expect([a.setup().error, said.card.includes(t('setup.error.platform')), said.buttons]).toEqual(['download', false, ['setup:retry']])
      isBroken = false
      await press(a, 'setup:retry')
      if (a.setup().phase !== ends) await act(a)
      expect(a.setup().phase).toBe(ends)
    })

test('a computer that says what it is, and that there is no program for, still says so', async () => {
  for (const [platform, machine] of [['linux', 'riscv64'], ['freebsd', 'amd64']]) {
    const { open } = computer('fine')
    const a = open('none')
    onLinux(a)
    tap(a, async (name, call, [argv]) => (name === 'session.info' ? { platform, isHosted: false } : name === 'process.run' && /uname$/.test((argv as string[])[0]!) ? { exitCode: 0, stdout: machine, stderr: '' } : call()))
    await a.look()
    expect([a.setup().error, a.w.downloads]).toEqual(['platform', 0])
  }
})

for (const flow of ALL)
  test(`${flow}: a store whose checks are no list of files is taken as one that has none`, async () => {
    for (const odd of ['acme', '', 5, 0, true, false, ['acme'], [], null, { [DOWNLOADED]: 'acme', [INSTALLED]: 5 }]) {
      const { is, before, act, ends, runs } = FLOWS[flow]
      const { c, open } = computer('fine')
      const a = open(is)
      c.store.set(CHECKS, odd)
      await before(a)
      await act(a)
      const at = JSON.stringify(odd)
      expect([at, a.setup().phase, a.w.runs, a.w.downloads]).toEqual([at, ends, runs, 1])
      const kept = c.store.get(CHECKS) as Record<string, { sha: string }>
      expect([at, kept[DOWNLOADED]?.sha, Object.keys(kept).filter(file => !file.endsWith('.exe'))]).toEqual([at, SHA, []])
    }
  })

/** What the core may answer that is none, though its exit code is 0. `{}` is one only where it is to say how something went: a list of changes may have none. */
const ODD = [[], ['acme'], 5, 'acme', null, {}, { changes: 'acme', notes: [], failed: 'acme', state: 5 }, { changes: [5], notes: [], failed: [5], state: ['updated'] }, { changes: [], notes: 'acme', failed: [], state: 'updated', lines: [] }, { changes: [], notes: [], failed: null, state: 'updated', lines: 'acme' }]
/** The core answers `verb` with `said`, and does nothing. */
function answering(a: Window, verb: (args: string) => boolean, said: unknown) {
  const held = { isOn: true }
  tap(a, async (name, call, [argv]) => (held.isOn && name === 'process.run' && /project-pm-[\d.]+\.exe$/.test((argv as string[])[0]!) && verb((argv as string[]).slice(1).join(' ')) ? { exitCode: 0, stdout: JSON.stringify(said), stderr: '' } : call()))

  return held
}

for (const [flow, verb] of [['the list of a first setup', 'init --json'], ['a first setup', 'init --json'], ['a first setup', 'init --yes --json'], ['an update', 'update'], ['a removal', 'uninstall --yes --json']] as const)
  test(`${flow}: an answer to ${verb} that makes no sense is none, and is never taken for done`, async () => {
    for (const said of ODD.filter(one => verb !== 'init --json' || JSON.stringify(one) !== '{}')) {
      const { is, before, act, ends } = FLOWS[flow]
      const { open } = computer('fine')
      const a = open(is)
      await before(a)
      const held = answering(a, args => args === verb, said)
      await act(a)
      const at = JSON.stringify(said)
      const { card, buttons } = await a.surfaces()
      expect([at, a.setup().phase, a.setup().error, buttons]).toEqual([at, 'failed', flow === 'a removal' ? 'remove' : 'init', ['setup:retry']])
      if (flow === 'an update') expect([at, card.includes(t('auto.noAnswer'))]).toEqual([at, true])
      held.isOn = false
      await press(a, 'setup:retry')
      if (a.setup().phase !== ends) await act(a)
      expect([at, a.setup().phase]).toEqual([at, ends])
    }
  })

test('on, an answer to the update that makes no sense is none, and is never taken for done', async () => {
  for (const said of ODD) {
    const { c, open } = computer('fine')
    const a = open()
    setAutoUpdate(true)
    await a.look()
    answering(a, args => args === 'update', said)
    await pass(12 * MINUTE, [a])
    const at = JSON.stringify(said)
    const { error, tries } = (c.store.get(`autoUpdate:${KEY}`) ?? {}) as Partial<AutoUpdate>
    expect([at, error, tries, a.setup().phase, (await a.surfaces()).card.includes(t('auto.noAnswer'))]).toEqual([at, 'init', 1, 'ready', true])
  }
})

for (const flow of ['an update', 'a first setup', 'a removal'] as const)
  for (const [had, before] of [['an older check of the program', { size: 7, mtimeMs: 7, sha: 'acme' }], ['a word that it is not to be trusted', null]] as const)
    for (const [what, gone] of [['all that was kept of any file', undefined], ['what was kept of this one', {}]] as const)
      test(`${flow}: a store that had ${had}, and that loses ${what} once it is checked, does not stop it`, async () => {
        const { is, act, ends } = FLOWS[flow]
        const { c, open } = computer('fine')
        const a = open(is)
        c.store.set(CHECKS, { ...OTHER, [DOWNLOADED]: before })
        const lose = () => void (gone ? c.store.set(CHECKS, OTHER) : c.store.delete(CHECKS))
        let isMarked = false
        tap(a, async (name, call, [key]) => {
          if (name === 'store.set' && key === CHECKS) isMarked = true
          if (name === 'store.delete' && key === KEPT && isMarked) lose()

          return call()
        })
        await FLOWS[flow].before(a)
        await act(a)
        // A first setup begins anew with the press: what the store has lost by then is got once more.
        expect([isMarked, a.setup().phase, a.setup().error, a.w.downloads]).toEqual([true, ends, null, flow === 'a first setup' ? 2 : 1])
      })

for (const flow of ALL)
  test(`${flow}: a download that is another file than the published one is emptied`, async () => {
    const { is, before, act } = FLOWS[flow]
    const { c, open } = computer('fine')
    const a = open(is)
    await before(a)
    c.net = 'tampered'
    c.store.clear()
    await act(a)
    expect([a.setup().error, a.files.get(DOWNLOADED)]).toEqual(['checksum', ''])
  })

test('a program that is another file by the time it is to run is emptied where the mod got it, and left where init put it', async () => {
  for (const where of [DOWNLOADED, INSTALLED]) {
    const { c, open } = computer('fine')
    const a = open()
    c.store.set(CHECKS, { [where]: { size: PROGRAM.length, mtimeMs: c.mtimeMs, sha: SHA } })
    a.files.set(where, SWAPPED)
    await a.look()
    await press(a, 'setup:apply')
    expect([where, a.setup().error, a.w.runs, a.files.get(where)]).toEqual([where, 'checksum', [], where === DOWNLOADED ? '' : SWAPPED])
  }
})
