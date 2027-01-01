// What is left of T-251 (hooks/setup.ts, hooks/autoupdate.ts, hooks/setupcard.tsx): a program that came but cannot be
// read, as while an antivirus holds it, is read at the next try before 100 MB are got once more; and a time kept before
// the computer's clock was put back holds nothing up. Every window here is at one disk, one store and one GitHub, all
// pretended from memory (acme.ts), down to the clock.
import { expect, test as kitTest } from 'claude-code/testing'

import { autoUpdateRound, setAutoUpdate, workIn } from '../hooks/autoupdate'
import { setLang, t } from '../hooks/messages'
import { NO_SETUP, applySetup, checkSetup, hooksFolder, isStillChecked, isWithin, removeSetup } from '../hooks/setup'
import { Sha256 } from '../hooks/sha256'
import type { AutoUpdate, Setup } from '../types'
import { DAY, HOUR, KEY, MINUTE, NOW, PATH, acmeState, pretend } from './acme'

const SECOND = 1000
const [OLD, NEW] = ['1.1.0', '1.2.0']
const PROGRAM = 'MZ acme demo program, not a real one'
const SHA = new Sha256().update(new Uint8Array([...PROGRAM].map(c => c.charCodeAt(0)))).hex()
/** As long as the program: only its SHA-256 tells. */
const SWAPPED = PROGRAM.replace('demo', 'evil')
const LOG = 'C:/home/.project-pm/install-log.json'
const LOCK = `${LOG}.lock`
const FOLDER = 'C:/data/core'
const DOWNLOADED = `${FOLDER}/project-pm-${NEW}.exe`
const AUTO = `${FOLDER}/auto-local_pm-project-pm-${NEW}.exe`
const INSTALLED = `C:/home/.project-pm/bin/project-pm-${NEW}.exe`
const RECORD = `autoUpdate:${KEY}`

/** Goes on from one test to the next, as the module's own memory of the clock does. */
let now = NOW

/** As Claude Code started anew has it: this copy of the module forgets what it knows of a check, as a store that says otherwise of it makes it do. */
async function restart() {
  for (const said of [Object.fromEntries([DOWNLOADED, AUTO, INSTALLED].map(file => [file, null])), {}]) await isStillChecked({ store: { get: async () => said } } as never, '')
}

const test = (name: string, body: () => Promise<void>) =>
  kitTest(`T-251: ${name}`, { timeoutMs: 60_000 }, async () => {
    await restart()
    now += 30 * DAY
    setLang('en')
    try {
      await body()
    } finally {
      setAutoUpdate(false)
    }
  })

type Is = 'older' | 'none' | 'current'
const norm = (file: string) => file.replace(/\\/g, '/')
const isProgram = (file: string) => /project-pm-[\d.]+(\.exe)?$/.test(file)

