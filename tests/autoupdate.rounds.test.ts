// Many rounds of the automatic update (T-125, hooks/autoupdate.ts), one after another, over how the card, the record, the
// core's answer and what happens in between may meet: three acceptance rounds each found one that was not thought of.
// The engine is pretended here from memory, down to the clock, and the card is drawn from its own code, so that some
// thousand rounds take seconds. Single cases, on the plugin test host, are in autoupdate.test.ts.
import type { EngineInterface } from 'claude-code'
import { expect, test } from 'claude-code/testing'

import type { AutoUpdate, Setup } from '../types'
import { autoUpdateRound, isGotByItself, setAutoUpdate } from '../hooks/autoupdate'
import { installedCoreVersion } from '../hooks/coreversion'
import { setLang, t } from '../hooks/messages'
import { NO_SETUP, applySetup, checkSetup, isProjectSetUp, notReadyRound, removeSetup } from '../hooks/setup'
import { Sha256 } from '../hooks/sha256'
import { renderPane } from '../hooks/view'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const [OLDEST, OLD, NEW] = ['1.0.0', '1.1.0', '1.2.0']
const LOG = 'C:/home/.project-pm/install-log.json'
const PROGRAM = 'MZ acme demo program, not a real one'
const SHA = new Sha256().update(new Uint8Array([...PROGRAM].map(c => c.charCodeAt(0)))).hex()
const ASKED = 'Acme: the MCP server was changed'
const WHY = 'Acme: claude mcp list does not show project-pm'
const KEPT = 'Acme: not put back; what it held is in backups/abc'
const NOTE = 'Acme: pre-push was left alone'

/** How the card stands at first. */
const CARDS = ['unknown', 'notSetUp', 'ready', 'hidden', 'set', 'done', 'pressed', 'pressFailed', 'logUnread'] as const
/** The record the store has at first. */
const RECORDS = ['none', 'ask', 'failed', 'cutOff', 'askOfOlder', 'stillOlder'] as const
/** What the core does with `update`. */
const ANSWERS = ['updated', 'updatedStillOlder', 'currentStillOlder', 'ask', 'failed', 'busy', 'stuck', 'notSetUp', 'nothing', 'nothingButDone'] as const
/** What happens after the first round. */
const EVENTS = ['nothing', 'removed', 'removedHere', 'setUpAnew', 'setUpAnewOlder', 'terminal', 'press', 'pressFails', 'off', 'offAndOn'] as const
type Case = { card: (typeof CARDS)[number]; record: (typeof RECORDS)[number]; answer: (typeof ANSWERS)[number]; event: (typeof EVENTS)[number]; stands: 'older' | 'current' | 'none' }

/** Goes on from one case to the next, as the module's own memory does. */
let now = Date.parse('2026-10-17T12:00:00.000Z')
let cases = 0
/** How many presses were asked something first. */
let asked = 0

