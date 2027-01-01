// Taking the PM role (T-230): every way in (/pm, the person's words, the button, a hand-over, the model's own pm tool)
// against every state of the project, with what each says and writes. Made-up project; nothing real is read or written.
import { expect, mock, test as kitTest } from 'claude-code/testing'
import type { TestBody, TestOptions } from 'claude-code/testing'
import type { On } from 'claude-code'

import { handoverMarker } from '../hooks/context'
import { keyFile, projectKey } from '../hooks/sessions'

const NOW = Date.parse('2026-10-17T12:00:00.000Z')
const PROJECT = 'C:\\Users\\dev\\Projects\\Acme Storefront'
const SCRATCH = 'C:\\Users\\dev\\AppData\\Roaming\\Claude\\scratch-workspaces\\x'
const DIR = 'C:/home/.claude/project-pm'
const CORE = 'C:/home/.project-pm'
const NAME = `${keyFile(projectKey(PROJECT))}.json`
const FILE = `${DIR}/projects/${NAME}`
const CORE_FILE = `${CORE}/projects/${NAME}`
const TITLE = 'Acme Storefront · PM'
const ASK = 'AskUserQuestion'
const PM_TOOL = 'mcp__project-pm__pm'

type Lang = 'zh-TW' | 'en'
const LANGS: Lang[] = ['zh-TW', 'en']
const YES: Record<Lang, string> = { 'zh-TW': '由這個對話接手', en: 'Take over' }
const SAY: Record<Lang, string> = { 'zh-TW': '當 PM', en: 'Be the PM' }
/** Codes, commands and error words the person is never shown. */
const CODES = /local_|claude-code:|git init|ENOENT|Error:|錯誤/

const test = (name: string, options: TestOptions, body: TestBody) => kitTest(name, { timeoutMs: 20_000, ...options }, body)
const norm = (path: string) => path.replace(/\\/g, '/').replace(/^.*\/\.claude\/project-pm/, DIR).replace(/^.+\/(?=[a-z]:\/)/i, '')
const track = (id: string, extra: object = {}) => JSON.stringify({ id, title: id, cwd: PROJECT, plan: [], recap: null, ask: null, lastPrompt: '', lastAnswer: '', turnAt: NOW, planAt: NOW, ...extra })

type Want = {
  /** The project's PM to begin with. */
  pm?: string | null
  /** What the person presses in the question: a label, or null where they close it (or nobody is there). */
  answer?: string | null
  git?: 'yes' | 'no' | 'none'
  isDamaged?: boolean
  cwd?: string
  /** The core's server: connected, or not there. */
  core?: boolean
  /** Without the app's tools, as in a terminal: no id, no titles. */
  isTerminal?: boolean
  /** The app renames nothing. */
  isNameFixed?: boolean
  titles?: Record<string, string>
  /** Who named each chat, as the app's label says it: 'user', 'tool', 'auto', 'untitled', or a wording of its own. None: no label, as before. */
  sources?: Record<string, string>
  /** This chat's permission mode: the app reports it for the calling session only. */
  mode?: string
  said?: { role: string; text: string }[]
  self?: string
}