function computer(is: Is = 'older') {
  const c = {
    downloads: [] as string[],
    runs: [] as string[],
    store: new Map<string, unknown>(),
    files: new Map<string, { text: string; mtimeMs: number }>(),
    isStoreShut: false,
    platform: 'windows',
    /** What the core says to `update`; it is made where nothing is said here. */
    says: undefined as object | undefined,
    /** The files that something holds: they cannot be read, or not even looked at. */
    isHeld: (_file: string): boolean => false,
    isShut: (_file: string): boolean => false,
    isMarkRefused: false,
    sessions: [] as object[],
    put: (file: string, text: string, mtimeMs = now) => void c.files.set(file, { text, mtimeMs }),
  }
  c.put('C:/Windows/System32/curl.exe', 'MZ')
  c.put('/usr/bin/curl', 'ELF')
  const setUpBy = (by: string | null) => c.put(LOG, JSON.stringify({ version: by ?? NEW, entries: by ? [{ kind: 'mcp', command: [`C:\\home\\.project-pm\\bin\\project-pm-${by}.exe`, 'mcp'] }, { kind: 'prepush', project: KEY, command: `"C:/home/.project-pm/bin/project-pm-${by}.exe"` }] : [] }))
  setUpBy(is === 'none' ? null : is === 'older' ? OLD : NEW)
  const at = (file: string) => {
    const one = c.files.get(norm(file))
    if (!one) throw new Error(`ENOENT ${file}`)

    return one
  }
  const open = () => {
    const state = acmeState()
    const { list } = state.sessions as { list: { id: string }[] }
    Object.assign(state, { sessions: { list: list.filter(one => one.id === 'local_pm'), fetchedAt: now, error: null }, tracks: {}, agents: [], setup: NO_SETUP })
    ;(state.projects as Record<string, { ledger: unknown[] }>)[KEY]!.ledger = []
    const p = pretend(state)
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
        exists: async (file: string) => c.files.has(norm(file)),
        read: async (file: string, as?: { offset: number; length: number }) => {
          if (/plugin\.json$/.test(file)) return `{"version":"${NEW}"}`
          if (c.isShut(norm(file)) || c.isHeld(norm(file))) throw new Error('EBUSY: held')
          const { text } = at(file)

          return as ? { base64: btoa(text.slice(as.offset, as.offset + as.length)) } : text
        },
        write: async (file: string, text: string) => {
          if (c.isMarkRefused && file.endsWith('.unread')) throw new Error('EACCES')
          c.put(norm(file), text)
        },
        stat: async (file: string) => {
          if (c.isShut(norm(file))) throw new Error('EBUSY: held')
          const { text, mtimeMs } = at(file)

          return { kind: 'file', size: text.length, mtimeMs }
        },
        list: async (folder: string) => [...c.files].flatMap(([name, { text, mtimeMs }]) => (name.startsWith(`${norm(folder)}/`) ? [{ name: name.slice(folder.length + 1), size: text.length, mtimeMs }] : [])),
      },
      session: { info: async () => ({ platform: c.platform, isHosted: false }), usage: async () => ({ rateLimits: [] }) },
      http: {
        fetch: async (url: string) => {
          const isSums = url.endsWith('SHA256SUMS')

          return { ok: isSums, status: isSums ? 200 : 404, headers: {}, text: isSums ? `${SHA}  project-pm-windows-x64.exe\n${SHA}  project-pm-linux-x64` : '' }
        },
      },
      process: {
        hookEnv: async () => ({ CLAUDE_PLUGIN_DATA: 'C:/data' }),
        run: async (argv: string[]) => {
          const said = (stdout: string, exitCode = 0) => ({ exitCode, stdout, stderr: '' })
          const [program, ...args] = argv as [string, ...string[]]
          if (program === 'git') return said('.git')
          if (/uname$/.test(program)) return said('x86_64')
          if (/chmod$/.test(program)) {
            c.runs.push(`chmod ${args.at(-1)}`)

            return said('')
          }
          if (/curl(\.exe)?$/.test(program)) {
            const file = norm(argv[argv.indexOf('--output') + 1]!)
            c.downloads.push(file)
            c.put(file, PROGRAM)

            return said('200 ')
          }
          // Whatever is started is the published program.
          expect(at(program).text).toBe(PROGRAM)
          c.runs.push(args.join(' '))
          if (args[0] === 'update') {
            if (c.says) return said(JSON.stringify(c.says))
            setUpBy(NEW)

            return said(JSON.stringify({ state: 'updated', from: OLD, version: NEW, lines: [], notes: [] }))
          }
          if (args[0] === 'uninstall') setUpBy(null)
          if (args.includes('--yes') && args[0] === 'init') setUpBy(NEW)

          return said(JSON.stringify({ changes: ['Acme change'], notes: [], failed: [] }))
        },
      },
      mcp: { call: async () => ({ content: [{ type: 'text', text: JSON.stringify(c.sessions) }], isError: false }), connect: async () => ({ isConnected: false }) },
    })
    const setup = () => (p.get('setup') ?? NO_SETUP) as Setup
    const card = async () => {
      p.put('paneTab', 'settings')
      const pane = await p.pane()

      return { words: pane.has('setup') ? pane.words('setup') : '', press: pane.press, buttons: pane.keys('setup:').filter(key => pane.find(key)?.type === 'Button' && key !== 'setup:auto' && key !== 'setup:remove') }
    }

    return { ...p, setup, card, look: () => checkSetup(p.$, PATH, KEY) }
  }

  return { c, open }
}
type Computer = ReturnType<typeof computer>['c']
type Window = ReturnType<ReturnType<typeof computer>['open']>