function pretend(c: Case) {
  const project = `c:/projects/acme-${++cases}`
  const path = `C:\\projects\\acme-${cases}`
  const logOf = (version: string, at: number, ofHook = version) =>
    JSON.stringify({ version, entries: [{ kind: 'mcp', at, command: [`C:\\home\\.project-pm\\bin\\project-pm-${version}.exe`, 'mcp'] }, { kind: 'prepush', at, project, command: `"C:/home/.project-pm/bin/project-pm-${ofHook}.exe"` }] })
  const NONE = JSON.stringify({ version: OLD, entries: [] })
  const files = new Map([[LOG, c.stands === 'none' ? NONE : logOf(c.stands === 'older' ? OLD : NEW, now - DAY)], ['C:/Windows/System32/curl.exe', 'MZ']])
  const store = new Map<string, unknown>()
  const base: Setup = { phase: 'ready', project, changes: [], notes: [], error: null, failed: [] }
  const upgrade = { from: OLD, to: NEW }
  const cards: Record<Case['card'], Setup> = {
    unknown: NO_SETUP,
    notSetUp: { ...base, changes: ['Acme change'] },
    ready: { ...base, upgrade },
    hidden: { ...base, upgrade, isHidden: true },
    set: { ...base, phase: 'set', version: c.stands === 'current' ? NEW : OLD },
    done: { ...base, phase: 'done', upgrade: { from: OLDEST, to: OLD }, isAuto: true },
    pressed: { ...base, phase: 'done', upgrade },
    pressFailed: { ...base, phase: 'failed', error: 'init', failed: [WHY, KEPT], upgrade },
    logUnread: { ...base, phase: 'failed', error: 'log', failed: ['Acme: the record is damaged'] },
  }
  const record: AutoUpdate = { project, from: OLD, to: NEW, state: 'ask', at: now - HOUR, error: null, lines: [ASKED], tries: 0, nextAt: now + 23 * HOUR, bytes: null }
  const records: Record<Case['record'], AutoUpdate | null> = {
    none: null,
    ask: record,
    failed: { ...record, state: 'failed', error: 'init', lines: [WHY], tries: 1 },
    cutOff: { ...record, state: 'applying', at: now - HOUR, lines: [], tries: 1 },
    askOfOlder: { ...record, from: OLDEST, to: OLD },
    stillOlder: { ...record, state: 'failed', lines: [], tries: 3 },
  }
  const held = records[c.record]
  if (held) store.set(`autoUpdate:${project}`, held)
  const state = new Map<string, { value: unknown; version: number }>()
  const put = (key: string, value: unknown) => state.set(key, { value, version: (state.get(key)?.version ?? 0) + 1 })
  put('me', { id: 'local_pm', title: 'PM', projectKey: project, projectName: 'Acme Shop', projectPath: path, isScratch: false, isPm: true })
  put('sessions', { list: [], fetchedAt: 1, error: null })
  put('setup', cards[c.card])
  put('paneTab', 'settings')
  /** `runs` are all the core's starts; `updates` its own by the automatic update; `done` how many of them worked, and `toasts` what was said, since the project was last set up. */
  const w = { project, path, files, store, answer: c.answer as Case['answer'], fetched: 0, curls: 0, runs: 0, updates: 0, done: 0, toasts: [] as string[], isPressing: false, doesPressFail: false, logs: [] as string[] }
  const say = (value: object, exitCode = 0) => ({ exitCode, stdout: JSON.stringify(value), stderr: '' })
  const version = () => installedCoreVersion(JSON.parse(files.get(LOG)!), project)
  const core = ([verb, ...rest]: string[]) => {
    if (verb === 'init' && !rest.includes('--yes')) return say({ changes: ['Acme change'], notes: [] })
    if (verb === 'init' || verb === 'uninstall') {
      // Never but by a press.
      expect(w.isPressing).toBe(true)
      if (w.doesPressFail) return say({ changes: [], notes: [], failed: [WHY, KEPT] }, 1)
      files.set(LOG, verb === 'init' ? logOf(NEW, now) : NONE)

      return say({ changes: [], notes: [], failed: [] })
    }
    expect([verb, isProjectSetUp(JSON.parse(files.get(LOG)!), project)]).toEqual(['update', true])
    const answer = (state: string, more: object = {}, code = 0) => say({ state, from: OLD, version: NEW, lines: [], notes: [], ...more }, code)
    // A press has the core look first (T-137): it asks, or, with someone at work, leaves it to init, which does as the press is to.
    if (w.isPressing) return w.answer === 'ask' ? answer('ask', { lines: [ASKED], notes: [NOTE] }) : answer('busy', { lines: ['Acme terminal'] })
    w.updates++
    if (w.answer === 'nothing') return { exitCode: 1, stdout: '', stderr: '' }
    if (w.answer === 'updated' || w.answer === 'nothingButDone') {
      files.set(LOG, logOf(NEW, now))
      w.done++

      return w.answer === 'updated' ? answer('updated', { notes: [NOTE] }) : { exitCode: 1, stdout: '', stderr: '' }
    }
    if (w.answer === 'updatedStillOlder') {
      files.set(LOG, logOf(NEW, now, OLD))
      w.done++

      return answer('updated')
    }
    if (w.answer === 'currentStillOlder') return answer('current')
    if (w.answer === 'ask') return answer('ask', { lines: [ASKED] })
    if (w.answer === 'failed') return answer('failed', { lines: [WHY] }, 1)
    if (w.answer === 'busy') return answer('busy', { lines: ['Acme terminal'] })
    if (w.answer === 'stuck') return answer('busy', { lines: ['Acme record.json'], notes: ['Acme: move it'] })

    return answer('notSetUp')
  }
  const norm = (file: string) => file.replace(/\\/g, '/')
  const textOf = (file: string) => {
    const text = files.get(norm(file))
    if (text === undefined) throw new Error(`ENOENT ${file}`)

    return text
  }
  const $ = {
    plugin: { root: 'C:/mod' },
    env: { get: async (name: string) => ({ USERPROFILE: 'C:\\home', SystemRoot: 'C:\\Windows' })[name] },
    clock: { now: async () => now, sleep: async () => undefined },
    config: { list: async () => [] },
    state: {
      get: async ({ key }: { key: string }) => state.get(key) ?? { value: undefined, version: 0 },
      set: async ({ key }: { key: string }, value: unknown) => {
        put(key, value)

        return { isSet: true, version: state.get(key)!.version }
      },
    },
    store: {
      get: async (key: string) => store.get(key),
      set: async (key: string, value: unknown) => void store.set(key, JSON.parse(JSON.stringify(value))),
      delete: async (key: string) => void store.delete(key),
      keys: async () => [...store.keys()],
    },
    fs: {
      exists: async (file: string) => files.has(norm(file)),
      read: async (file: string, as?: { offset: number; length: number }) => (/plugin\.json$/.test(file) ? `{"version":"${NEW}"}` : as ? { base64: btoa(textOf(file).slice(as.offset, as.offset + as.length)) } : textOf(file)),
      write: async (file: string, text: string) => void files.set(norm(file), text),
      stat: async (file: string) => ({ kind: 'file', size: textOf(file).length, mtimeMs: 1 }),
      list: async (folder: string) => [...files].flatMap(([name, text]) => (name.startsWith(`${norm(folder)}/`) ? [{ name: name.slice(folder.length + 1), size: text.length, mtimeMs: 1 }] : [])),
    },
    session: { info: async () => ({ platform: 'windows', isHosted: false }) },
    http: {
      fetch: async (url: string) => {
        w.fetched++

        return url.endsWith('SHA256SUMS') ? { ok: true, status: 200, headers: {}, text: `${SHA}  project-pm-windows-x64.exe` } : { ok: false, status: 404, headers: {}, text: '' }
      },
    },
    process: {
      hookEnv: async () => ({ CLAUDE_PLUGIN_DATA: 'C:/data' }),
      run: async (argv: string[]) => {
        if (argv[0]!.endsWith('curl.exe')) {
          w.curls++
          files.set(norm(argv[argv.indexOf('--output') + 1]!), PROGRAM)

          return { exitCode: 0, stdout: '200 ', stderr: '' }
        }
        expect(textOf(argv[0]!)).toBe(PROGRAM)
        w.runs++

        return core(argv.slice(1))
      },
    },
    mcp: { call: async () => ({ content: [{ type: 'text', text: '[]' }], isError: false }), connect: async () => ({ isConnected: false }) },
    ui: {
      resolve: () => ({ Box: 'Box', Text: 'Text', Button: 'Button' }),
      panes: async () => [{ id: 'project-pm' }],
      toast: (text: string) => void w.toasts.push(text),
      log: (text: string) => void w.logs.push(text),
    },
  } as unknown as EngineInterface

  return { $, w, version, logOf, NONE, setup: () => (state.get('setup')!.value ?? NO_SETUP) as Setup }
}