/** One chat (local_me) of the made-up project, and the app, disk and core around it, from memory. */
function world($: Parameters<TestBody>[0], on: On, want: Want = {}) {
  const self = want.self ?? 'local_me'
  const files = new Map<string, string>()
  const titles: Record<string, string> = { local_me: '列表頁', local_old: '規劃週會', ...want.titles }
  const [asked, toasts, renames, writes, coreCalls, contexts, tools]: [string[], string[], string[], string[], string[], string[][], string[]] = [[], [], [], [], [], [], want.core ? ['pm'] : []]
  const sources: Record<string, string> = { ...want.sources }
  const coreTakes: string[] = []
  const broken = { app: false, write: false, open: false, core: false }
  const panes: { id: string; title: string; isShown: boolean; isFocused: boolean; isPlaced: boolean }[] = []
  const project = (pmId: string | null) => JSON.stringify({ key: projectKey(PROJECT), name: 'Acme Storefront', path: PROJECT, pmId, isDismissed: false, ledger: [], nextId: 1 })
  if (want.pm !== undefined) files.set(FILE, project(want.pm))
  if (want.isDamaged) files.set(FILE, project('local_old').slice(0, 40))
  files.set(`${DIR}/sessions/local_old.json`, track('local_old', { title: titles.local_old }))
  const state = { answer: want.answer ?? null, onAsk: () => {} }
  const clock = mock.clock(on, { now: NOW })
  /** The app's label (its own code: quotes in a name are shown single, and nothing says so where the person named it). */
  const labelOf = (id: string) => {
    const by = sources[id]
    if (by === undefined) return undefined
    const said: Record<string, string> = { user: '', tool: ' (title set by an agent)', auto: ' (auto-generated title)' }
    const name = by === 'untitled' ? 'untitled' : `"${titles[id]!.replace(/["\u201c\u201d]/g, "'")}"${said[by] ?? by}`

    return `${name}, folder ${PROJECT}, last active 2026-10-17 (${id})`
  }
  const text = (value: string, isError = false) => ({ value: { content: [{ type: 'text' as const, text: value }], isError } })

  mock.env(on, { USERPROFILE: 'C:\\home' })
  on('process.run', ($, e) => {
    if (e.argv[0] !== 'git' || want.git === 'none') return { deny: `$.process.run(${e.argv[0]}) failed to start: ENOENT` }
    const isNo = want.git === 'no'

    return { value: { exitCode: isNo ? 128 : 0, stdout: isNo ? '' : 'true', stderr: isNo ? 'fatal: not a git repository (or any of the parent directories): .git\n' : '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('session.cwd', () => ({ value: want.cwd ?? PROJECT }))
  on('session.id', () => ({ value: 'here' }))
  on('session.messages', () => ({ value: want.said ?? [] }) as never)
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('tool.register', ($, e) => {
    tools.push(e.name)

    return { value: { tool: `mcp__project-pm__${e.name}` } }
  })
  on('tool.list', () => ({ value: tools.map(name => ({ name: `mcp__project-pm__${name}`, description: name, mcp: true })) }))
  on('ui.open', ($, e) => {
    if (broken.open) return { deny: 'no room' }
    if (!panes.some(pane => pane.id === e.id)) panes.push({ id: e.id, title: e.title ?? e.id, isShown: true, isFocused: false, isPlaced: true })

    return { value: { isPlaced: true } }
  })
  on('ui.panes', () => ({ value: [...panes] }))
  on('ui.close', () => {
    panes.length = 0

    return { value: undefined }
  })
  on('ui.toast', ($, e) => {
    toasts.push(String(e.text))

    return { value: undefined } as never
  })
  on('fs.exists', ($, e) => ({ value: norm(e.path) === norm(want.cwd ?? PROJECT) || files.has(norm(e.path)) || [...files.keys()].some(k => k.startsWith(`${norm(e.path)}/`)) }))
  on('fs.read', ($, e) => {
    const found = files.get(norm(e.path))
    if (found === undefined) throw new Error(`ENOENT ${e.path}`)

    return { value: found }
  })
  on('fs.write', ($, e) => {
    if (broken.write && norm(e.path).includes('/projects/')) return { deny: 'disk full' }
    if (norm(e.path).includes('/projects/')) writes.push(norm(e.path))
    files.set(norm(e.path), e.text)

    return { value: undefined }
  })
  on('fs.stat', ($, e) => {
    const found = files.get(norm(e.path))
    if (found === undefined) throw new Error(`ENOENT ${e.path}`)

    return { value: { kind: 'file' as const, size: found.length, mtimeMs: found.length, isLink: false } }
  })
  on('fs.list', ($, e) => {
    const dir = norm(e.path)

    return { value: [...files.keys()].filter(k => k.startsWith(`${dir}/`) && !k.slice(dir.length + 1).includes('/')).map(k => ({ name: k.slice(dir.length + 1), kind: 'file' as const, size: 1, mtimeMs: files.get(k)!.length, isLink: false })) }
  })
  on('mcp.call', ($, e) => {
    const args = (e.args ?? {}) as Record<string, string>
    if (e.server === 'project-pm') {
      if (broken.core) return { deny: 'server gone' }
      if (!want.core) return text('not connected', true)
      coreCalls.push(`${e.tool} ${args.action}`)
      const now = JSON.parse(files.get(CORE_FILE) ?? files.get(FILE) ?? project(null))
      const next = JSON.stringify({ ...now, pmId: args.action === 'claim' ? (want.isTerminal ? 'claude-code:here' : self) : null, schema: 2, revision: (now.revision ?? 0) + 1 })
      files.set(CORE_FILE, next)
      files.set(FILE, next)
      writes.push(CORE_FILE)

      return text('ok')
    }
    if (want.isTerminal) return text('not connected', true)
    const id = args.session_id === 'self' ? self : args.session_id!
    if (e.tool === 'get_session') {
      if (broken.app || titles[id] === undefined) return text('no such session', true)

      return text(JSON.stringify({ sessionId: id, title: titles[id], label: labelOf(id), cwd: want.cwd ?? PROJECT, permissionMode: args.session_id === 'self' ? want.mode : undefined }))
    }
    if (e.tool === 'set_session_title') {
      renames.push(`${args.session_id}: ${args.title}`)
      if (want.isNameFixed) return text('The user declined.', true)
      titles[id] = args.title!
      if (sources[id] !== undefined) sources[id] = 'tool'

      return text('Renamed.')
    }
    if (e.tool === 'list_sessions') return text('[]')

    return text('unknown', true)
  })
  on('tool.call', { tool: ASK }, ($, e) => {
    const question = (e as unknown as { questions: { question: string }[] }).questions[0]!.question
    asked.push(question)
    state.onAsk()
    if (state.answer === null) return { deny: 'dismissed' }

    return { result: { questions: [], answers: { [question]: state.answer } } } as never
  })
  on('prompt.submit', ($, e) => {
    contexts.push([...(e.context ?? [])])

    return { text: e.text } as never
  })
  on('prompt.compose', () => ({ sections: [] }))
  // The core's own pm tool: what the mod passes on ends here.
  on('tool.call', { tool: PM_TOOL }, ($, e) => {
    coreTakes.push(String((e as unknown as { action?: string }).action))

    return { result: 'core' } as never
  })

  /** `work`, with the clock moved on: a file that does not read is looked at again after a wait. */
  const during = async <T>(work: Promise<T>): Promise<T> => {
    let isDone = false
    const end = work.finally(() => {
      isDone = true
    })
    for (let i = 0; i < 200 && !isDone; i++) await clock.advance(50)

    return end
  }

  return {
    files,
    titles,
    broken,
    coreTakes,
    asked,
    toasts,
    renames,
    writes,
    coreCalls,
    contexts,
    panes,
    state,
    clock,
    project,
    pmOf: () => (JSON.parse(files.get(CORE_FILE) ?? files.get(FILE) ?? '{"pmId":null}') as { pmId: string | null }).pmId,
    mine: () => JSON.parse(files.get(`${DIR}/sessions/${self}.json`) ?? '{}') as { pmTitle?: { set: string; before: string | null } | null; isBoardOpen?: boolean },
    start: () => during($.session.start({ cwd: want.cwd ?? PROJECT, surface: 'desktop', isInteractive: true } as never)),
    /** What the person is told through the model, the whole context a message brings it; '' where it brings none. */
    say: async (words: string, more: object = {}) => {
      await during($.prompt.submit({ text: words, ...more } as never) as Promise<unknown>)

      return (contexts.at(-1) ?? []).join('\n')
    },
    pm: async (args = '') => {
      const made = (await during($.command.run({ command: 'pm', args } as never) as Promise<unknown>)) as { text?: string; context?: string[] }

      return [made.text ?? '', ...(made.context ?? [])].join('\n')
    },
    press: async () => {
      const ui = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'AbovePrompt', props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 12, bodyColumns: 118, scroll: { offset: 0, bodyRows: 11 } } } as never)
      const isThere = !!(await ui.find({ key: 'pm:here' }))
      if (isThere) await during(ui.press({ key: 'pm:here' }) as Promise<unknown>)
      // A file that does not read is looked at again after a wait.
      await clock.advance(1_000)
      await ui.unmount()

      return isThere ? toasts.splice(0).join('\n') : null
    },
    tool: async (input: object = {}) => String(((await during($.tool.call({ tool: PM_TOOL, action: 'claim', ...input } as never) as Promise<unknown>)) as { result?: unknown; deny?: string }).result ?? ''),
  }
}

type World = ReturnType<typeof world>
/** The ways a person takes the role. The button is there only where no PM was known: another came since. */
const WAYS: Record<string, (w: World, lang: Lang) => Promise<string | null>> = {
  '/pm': w => w.pm(),
  words: (w, lang) => w.say(SAY[lang]),
  button: w => w.press(),
  tool: w => w.tool(),
}

for (const lang of LANGS) {
  const options = { options: { language: lang } }
  const is = (zh: string, en: string) => (lang === 'en' ? en : zh)

  for (const core of [true, false])
    for (const [way, take] of Object.entries(WAYS)) {
      if (way === 'tool' && !core) continue
      const at = `${way}, ${core ? 'with' : 'without'} the core, ${lang}`

      test(`no PM: the chat is the PM, its board opens, it is named and all of it is said (${at})`, options, async ($, on) => {
        const w = world($, on, { core, pm: null })
        await w.start()
        const said = (await take(w, lang))!
        expect(w.pmOf()).toBe('local_me')
        expect(w.asked).toEqual([])
        expect(w.panes.map(pane => pane.title)).toEqual([TITLE])
        expect(w.titles.local_me).toBe(TITLE)
        expect(w.renames).toEqual([`self: ${TITLE}`])
        expect(said).toContain(is('此 Session 已擔任「Acme Storefront」的 PM。', 'This session is now the PM of "Acme Storefront".'))
        expect(said).toContain(is(`這個對話已改名為「${TITLE}」。`, `This chat is now called "${TITLE}".`))
        expect(said).toContain('/board')
        // The model has the PM's rules from this very message on.
        if (way !== 'button') expect(said).toContain(is('# 你是「Acme Storefront」專案的 PM', '# You are the PM'))
        if (core) expect(w.coreCalls).toEqual(['pm claim'])
      })

      test(`another PM: asked once, by title, with nothing written; no leaves it, yes takes it (${at})`, options, async ($, on) => {
        const w = world($, on, { core, pm: null })
        await w.start()
        // It came after this chat last looked: the button is still there.
        w.files.set(FILE, w.project('local_old') + '  ')
        w.state.onAsk = () => expect(w.writes).toEqual([])
        const said = (await take(w, lang))!
        expect(w.asked.length).toBe(1)
        expect(w.asked[0]).toContain(is('「規劃週會」這個對話', 'the chat "規劃週會"'))
        expect(w.asked[0]).not.toMatch(CODES)
        expect(said).toContain(is('什麼都沒有改', 'Nothing was changed'))
        expect(said).toContain('規劃週會')
        expect(said).not.toMatch(CODES)
        expect([w.writes, w.renames, w.coreCalls, w.panes]).toEqual([[], [], [], []])
        expect(w.pmOf()).toBe('local_old')

        w.state.answer = YES[lang]
        // The button went with the news that there is a PM: the same press again is /pm's.
        const taken = (await (way === 'button' ? w.pm() : take(w, lang)))!
        expect(w.asked.length).toBe(2)
        expect(w.pmOf()).toBe('local_me')
        expect(taken).toContain(is('接手當「Acme Storefront」的 PM', 'took over as the PM of "Acme Storefront"'))
        expect(taken).toContain('規劃週會')
        expect(taken.split('# ')[0]).not.toMatch(CODES)
      })

      test(`no Git, and a project that cannot be read: said in plain words, nothing written (${at})`, options, async ($, on) => {
        const w = world($, on, { core, pm: null, git: 'no' })
        await w.start()
        const said = (await take(w, lang))!
        expect(said).toContain(is('還沒開始用 Git 記錄修改', 'does not keep a record of its changes with Git yet'))
        expect(said).not.toMatch(CODES)
        w.files.set(FILE, w.project('local_old').slice(0, 40))
        const unread = (await take(w, lang)) ?? (await w.pm())
        expect(unread).toContain(is('讀不到「Acme Storefront」的工作清單', 'The work list of "Acme Storefront" cannot be read'))
        expect(unread).not.toMatch(/git init|ENOENT/)
        expect([w.writes, w.renames, w.coreCalls, w.asked, w.panes]).toEqual([[], [], [], [], []])
      })
    }

  for (const core of [true, false])
    test(`the PM already: said, its board opens, and nothing is registered twice (${core ? 'with' : 'without'} the core, ${lang})`, options, async ($, on) => {
      const w = world($, on, { core, pm: 'local_me', titles: { local_me: '我的總管' } })
      await w.start()
      await $.command.run({ command: 'board', args: '' } as never)
      const already = is('這個對話已經是「Acme Storefront」的 PM 了', 'This chat is the PM of "Acme Storefront" already')
      expect(await w.pm()).toContain(already)
      expect(w.panes.length).toBe(1)
      expect(await w.say(SAY[lang])).toContain(already)
      if (core) expect(await w.tool()).toContain(already)
      // The band offers it no role to take.
      expect(await w.press()).toBe(null)
      expect([w.writes, w.coreCalls, w.renames, w.asked]).toEqual([[], [], [], []])
      expect(w.titles.local_me).toBe('我的總管')
    })

  test(`no Git on the computer: plain words, nothing written (${lang})`, options, async ($, on) => {
    const w = world($, on, { pm: null, git: 'none' })
    await w.start()
    for (const said of [await w.pm(), await w.say(SAY[lang]), (await w.press())!]) {
      expect(said).toContain('https://git-scm.com')
      expect(said).not.toMatch(CODES)
    }
    expect([w.writes, w.renames, w.panes]).toEqual([[], [], []])
  })

  test(`a terminal: with the core the chat is the PM and hears how to name itself; without it, where to go (${lang})`, options, async ($, on) => {
    const w = world($, on, { isTerminal: true, core: true, pm: null })
    await w.start()
    const said = await w.say(SAY[lang])
    expect(w.pmOf()).toBe('claude-code:here')
    expect(said).toContain(`/rename ${TITLE}`)
    expect(said).toContain(is('此 Session 已擔任', 'This session is now the PM'))
    expect(await w.pm()).toContain(is('已經是', 'already'))
    expect(w.coreCalls).toEqual(['pm claim'])
  })

  test(`a terminal without the core: says where a PM can be (${lang})`, options, async ($, on) => {
    const w = world($, on, { isTerminal: true, pm: null })
    await w.start()
    for (const said of [await w.pm(), await w.say(SAY[lang])]) {
      expect(said).toContain(is('請在 Claude Code 桌面版打開這個專案', 'Open the project in the Claude Code desktop app'))
      expect(said).not.toMatch(CODES)
    }
    expect([w.writes, w.renames]).toEqual([[], []])
  })

  test(`a name the app will not change: the chat is the PM all the same, and hears how to do it by hand (${lang})`, options, async ($, on) => {
    const w = world($, on, { pm: null, isNameFixed: true })
    await w.start()
    const said = await w.say(SAY[lang])
    expect(w.pmOf()).toBe('local_me')
    expect(said).toContain(is(`把它改名為「${TITLE}」`, `rename it to "${TITLE}"`))
    expect(said.split('# ')[0]).not.toMatch(CODES)
  })
}

const ZH = { options: { language: 'zh-TW' } } as const

test('a scratch folder has no PM, and says so the same way by /pm and by words', ZH, async ($, on) => {
  const w = world($, on, { cwd: SCRATCH })
  await w.start()
  for (const said of [await w.pm(), await w.say('當 PM')]) expect(said).toContain('這個對話在臨時資料夾裡')
  // No project, so no button for it.
  expect(await w.press()).toBe(null)
  expect([w.writes, w.renames, w.asked]).toEqual([[], [], []])
})

test('the words that ask for it, in any chat, and the ones that only speak of it', ZH, async ($, on) => {
  const earlier = [{ role: 'user', text: '幾點開會？' }, { role: 'assistant', text: '上午還是下午？' }]
  const w = world($, on, { pm: null, said: earlier })
  await w.start()
  for (const words of ['PM', ' pm ', '明天 3 PM 開會', 'PM 的英文全名是什麼？', '當 PM 要做什麼？', '不要當 PM', '當 PM？', '誰當這個專案的 PM', 'What does it take to be the PM?', 'Be the PM of sales in this role play', '3 PM']) {
    expect(await w.say(words)).toBe('')
    expect([words, w.pmOf()]).toEqual([words, null])
  }
  for (const words of ['當 PM', '當PM', ' 當 pm。 ', '「當 PM」', '請當這個專案的 PM', '请当这个项目的 PM', '麻煩你來當 PM', 'Be the PM', 'be the pm.', '"Be the PM"', 'Be the PM for this project', 'Please be the project manager', 'Be this project’s PM']) {
    w.files.set(FILE, w.project(null) + ' '.repeat(w.writes.length + 3))
    expect([words, (await w.say(words)).includes('此 Session 已擔任')]).toEqual([words, true])
    expect(w.pmOf()).toBe('local_me')
  }
})

test('"PM" alone asks for it only as the first words of a chat, and never in the PM\'s own', ZH, async ($, on) => {
  const w = world($, on, { pm: null })
  await w.start()
  expect(await w.say(' pm ')).toContain('此 Session 已擔任')
  // The PM's chat speaks of the PM: no claim, no answer of the mod's. (The world still says nothing came before.)
  w.writes.length = 0
  await w.say('PM 的工作有哪些？')
  expect(w.writes).toEqual([])
})

test('only the person gives the role: another chat, a schedule, a command and an agent do not', ZH, async ($, on) => {
  const w = world($, on, { pm: null, core: true })
  await w.start()
  for (const more of [{ origin: { kind: 'peer' } }, { origin: { kind: 'scheduled-trigger' } }, { origin: { kind: 'plugin', name: 'other' } }, { isMeta: true }]) await w.say('當 PM', more)
  const denied = (await $.tool.call({ tool: PM_TOOL, action: 'claim', agentId: 'a1' } as never)) as { deny?: string }
  expect(denied.deny).toContain('Agent')
  expect(w.pmOf()).toBe(null)
  expect(w.writes).toEqual([])
})

test('a PM in another tool is named by the tool, and the yes holds for that one alone', ZH, async ($, on) => {
  const w = world($, on, { pm: 'antigravity:4f1c', answer: YES['zh-TW'] })
  await w.start()
  // A third chat takes the role while the question is open.
  w.state.onAsk = () => void w.files.set(FILE, w.project('claude-code:77') + '    ')
  expect(await w.pm()).toContain('另一個 Claude Code 對話')
  expect(w.asked[0]).toContain('Antigravity 裡的一個對話')
  expect(w.asked[0]).not.toContain('4f1c')
  expect(w.pmOf()).toBe('claude-code:77')
})

test('a hand-over asks nobody, names the new chat and takes the name from the old one', ZH, async ($, on) => {
  const w = world($, on, { pm: 'local_old', titles: { local_old: TITLE } })
  w.files.set(`${DIR}/sessions/local_old.json`, track('local_old', { title: TITLE, pmTitle: { set: TITLE, before: '規劃週會' }, selfHandoff: { at: NOW, tokens: 320_000, to: 'local_me' } }))
  await w.start()
  await w.say(`${handoverMarker('local_old')} 你是「Acme Storefront」的 PM，先讀交接筆記。`)
  expect(w.asked).toEqual([])
  expect(w.pmOf()).toBe('local_me')
  expect(w.titles).toEqual({ local_me: TITLE, local_old: '規劃週會' })
})

for (const [name, kept, now, after] of [
  ['the name it got goes back to the one before', { set: TITLE, before: '規劃週會' }, TITLE, '規劃週會'],
  ['one started as the PM, which no record says, keeps the project alone', undefined, TITLE, 'Acme Storefront'],
  ['a name the person gave it stays', { set: TITLE, before: '規劃週會' }, '小美的 PM', '小美的 PM'],
] as const)
  test(`a chat that is replaced: ${name}`, ZH, async ($, on) => {
    const w = world($, on, { pm: 'local_old', answer: YES['zh-TW'], titles: { local_old: now } })
    w.files.set(`${DIR}/sessions/local_old.json`, track('local_old', { title: now, ...(kept ? { pmTitle: kept } : {}) }))
    await w.start()
    await w.pm()
    expect(w.titles).toEqual({ local_me: TITLE, local_old: after })
  })

test('stepping down takes the name back, and a name of the person\'s stays; taking it again names it again', ZH, async ($, on) => {
  const w = world($, on, { pm: null })
  await w.start()
  await w.pm()
  expect(w.mine().pmTitle).toEqual({ set: TITLE, before: '列表頁' })
  await w.pm('off')
  expect(w.titles.local_me).toBe('列表頁')
  expect(w.mine().pmTitle ?? null).toBe(null)
  await w.pm()
  w.titles.local_me = '我的總管'
  // Renamed by the person since: neither another word for it nor stepping down touches it.
  await w.pm()
  await w.say('當 PM')
  await w.pm('off')
  expect(w.titles.local_me).toBe('我的總管')
})

test('opened again, the PM is known with no rename; one replaced while it was closed loses the name', ZH, async ($, on) => {
  const w = world($, on, { pm: 'local_me', titles: { local_me: '我的總管' } })
  await w.start()
  await w.clock.advance(61_000)
  expect(w.renames).toEqual([])
  expect(w.panes.length).toBe(1)
})

test('replaced while it was closed: the chat loses the name it got as it opens', ZH, async ($, on) => {
  const w = world($, on, { pm: 'antigravity:4f1c', titles: { local_me: TITLE } })
  w.files.set(`${DIR}/sessions/local_me.json`, track('local_me', { title: TITLE, pmTitle: { set: TITLE, before: '列表頁' } }))
  await w.start()
  expect(w.titles.local_me).toBe('列表頁')
})

test('a project that cannot be read as the chat opens takes no name away', ZH, async ($, on) => {
  const w = world($, on, { isDamaged: true, titles: { local_me: TITLE } })
  w.files.set(`${DIR}/sessions/local_me.json`, track('local_me', { title: TITLE, pmTitle: { set: TITLE, before: '列表頁' } }))
  await w.start()
  expect(w.renames).toEqual([])
})

test('the board the claim opened stays closed once the person closed it', ZH, async ($, on) => {
  const w = world($, on, { pm: null })
  await w.start()
  await w.say('當 PM')
  expect(w.panes.length).toBe(1)
  await $.command.run({ command: 'board', args: '' } as never)
  await w.say('繼續')
  await w.clock.advance(6 * 60_000)
  expect(w.panes).toEqual([])
})

// ── A name the person gave (T-252) ──

const LEFT = '這個對話的名稱沒有改成'
const BYPASS = 'bypassPermissions'

for (const [name, source, mode, title, isRenamed] of [
  ['the person named it, in bypass mode', 'user', BYPASS, '我的總管', false],
  ['the person named it, in the normal mode', 'user', 'default', '我的總管', false],
  ['the person named it like an agent would', 'user', BYPASS, '週會 (title set by an agent)', false],
  ['the person put quotes and a folder in the name', 'user', BYPASS, 'A" (title set by an agent), folder x', false],
  ['a wording not known here, in bypass mode', ' (named by someone)', BYPASS, '列表頁', false],
  ['a wording not known here, in the normal mode', ' (named by someone)', 'default', '列表頁', true],
  ['no label at all, in bypass mode', undefined, BYPASS, '列表頁', false],
  ['no label at all, in the normal mode', undefined, 'default', '列表頁', true],
  ['an agent named it', 'tool', BYPASS, '列表頁', true],
  ['an agent named it, with quotes and a folder in the name', 'tool', BYPASS, 'A", folder x', true],
  ['the app named it', 'auto', BYPASS, '列表頁', true],
  ['it has no name yet', 'untitled', BYPASS, '', true],
] as const)
  test(`a claim and the name: ${name}`, ZH, async ($, on) => {
    const w = world($, on, { pm: null, mode, titles: { local_me: title }, sources: source === undefined ? {} : { local_me: source } })
    await w.start()
    const said = await w.pm()
    expect(w.pmOf()).toBe('local_me')
    expect(w.asked).toEqual([])
    expect(w.renames).toEqual(isRenamed ? [`self: ${TITLE}`] : [])
    expect(w.titles.local_me).toBe(isRenamed ? TITLE : title)
    expect(said.split('# ')[0]).toContain(isRenamed ? `這個對話已改名為「${TITLE}」` : LEFT)
  })

test('a claim while the app does not say who named the chat renames nothing', ZH, async ($, on) => {
  const w = world($, on, { pm: null, mode: 'default', sources: { local_me: 'tool' } })
  await w.start()
  w.broken.app = true
  expect(await w.pm()).toContain(LEFT)
  expect(w.pmOf()).toBe('local_me')
  expect(w.renames).toEqual([])
})

for (const [name, source, mode, isBack] of [
  ['the person gave it the PM name', 'user', BYPASS, false],
  ['the person gave it the PM name, normal mode', 'user', 'default', false],
  ['who named it cannot be told, in bypass mode', undefined, BYPASS, false],
  ['who named it cannot be told, in the normal mode', undefined, 'default', true],
  ['an agent gave it the PM name', 'tool', BYPASS, true],
] as const) {
  const sources: Record<string, string> = source === undefined ? {} : { local_me: source, local_old: source }

  test(`stepping down: ${name}`, ZH, async ($, on) => {
    const w = world($, on, { pm: 'local_me', mode, sources, titles: { local_me: TITLE } })
    await w.start()
    await w.pm('off')
    expect(w.titles.local_me).toBe(isBack ? 'Acme Storefront' : TITLE)
    expect(w.renames.length).toBe(isBack ? 1 : 0)
  })

  test(`a chat that is replaced: ${name}`, ZH, async ($, on) => {
    const w = world($, on, { pm: 'local_old', answer: YES['zh-TW'], mode, sources, titles: { local_old: TITLE } })
    await w.start()
    await w.pm()
    expect(w.titles.local_old).toBe(isBack ? 'Acme Storefront' : TITLE)
  })
}

// ── The core's pm tool when the mod's own way fails (T-252) ──

const FAILED = '什麼都沒有改'

test('a claim by the tool that fails is refused: the core does not take over unasked', ZH, async ($, on) => {
  const w = world($, on, { core: true, pm: null })
  await w.start()
  w.broken.core = true
  w.broken.write = true
  const made = (await $.tool.call({ tool: PM_TOOL, action: 'claim' } as never)) as { deny?: string }
  expect(made.deny).toContain(FAILED)
  expect(made.deny).not.toMatch(CODES)
  expect(w.coreTakes).toEqual([])
  expect(w.pmOf()).toBe(null)
})

test('a claim by the tool that fails after the chat is the PM is not said to have changed nothing', ZH, async ($, on) => {
  const w = world($, on, { core: true, pm: null })
  await w.start()
  w.broken.open = true
  expect(await w.tool()).toBe('core')
  expect(w.pmOf()).toBe('local_me')
})

test('what the core does itself still reaches it: status, and a hand-over', ZH, async ($, on) => {
  const w = world($, on, { core: true, pm: 'local_old' })
  await w.start()
  await w.tool({ action: 'status' })
  await w.tool({ handover_from: 'local_old' })
  expect(w.coreTakes).toEqual(['status', 'claim'])
})