async function pass(ms: number, one: Window, each = MINUTE) {
  for (let gone = 0; gone < ms; gone += each) {
    now += each
    await autoUpdateRound(one.$).catch(() => undefined)
  }
}
const record = (c: Computer) => c.store.get(RECORD) as AutoUpdate | undefined
/** The starts of the core that change something, or read what it would change. */
const starts = (c: Computer) => c.runs.filter(run => !run.startsWith('chmod'))

// ── 1. A program that came and cannot be read ──

/** One try of each, as a person or the poll makes it, and how it ends. */
const FLOWS = {
  'the list of a first setup': { is: 'none', file: DOWNLOADED, attempt: (a: Window) => checkSetup(a.$, PATH, KEY, true), ends: 'ready' },
  'an update': {
    is: 'older',
    file: DOWNLOADED,
    attempt: async (a: Window) => {
      await checkSetup(a.$, PATH, KEY, true)
      await applySetup(a.$, PATH, KEY)
    },
    ends: 'done',
  },
  'a removal': { is: 'current', file: DOWNLOADED, attempt: (a: Window) => removeSetup(a.$, PATH, KEY), ends: 'removed' },
  'an update by itself': {
    is: 'older',
    file: AUTO,
    // The next one is a day later.
    attempt: async (a: Window) => {
      setAutoUpdate(true)
      now += DAY
      await pass(6 * MINUTE, a)
    },
    ends: 'done',
  },
} as const
type Flow = keyof typeof FLOWS
const PRESSES = ['the list of a first setup', 'an update', 'a removal'] as const

for (const flow of Object.keys(FLOWS) as Flow[])
  for (const isStoreShut of flow === 'an update by itself' ? [false] : [false, true])
    test(`${flow}${isStoreShut ? ', with a store that takes nothing' : ''}: a program that stays unreadable is got once in all tries, each after a restart, never run, and run once it can be read`, async () => {
      const { is, file, attempt, ends } = FLOWS[flow]
      const { c, open } = computer(is)
      c.isStoreShut = isStoreShut
      c.isHeld = isProgram
      for (let nth = 1; nth <= (flow === 'an update by itself' ? 2 : 4); nth++) {
        const a = open()
        await attempt(a)
        await restart()
        expect([nth, c.downloads, starts(c)]).toEqual([nth, [file], []])
        if (flow === 'an update by itself') expect([record(c)?.error, record(c)?.state]).toEqual(['unread', 'failed'])
        else expect([a.setup().phase, a.setup().error]).toEqual(['failed', 'unread'])
      }
      c.isHeld = () => false
      const a = open()
      await attempt(a)
      expect([a.setup().phase, c.downloads, starts(c).length]).toEqual([ends, [file], 1])
    })