type Drawn = { type?: string; props?: { key?: string; label?: string }; children?: unknown; onPress?: () => unknown }
/** What is drawn under `key` in the pane, or null. */
async function drawnOf($: EngineInterface, key: string): Promise<Drawn | null> {
  const pane = await renderPane($, { surface: 'desktop', component: 'Pane', requestId: 'project-pm', props: { title: 'PM', isFocused: false, bodyColumns: 44, placement: 'dock', scroll: { offset: 0, bodyRows: 40 } } } as never)
  const drawnIn = (one: unknown): Drawn | null => {
    if (Array.isArray(one)) return one.reduce<Drawn | null>((found, each) => found ?? drawnIn(each), null)
    if (!one || typeof one !== 'object') return null

    return (one as Drawn).props?.key === key ? (one as Drawn) : drawnIn((one as Drawn).children)
  }

  return drawnIn(pane)
}

/** All that the settings page says of setup, the card's buttons too; empty where there is nothing. */
async function wordsOf($: EngineInterface): Promise<string> {
  const said = (one: unknown): string[] => (typeof one === 'string' ? [one] : Array.isArray(one) ? one.flatMap(said) : one && typeof one === 'object' ? [...((one as Drawn).props?.label ? [`[${(one as Drawn).props!.label}]`] : []), ...said((one as Drawn).children)] : [])

  // Set up, it is a line of the settings page, and no card (T-179).
  return [...said(await drawnOf($, 'setup')), ...said(await drawnOf($, 'setup:set'))].join('\n')
}

