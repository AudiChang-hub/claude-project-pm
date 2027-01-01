// A release whose files GitHub does not have yet (T-206, hooks/setup.ts NOT_READY): what the setup card, the board's Work
// page and the words above the input say of it, which are to be the same, and how often GitHub is asked, over days and in
// several windows at once. The engine is pretended from memory (acme.ts), down to the clock. Single windows, on the plugin
// test host, are in autoupdate.test.ts.
import { expect, test as kitTest } from 'claude-code/testing'

import { autoUpdateRound, isGotByItself, setAutoUpdate } from '../hooks/autoupdate'
import { setLang, t } from '../hooks/messages'
import { NO_SETUP, checkSetup, notReadyRound } from '../hooks/setup'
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
    try {
      await body()
    } finally {
      setAutoUpdate(false)
    }
  })

/** Goes on from one test to the next, as the module's own memory of the clock does. */
let now = NOW
type Net = 'notOut' | 'noAsset' | 'fine' | 'offline' | 'blocked' | 'down' | 'tampered'
type Is = 'older' | 'none' | 'current'

/** Several windows over one computer's store and one GitHub, each with its own card. */
function computer(net: Net = 'notOut') {
  now += 10 * DAY
  setLang('zh-TW')
  const c = { net, asks: 0, store: new Map<string, unknown>(), isStoreShut: false }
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
        stat: async (file: string) => ({ kind: 'file', size: textAt(file).length, mtimeMs: 1 }),
        list: async (folder: string) => [...files].flatMap(([name, text]) => (name.startsWith(`${norm(folder)}/`) ? [{ name: name.slice(folder.length + 1), size: text.length, mtimeMs: 1 }] : [])),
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
    // Without the store a program cannot be kept as checked, so that a first setup gets no further.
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
  c.store.set(CHECKS, { [INSTALLED]: { size: PROGRAM.length, mtimeMs: 1, sha: SHA } })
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