for (const flow of PRESSES) {
  const { is, attempt, ends } = FLOWS[flow]
  const held = async (more: (c: Computer) => void = () => undefined) => {
    const one = computer(is)
    more(one.c)
    one.c.isHeld = isProgram
    const a = one.open()
    await attempt(a)
    expect([a.setup().error, one.c.downloads]).toEqual(['unread', [DOWNLOADED]])
    one.c.isHeld = () => false

    return { ...one, a }
  }

  test(`${flow}: readable at the second try, in the same window or another one: one download`, async () => {
    for (const isOther of [false, true]) {
      const { c, a, open } = await held()
      const b = isOther ? open() : a
      await attempt(b)
      expect([isOther, b.setup().phase, c.downloads, starts(c).length]).toEqual([isOther, ends, [DOWNLOADED], 1])
    }
  })

  for (const [what, change] of [
    ['is another file, as long and as old', (c: Computer) => c.put(DOWNLOADED, SWAPPED, c.files.get(DOWNLOADED)!.mtimeMs)],
    ['is half of it', (c: Computer) => c.put(DOWNLOADED, PROGRAM.slice(0, 9))],
    ['was emptied', (c: Computer) => c.put(DOWNLOADED, '')],
    ['is gone', (c: Computer) => c.files.delete(DOWNLOADED)],
  ] as const)
    test(`${flow}: what could not be read ${what} by the next try: never run, and got anew once`, async () => {
      const { c, a } = await held()
      change(c)
      await attempt(a)
      expect([a.setup().phase, c.downloads, starts(c).length]).toEqual([ends, [DOWNLOADED, DOWNLOADED], 1])
    })

  test(`${flow}: a store that has the other file for checked does not make up for its SHA-256`, async () => {
    const { c, a } = await held()
    c.put(DOWNLOADED, SWAPPED)
    c.store.set('coreChecked', { [DOWNLOADED]: { size: SWAPPED.length, mtimeMs: now, sha: SHA } })
    await attempt(a)
    expect([a.setup().error, starts(c)]).toEqual(['checksum', []])
    await attempt(a)
    expect([a.setup().phase, c.downloads.length]).toEqual([ends, 2])
  })

  test(`${flow}: a folder that takes no mark: still one download in this window`, async () => {
    const { c, a } = await held(one => void (one.isMarkRefused = true))
    c.isHeld = isProgram
    await attempt(a)
    c.isHeld = () => false
    await attempt(a)
    expect([a.setup().phase, c.downloads]).toEqual([ends, [DOWNLOADED]])
  })

  test(`${flow}: a program that cannot even be looked at after it came is no download that did not finish, and is not got again`, async () => {
    const { c, open } = computer(is)
    c.isShut = isProgram
    for (let nth = 0; nth < 3; nth++) {
      const a = open()
      await attempt(a)
      expect([a.setup().error, c.downloads, starts(c)]).toEqual(['unread', [DOWNLOADED], []])
      await restart()
    }
    c.isShut = () => false
    const a = open()
    await attempt(a)
    expect([a.setup().phase, c.downloads]).toEqual([ends, [DOWNLOADED]])
  })

  for (const isStoreShut of [false, true])
    test(`${flow}: a program that was checked, and cannot be read right before it is run, is not got again after a restart${isStoreShut ? ', with a store that takes nothing' : ''}`, async () => {
      const { c, open } = computer(is)
      c.isStoreShut = isStoreShut
      // Checked as the changes were listed, or right after it came; held from the next read on.
      let reads = 0
      c.isHeld = file => isProgram(file) && ++reads > 1
      const a = open()
      await attempt(a)
      if (flow === 'the list of a first setup') await applySetup(a.$, PATH, KEY)
      expect([a.setup().error, c.downloads]).toEqual(['unread', [DOWNLOADED]])
      for (let nth = 0; nth < 2; nth++) {
        await restart()
        const b = open()
        await attempt(b)
        expect([b.setup().error, c.downloads]).toEqual(['unread', [DOWNLOADED]])
      }
      c.isHeld = () => false
      await restart()
      const b = open()
      await attempt(b)
      expect([b.setup().phase, c.downloads]).toEqual([ends, [DOWNLOADED]])
    })
}

test('a program that is read once it came, and cannot be looked at right after that, is not got again', async () => {
  const { c, open } = computer()
  // Its time is asked for once it was read: to mark it as checked.
  let isRead = false
  c.isHeld = file => {
    isRead ||= isProgram(file)

    return false
  }
  c.isShut = file => isProgram(file) && isRead
  const a = open()
  await FLOWS['an update'].attempt(a)
  expect([a.setup().error, c.downloads, starts(c)]).toEqual(['unread', [DOWNLOADED], []])
  c.isShut = () => false
  await restart()
  const b = open()
  await FLOWS['an update'].attempt(b)
  expect([b.setup().phase, c.downloads]).toEqual(['done', [DOWNLOADED]])
})