/** One case from its beginning to a week on; what does not hold is thrown, with the case. */
async function live(c: Case) {
  now += 3 * DAY
  const { $, w, version, logOf, NONE, setup } = pretend(c)
  setAutoUpdate(true)
  let isOn = true
  /** What an earlier press said has to stay on the card: the person did nothing since, and it still holds. */
  let isKept = c.card === 'pressFailed' && c.stands !== 'none'
  /** An automatic update brought the project here, or one that was cut off may have. */
  let mayBeAuto = false
  /** Its setup was removed, and nobody pressed since (T-167): what was got or run by then, which stays all there is. */
  let removedWith: number[] | null = null
  /** A person's press of a first Set up did not work: the card says that. */
  let isFirstFailed = false
  const gotSoFar = () => [w.fetched, w.curls, w.runs]
  const say = { up: t('setup.upgradeIntro', { from: OLD, to: NEW }), notUp: t('setup.intro'), again: t('setup.again'), notMade: t('setup.error.init'), set: t('setup.set'), autoSet: t('auto.set', { version: NEW }), autoDone: t('auto.upgraded', { version: NEW }), done: t('setup.upgraded', { version: NEW }), soon: t('auto.soon'), waiting: t('auto.waiting'), held: t('auto.held'), ask: t('auto.askFirst'), failed: t('auto.failed', { version: NEW }), still: t('auto.stillOlder', { from: OLD, version: NEW }), upFailed: t('setup.error.upgradeLeft') }
  /** A person acts, or the project is set up anew: what was said or done before is another matter. */
  const anew = (isUpdated: boolean) => {
    Object.assign(w, { updates: 0, done: 0, toasts: [] })
    if (isUpdated) mayBeAuto = false
    isKept = false
  }
  const check = async (when: string) => {
    const words = await wordsOf($)
    // Whole lines, as many as the text has (T-177: how to change over is in steps, a line each).
    const has = (...lines: string[]) => lines.filter(line => `\n${words}\n`.includes(`\n${line}\n`))
    const wrong: string[] = []
    const hold = (isSo: boolean, what: string) => {
      if (!isSo) wrong.push(what)
    }
    const log = JSON.parse(w.files.get(LOG)!)
    const stands = !isProjectSetUp(log, w.project) ? 'none' : version() === NEW ? 'current' : 'older'
    if (w.done) mayBeAuto = true
    hold(w.done <= 1, `updated ${w.done} times`)
    hold(new Set(w.toasts).size === w.toasts.length, `the same toast again: ${w.toasts.join(' | ')}`)
    hold(!w.logs.length, `it threw: ${w.logs.join(' | ')}`)
    if (['updatedStillOlder', 'currentStillOlder', 'notSetUp'].includes(w.answer)) hold(w.updates <= 1, `run ${w.updates} times to no avail`)
    if (['failed', 'nothing'].includes(w.answer)) hold(w.updates <= 3, `tried ${w.updates} times`)
    if (isKept) hold(has(KEPT).length === 1, 'what the press said is gone')
    if (isOn) {
      const record = w.store.get(`autoUpdate:${w.project}`) as AutoUpdate | undefined
      const isHidden = setup().phase === 'ready' && setup().isHidden
      // Tried again, and held up by who is at work.
      const isWaiting = !!record && now >= record.nextAt && !!has(say.waiting, say.held).length
      const none = (...lines: string[]) => hold(!has(...lines).length, `says "${has(...lines).join('" and "')}" while ${stands}`)
      if (stands === 'none') {
        none(say.up, say.set, say.autoSet, say.autoDone, say.done, say.soon, say.ask, say.failed, say.still, say.upFailed)
        // One of them, and the right one: a setup that was removed is not said to be a first one (T-167).
        const right = removedWith ? say.again : isFirstFailed ? say.notMade : say.notUp
        hold(JSON.stringify(has(say.notUp, say.notMade, say.again)) === JSON.stringify([right]), `does not say "${right}", and that alone, of a project that is not set up`)
        if (removedWith) hold(JSON.stringify(gotSoFar()) === JSON.stringify(removedWith), `got or ran something by itself after its setup was removed: ${removedWith} -> ${gotSoFar()}`)
        hold(!record, 'a record is left of a project that is not set up')
      } else if (stands === 'current') {
        none(say.up, say.notUp, say.again, say.soon, say.ask, say.failed, say.still, say.upFailed)
        hold(has(say.set, say.autoSet, say.autoDone, say.done, t('setup.done')).length === 1, 'does not say that it is set up')
        hold(!has(say.autoDone).length || mayBeAuto, 'calls a person\'s own update automatic')
        hold(!record, 'a record is left of what is done')
      } else {
        none(say.notUp, say.again, say.set, say.autoSet, say.autoDone, say.done)
        hold(isHidden || has(say.up, say.upFailed).length === 1, 'does not offer the update')
        if (!isHidden && !isWaiting && record?.to === NEW) {
          if (record.state === 'ask') hold(has(say.ask, ASKED).length === 2, 'does not ask')
          if (record.state === 'failed') hold(has(record.error ? say.failed : say.still).length === 1, 'does not say why it stopped')
        }
        hold(!w.toasts.length || !isHidden, 'a toast points to a card that is hidden')
      }
    }
    if (wrong.length) throw new Error(`${JSON.stringify(c)}, ${when}:\n${wrong.join('\n')}\nthe card:\n${words}\nthe record: ${JSON.stringify(w.store.get(`autoUpdate:${w.project}`))}`)
  }
  const poll = async () => {
    now += 30_000
    await autoUpdateRound($)
    // The pane's own: it lists what setup would change where the project is not set up.
    if (isOn) await checkSetup($, w.path, w.project)
  }
  /** Some time goes by; then polls for as long as a look may take to come round. */
  const pass = async (ms: number, when: string) => {
    now += ms
    const before = [w.fetched, w.curls, w.updates]
    for (let i = 0; i < 12; i++) await poll()
    if (!isOn) expect([w.fetched, w.curls, w.updates]).toEqual(before)
    await check(when)
  }
  const press = async (what: () => Promise<void>, doesFail = false) => {
    Object.assign(w, { isPressing: true, doesPressFail: doesFail })
    const log = w.files.get(LOG)
    await what()
    if (setup().asks) {
      // Not on the card before: it is listed now, nothing is changed, and the next press makes it (T-137).
      const words = (await wordsOf($)).split('\n')
      expect([words.filter(line => [t('setup.upgradeAsk', { from: OLD, to: NEW }), ASKED, `[${t('setup.upgradeAnyway')}]`].includes(line)).length, w.files.get(LOG)]).toEqual([3, log])
      asked++
      await what()
      expect(setup().asks).toBe(undefined)
    }
    Object.assign(w, { isPressing: false, doesPressFail: false })
  }

  // A record of one that was cut off, and an install log that shows it went through: that one was automatic.
  await pass(0, 'at first')
  const before = setup()
  const was = version()
  let isDone = true
  if (c.event === 'removed') w.files.set(LOG, NONE)
  if (c.event === 'removedHere') await press(() => removeSetup($, w.path, w.project))
  if (c.event === 'setUpAnew' || c.event === 'terminal') w.files.set(LOG, logOf(NEW, now))
  if (c.event === 'setUpAnewOlder') w.files.set(LOG, logOf(OLD, now))
  if (c.event === 'press' || c.event === 'pressFails') {
    const canPress = before.phase === 'ready' || (before.phase === 'failed' && !!before.upgrade)
    isDone = canPress
    if (canPress) await press(() => applySetup($, w.path, w.project, before.upgrade), c.event === 'pressFails')
  }
  if (isDone && c.event !== 'nothing' && !c.event.startsWith('off')) anew(c.event !== 'terminal' || was !== NEW)
  if (isDone && c.event === 'pressFails' && setup().phase === 'failed') isKept = true
  isFirstFailed = isDone && c.event === 'pressFails' && c.stands === 'none'
  // One that was never set up has no setup to remove in a terminal.
  if (c.event === 'removedHere' || (c.event === 'removed' && c.stands !== 'none')) removedWith = gotSoFar()
  if (c.event === 'setUpAnew') {
    // Removed and set up again by the person here: the card says so already.
    await press(() => removeSetup($, w.path, w.project))
    removedWith = gotSoFar()
    await check('removed, to be set up again')
    // The card's own button: the first press gets the program and lists the changes, and changes nothing (T-167).
    const log = w.files.get(LOG)
    const button = await drawnOf($, 'setup:apply')
    await press(async () => void (await button!.onPress!()))
    removedWith = null
    const listed = (await wordsOf($)).split('\n')
    expect([listed.filter(line => line.includes('Acme change')).length, listed.includes(say.notUp), w.files.get(LOG) === log]).toEqual([1, true, true])
    // The second one sets it up.
    await press(() => applySetup($, w.path, w.project))
    expect(isProjectSetUp(JSON.parse(w.files.get(LOG)!), w.project)).toBe(true)
    anew(true)
  }
  if (c.event.startsWith('off')) {
    setAutoUpdate(false)
    isOn = false
    await pass(DAY, 'off')
    if (c.event === 'offAndOn') {
      setAutoUpdate(true)
      isOn = true
    }
  }
  await pass(0, 'after it')
  await pass(HOUR, 'an hour on')
  for (let day = 1; day <= 4; day++) await pass(DAY, `${day} days on`)
}

const ALL: Case[] = (['older', 'current', 'none'] as const).flatMap(stands => CARDS.flatMap(card => RECORDS.flatMap(record => ANSWERS.flatMap(answer => EVENTS.map(event => ({ stands, card, record, answer, event }))))))
/** Every so many of them, others in each language: any two things meet, and it takes seconds. 1 is all of them, some minutes. */
const STEP = 37

for (const [i, lang] of (['zh-TW', 'en'] as const).entries()) {
  test(`T-125 (${lang}): however the card, the record, the core's answer and what comes between meet, an update is made once at most, said once, and the card is true`, { timeoutMs: 120_000 }, async () => {
    setLang(lang)
    const some = ALL.filter((_, at) => at % STEP === i)
    const wrong: string[] = []
    asked = 0
    for (const one of some) await live(one).catch((err: Error) => wrong.push(err.message))
    if (wrong.length) throw new Error(`${wrong.length} of ${some.length} cases:\n${wrong.slice(0, 5).join('\n\n')}`)
    expect(asked).toBeGreaterThan(0)
  })
}

// T-206: how often GitHub is asked in a day, by the board's poll of every five seconds, once a release's files were
// missing and then something else came of asking.
/** One 404, then the hourly tries offline or with GitHub down, or three failed ones a day apart. Nothing there: 18. */
const BOUNDS = { notOut: 18, offline: 26, down: 26, tampered: 5, blocked: 3 }