test('a program that was checked before, and cannot even be looked at by the next press, is not got again', async () => {
  const { c, open } = computer('none')
  const a = open()
  await a.look()
  expect([a.setup().phase, c.downloads]).toEqual(['ready', [DOWNLOADED]])
  c.isShut = isProgram
  await applySetup(a.$, PATH, KEY)
  expect([a.setup().error, c.downloads, starts(c)]).toEqual(['unread', [DOWNLOADED], ['init --json']])
  c.isShut = () => false
  await checkSetup(a.$, PATH, KEY, true)
  await applySetup(a.$, PATH, KEY)
  expect([a.setup().phase, c.downloads]).toEqual(['done', [DOWNLOADED]])
})

test('an older version’s program that could not be read is none of this one’s: this one is got, once', async () => {
  const { c, open } = computer()
  const old = `${FOLDER}/project-pm-${OLD}.exe`
  c.put(old, PROGRAM)
  c.put(`${old}.unread`, 'unread')
  const a = open()
  await FLOWS['an update'].attempt(a)
  expect([a.setup().phase, c.downloads, c.files.get(`${old}.unread`)?.text]).toEqual(['done', [DOWNLOADED], 'unread'])
})

test('a mark beside a file that the mod did not name is not followed', async () => {
  const { c, open } = computer()
  c.put(`${FOLDER}/evil-project-pm-${NEW}.exe`, PROGRAM)
  c.put(`${FOLDER}/evil-project-pm-${NEW}.exe.unread`, 'unread')
  const a = open()
  await FLOWS['an update'].attempt(a)
  expect([a.setup().phase, c.downloads]).toEqual(['done', [DOWNLOADED]])
})

test('Update, pressed after the automatic update could not read the program, takes what that one got, also where it has to ask first', async () => {
  const { c, open } = computer()
  const a = open()
  c.isHeld = isProgram
  await FLOWS['an update by itself'].attempt(a)
  expect([record(c)?.error, c.downloads]).toEqual(['unread', [AUTO]])
  setAutoUpdate(false)
  const b = open()
  await FLOWS['an update'].attempt(b)
  expect([b.setup().error, c.downloads]).toEqual(['unread', [AUTO]])
  c.isHeld = () => false
  c.says = { state: 'ask', lines: ['Acme asks'], notes: [] }
  await FLOWS['an update'].attempt(b)
  expect([b.setup().phase, b.setup().asks, c.downloads]).toEqual(['ready', ['Acme asks'], [AUTO]])
  c.says = undefined
  await applySetup(b.$, PATH, KEY)
  expect([b.setup().phase, c.downloads]).toEqual(['done', [AUTO]])
})

test('the automatic update takes what a press could not read', async () => {
  const { c, open } = computer()
  const a = open()
  c.isHeld = isProgram
  await FLOWS['an update'].attempt(a)
  c.isHeld = () => false
  const b = open()
  await FLOWS['an update by itself'].attempt(b)
  expect([b.setup().phase, c.downloads]).toEqual(['done', [DOWNLOADED]])
})

test('by itself: what could not be read and is another file by the next day is never run, and is got once more', async () => {
  const { c, open } = computer()
  const a = open()
  c.isHeld = isProgram
  await FLOWS['an update by itself'].attempt(a)
  c.isHeld = () => false
  c.put(AUTO, SWAPPED)
  await FLOWS['an update by itself'].attempt(a)
  expect([a.setup().phase, c.downloads, starts(c)]).toEqual(['done', [AUTO, AUTO], ['update']])
})

test('on Linux, a program that is taken at a later try may be run: it is made so', async () => {
  const { c, open } = computer('none')
  const file = `${FOLDER}/project-pm-${NEW}`
  c.platform = 'linux'
  c.isHeld = isProgram
  const a = open()
  await a.look()
  expect([a.setup().error, c.downloads, c.runs]).toEqual(['unread', [file], []])
  c.isHeld = () => false
  await checkSetup(a.$, PATH, KEY, true)
  expect([a.setup().phase, c.downloads, c.runs]).toEqual(['ready', [file], [`chmod ${file}`, 'init --json']])
})