for (const net of ['notOut', 'offline', 'down', 'tampered', 'blocked'] as const) {
  test(`T-206: 24 hours of ${net} after a 404 ask GitHub at most ${BOUNDS[net]} times`, { timeoutMs: 120_000 }, async () => {
    setLang('en')
    now += 3 * DAY
    const { $, w, setup } = pretend({ card: 'ready', record: 'none', answer: 'updated', event: 'nothing', stands: 'older' })
    setAutoUpdate(true)
    let isThere = false
    let asks = 0
    $.http.fetch = (async (url: string) => {
      asks++
      const answer = (status: number, text = '') => ({ ok: status === 200, status, headers: {}, text })
      if (!isThere || net === 'notOut') return answer(404)
      if (net === 'offline') throw new Error('getaddrinfo ENOTFOUND github.com')
      if (net === 'blocked') throw new Error('refused by the network policy')
      if (net === 'down') return answer(500)

      return url.endsWith('SHA256SUMS') ? answer(200, `${SHA}  project-pm-windows-x64.exe`) : answer(404)
    }) as typeof $.http.fetch
    const run = $.process.run
    // Only a file that does not match gets as far as the download.
    $.process.run = (async (argv: string[]) => {
      if (!argv[0]!.endsWith('curl.exe')) return run(argv)
      asks++
      w.files.set(argv[argv.indexOf('--output') + 1]!.replace(/\\/g, '/'), `${PROGRAM}!`)

      return { exitCode: 0, stdout: '200 ', stderr: '' }
    }) as typeof $.process.run
    const polls = async (ms: number) => {
      for (let gone = 0; gone < ms; gone += 5_000) {
        now += 5_000
        await autoUpdateRound($)
        await notReadyRound($, () => isGotByItself($))
      }
    }
    await polls(6 * MINUTE)
    expect([asks, setup().error]).toEqual([1, 'notReady'])
    isThere = true
    await polls(DAY)
    expect(asks).toBeLessThanOrEqual(BOUNDS[net])
    expect(w.runs).toBe(0)
    // A plain 404 waits calmly to the end of it.
    if (net === 'notOut') expect([asks, w.toasts, setup().error, setup().notReady?.isGivenUp]).toEqual([18, [], 'notReady', true])
  })
}