test('where init put its program and it stays unreadable, the mod gets its own, once', async () => {
  const { c, open } = computer()
  c.put(INSTALLED, PROGRAM)
  c.isHeld = isProgram
  for (let nth = 0; nth < 3; nth++) {
    const a = open()
    await FLOWS['an update'].attempt(a)
    expect([a.setup().error, c.downloads, starts(c)]).toEqual(['unread', [DOWNLOADED], []])
    await restart()
  }
})

for (const lang of ['zh-TW', 'en'] as const)
  test(`the card says what holds it, what to do, and which file, by a press and by itself (${lang})`, async () => {
    const { c, open } = computer()
    setLang(lang)
    c.isHeld = isProgram
    const a = open()
    await FLOWS['an update'].attempt(a)
    const pressed = await a.card()
    expect([pressed.words.includes(t('setup.error.unread')), pressed.words.includes(t('setup.unreadDownload', { file: DOWNLOADED.replace(/\//g, '\\') })), pressed.buttons]).toEqual([true, true, ['setup:retry']])
    // What it says to do last: with the file deleted, the next try gets it.
    c.files.delete(DOWNLOADED)
    c.isHeld = () => false
    await pressed.press('setup:retry')
    await applySetup(a.$, PATH, KEY)
    expect([a.setup().phase, c.downloads.length]).toEqual(['done', 2])

    const other = computer()
    other.c.isHeld = isProgram
    const b = other.open()
    await b.look()
    await FLOWS['an update by itself'].attempt(b)
    expect((await b.card()).words).toContain(t('setup.unreadDownload', { file: AUTO.replace(/\//g, '\\') }))

    // Where init put it, other projects run it: nobody is told to delete that.
    const third = computer()
    third.c.put(INSTALLED, PROGRAM)
    third.c.store.set('coreChecked', { [INSTALLED]: { size: PROGRAM.length, mtimeMs: now, sha: SHA } })
    third.c.isHeld = isProgram
    const d = third.open()
    await FLOWS['an update'].attempt(d)
    expect([d.setup().failed, third.c.downloads]).toEqual([[t('setup.unreadInstalled', { file: INSTALLED.replace(/\//g, '\\') })], []])
  })

// ── 2. The clock put back ──

/** How far a kept time is ahead (the clock was put back since), or behind, and whether it still counts for something of 10 minutes. */
const SHIFTS = [
  ['put back by 5 seconds', 5 * SECOND, true],
  ['put back by a minute', MINUTE, true],
  ['put back by an hour', HOUR, false],
  ['put back by three days', 3 * DAY, false],
  ['right, a minute later', -MINUTE, true],
  ['put forward by an hour', -HOUR, false],
  ['put forward by three days', -3 * DAY, false],
] as const

test('isWithin: as before with a right clock, and on the other side as far', async () => {
  expect([0, 1, 9, 10, 11, -1, -9, -10, -11].map(gone => isWithin(1000 + gone, 1000, 10))).toEqual([true, true, true, false, false, true, true, false, false])
})

for (const [clock, ahead, isOn] of SHIFTS) {
  test(`the clock ${clock}: a card left under way by a copy of the mod that is gone ${isOn ? 'still waits' : 'goes on'}`, async () => {
    const { c, open } = computer('none')
    const a = open()
    a.put('setup', { ...NO_SETUP, phase: 'fetching', project: KEY, run: { id: now + ahead, at: now + ahead } })
    await a.look()
    expect([a.setup().phase, c.downloads.length]).toEqual(isOn ? ['fetching', 0] : ['ready', 1])
  })

  test(`the clock ${clock}: the card says of an update by itself that ${isOn ? 'it is at it' : 'it gave no answer, with a button'}`, async () => {
    const { open } = computer()
    const a = open()
    setAutoUpdate(true)
    a.put('setup', { ...NO_SETUP, phase: 'ready', project: KEY, upgrade: { from: OLD, to: NEW } })
    a.put('autoUpdate', { project: KEY, from: OLD, to: NEW, state: 'applying', at: now + ahead, error: null, lines: [], tries: 1, nextAt: now + ahead + DAY, bytes: null })
    // The board's own time is the one it was last drawn at.
    a.w.now = now
    const { words, buttons } = await a.card()
    expect([words.includes(t('setup.upgrading')), words.includes(t('auto.noAnswer')), buttons.includes('setup:apply')]).toEqual([isOn, !isOn, !isOn])
  })
}

for (const [clock, ahead, isLive] of [['an hour', HOUR, false], ['three days', 3 * DAY, false], ['five seconds', 5 * SECOND, true]] as const)
  test(`the clock put back by ${clock}: the core’s install lock of before ${isLive ? 'still holds' : 'holds up nothing for good'}`, async () => {
    const { c, open } = computer('none')
    const a = open()
    c.put(LOCK, '', now + ahead)
    a.put('setup', { ...NO_SETUP, phase: 'applying', project: KEY, run: { id: 1, at: now - HOUR } })
    await a.look()
    expect(a.setup().phase).toBe(isLive ? 'applying' : 'ready')
  })

for (const [clock, ahead, isBeside] of [['5 seconds', 5 * SECOND, false], ['a minute', MINUTE, false], ['an hour', HOUR, true], ['three days', 3 * DAY, true]] as const)
  test(`the clock put back by ${clock} while another window updates: ${isBeside ? 'that counts as over, and is tried again' : 'no second update is begun beside it'}`, async () => {
    const { c, open } = computer()
    const a = open()
    setAutoUpdate(true)
    await restart()
    c.store.set(RECORD, { project: KEY, from: OLD, to: NEW, state: 'applying', at: now + ahead, error: null, lines: [], tries: 1, nextAt: now + ahead + DAY, bytes: null })
    await pass(SECOND, a, SECOND)
    if (!isBeside) await pass(8 * MINUTE, a)
    expect([c.downloads.length, starts(c)]).toEqual(isBeside ? [1, ['update']] : [0, []])
  })

for (const [clock, back, isHeldUp] of [['as it was', 0, true], ['put back by three days', 3 * DAY, false], ['put back by three hours', 3 * HOUR, false]] as const)
  test(`the clock ${clock}: an update the core said twice it could not do now is ${isHeldUp ? 'not asked for within the hour' : 'asked for again'}`, async () => {
    const { c, open } = computer()
    const a = open()
    setAutoUpdate(true)
    c.says = { state: 'busy', lines: [`Acme record, the clock ${clock}`], notes: ['Acme: what to do'] }
    await pass(12 * MINUTE, a)
    expect(starts(c)).toEqual(['update', 'update'])
    now -= back
    await pass(12 * MINUTE, a)
    expect(starts(c).length).toBe(isHeldUp ? 2 : 3)
    if (isHeldUp) {
      await pass(HOUR, a)
      expect(starts(c).length).toBe(3)
    }
  })

for (const [clock, ahead, isHeldUp] of [['5 seconds', 5 * SECOND, true], ['a minute', MINUTE, true], ['an hour', HOUR, false], ['three days', 3 * DAY, false]] as const)
  test(`the clock put back by ${clock} while another window downloads: ${isHeldUp ? 'this one waits' : 'this one does not wait for it'}`, async () => {
    const { c, open } = computer()
    const a = open()
    setAutoUpdate(true)
    c.store.set('autoUpdateLease', { by: 'local_other', until: now + ahead + 15 * MINUTE })
    await pass(SECOND, a, SECOND)
    if (isHeldUp) await pass(8 * MINUTE, a)
    expect(c.downloads.length).toBe(isHeldUp ? 0 : 1)
  })

for (const [clock, ahead, isAtWork] of [['as it is', -MINUTE, true], ['put back by a minute', MINUTE, true], ['put back by an hour', HOUR, false], ['put back by three days', 3 * DAY, false], ['as it is, an hour later', -HOUR, false]] as const)
  test(`the clock ${clock}: a session that has just ended its turn ${isAtWork ? 'counts as at work' : 'does not count as at work'}`, async () => {
    const { c, open } = computer()
    const a = open()
    const self = a.get('me') as Parameters<typeof workIn>[1]
    c.sessions = [{ sessionId: 'local_acme', title: 'Acme chat', cwd: PATH, isRunning: false, lastActivityAt: new Date(now + ahead).toISOString() }]
    expect(await workIn(a.$, self, now)).toEqual(isAtWork ? [t('auto.atWork', { title: 'Acme chat' })] : [])
    c.sessions = [{ sessionId: 'local_acme', title: 'Acme chat', cwd: PATH, isRunning: true, lastActivityAt: new Date(now + ahead).toISOString() }]
    expect(await workIn(a.$, self, now)).toEqual([t('auto.atWork', { title: 'Acme chat' })])
    c.sessions = []
    c.put('C:/home/.claude/project-pm/sessions/local_pm.json', JSON.stringify({ id: 'local_pm', plan: [], turnAt: now + ahead }))
    expect(await workIn(a.$, self, now)).toEqual(isAtWork ? [t('auto.selfAtWork')] : [])
    // One whose turn goes on is at work, however the clock is put.
    c.put('C:/home/.claude/project-pm/sessions/local_pm.json', JSON.stringify({ id: 'local_pm', plan: [], turnStartedAt: now + ahead }))
    expect(await workIn(a.$, self, now)).toEqual([t('auto.selfAtWork')])
  })

for (const [clock, ahead, isKept] of [['5 seconds', 5 * SECOND, true], ['three days', 3 * DAY, false]] as const)
  test(`off, the clock put back by ${clock}: a download that an update runs is ${isKept ? 'left' : 'not taken for in use for days'}`, async () => {
    const { c, open } = computer()
    const a = open()
    c.put(AUTO, PROGRAM)
    c.store.set('autoUpdate:another', { state: 'applying', at: now + ahead })
    setAutoUpdate(false)
    await pass(6 * MINUTE, a)
    expect(c.files.get(AUTO)?.text).toBe(isKept ? PROGRAM : '')
  })

test('off, the clock put back: a lock that gives no sign any more is taken for left behind a minute later, as ever', async () => {
  const { c, open } = computer()
  const a = open()
  c.put(AUTO, PROGRAM)
  c.put(LOCK, '', now)
  setAutoUpdate(false)
  await pass(MINUTE, a)
  expect(c.files.get(AUTO)?.text).toBe(PROGRAM)
  now -= 3 * DAY
  await pass(12 * MINUTE, a)
  expect(c.files.get(AUTO)?.text).toBe('')
})

test('the clock put back by three days: what a window left behind is still looked for once a day', async () => {
  const { c, open } = computer('current')
  const a = open()
  setAutoUpdate(true)
  await pass(6 * MINUTE, a)
  const left = `${FOLDER}/auto-local_gone-project-pm-${OLD}.exe`
  now -= 3 * DAY
  c.put(left, PROGRAM, now - 2 * DAY)
  await pass(6 * MINUTE, a)
  expect(c.files.get(left)?.text).toBe('')
})

test('the clock put back: git is asked for its hooks folder again', async () => {
  let asked = 0
  const $ = { clock: { now: async () => now }, process: { run: async () => ({ exitCode: 0, stdout: `C:/work/hooks${asked++}\n`, stderr: '' }) } } as never
  const first = await hooksFolder($, 'C:/work/acme-clock', MINUTE)
  expect(await hooksFolder($, 'C:/work/acme-clock', MINUTE)).toBe(first)
  now -= 3 * DAY
  expect(await hooksFolder($, 'C:/work/acme-clock', MINUTE)).not.toBe(first)
})
