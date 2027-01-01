// Taking the PM role (T-230): every way in (/pm, the person's words, the button, a hand-over, the model's own pm tool)
// against every state of the project, with what each says and writes. Made-up project; nothing real is read or written.
import { expect, mock, test as kitTest } from 'claude-code/testing'
import type { TestBody, TestOptions } from 'claude-code/testing'
import type { On } from 'claude-code'

import { handoverMarker } from '../hooks/context'
import { CLAIM } from '../hooks/actions'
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
  /** Where git says each folder's repository is: its main folder. Any other folder is one of its own. */
  mains?: Record<string, string>
  /**
   * The core leaves another PM alone unless the mod, which asked the person, names it (`by_mod`, `take_over_from`), and
   * tells the PM's id to the mod alone (T-252); else it is an older one, which takes the role from anybody.
   */
  isCoreNew?: boolean
  /** The language the core answers in. */
  coreLang?: Lang
}

/** One chat (local_me) of the made-up project, and the app, disk and core around it, from memory. */
function world($: Parameters<TestBody>[0], on: On, want: Want = {}) {
  const self = want.self ?? 'local_me'
  const files = new Map<string, string>()
  const titles: Record<string, string> = { local_me: '列表頁', local_old: '規劃週會', ...want.titles }
  const [asked, toasts, renames, writes, coreCalls, contexts, tools]: [string[], string[], string[], string[], string[], string[][], string[]] = [[], [], [], [], [], [], want.core ? ['pm'] : []]
  const sources: Record<string, string> = { ...want.sources }
  const coreTakes: string[] = []
  /** The folders the core was asked about, before a claim; in either language, as its own may differ from the mod's. */
  const looks: string[] = []
  const lang = want.coreLang ?? 'zh-TW'
  const coreArgs: Record<string, unknown>[] = []
  const passedOn: Record<string, unknown>[] = []
  const broken = { app: false, write: false, open: false, core: false, git: false, status: false, claim: false, exists: false }
  const mainOf = (folder: string) => Object.entries(want.mains ?? {}).find(([one]) => norm(one) === norm(folder))?.[1] ?? folder
  /** As the core resolves it: from the folder it was started in. */
  const fullOf = (path: string) => (/^(?:[a-z]:)?[\\/]/i.test(path) ? path : `${want.cwd ?? PROJECT}\\${path}`).split(/[\\/]/).reduce<string[]>((at, part) => (part === '..' ? at.slice(0, -1) : part === '.' ? at : [...at, part]), []).join('\\')
  const fileOf = (root: string, main: string) => `${root}/projects/${keyFile(projectKey(main))}.json`
  const panes: { id: string; title: string; isShown: boolean; isFocused: boolean; isPlaced: boolean }[] = []
  const project = (pmId: string | null, main = PROJECT) => JSON.stringify({ key: projectKey(main), name: main.split('\\').at(-1), path: main, pmId, isDismissed: false, ledger: [], nextId: 1 })
  if (want.pm !== undefined) files.set(FILE, project(want.pm))
  if (want.isDamaged) files.set(FILE, project('local_old').slice(0, 40))
  files.set(`${DIR}/sessions/local_old.json`, track('local_old', { title: titles.local_old }))
  const state = { answer: want.answer ?? null, onAsk: () => {}, onCore: () => {} }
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
    if (broken.git) return { deny: '$.process.run(git) timed out' }
    if (want.mains && e.argv.includes('--git-common-dir')) return { value: { exitCode: 0, stdout: `${mainOf(String(e.init?.cwd)).replace(/\\/g, '/')}/.git\n`, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }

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
  on('fs.exists', ($, e) => (broken.exists && !norm(e.path).startsWith('C:/home') ? { deny: 'EACCES' } : { value: norm(e.path) === norm(want.cwd ?? PROJECT) || Object.keys(want.mains ?? {}).some(one => norm(one) === norm(e.path)) || files.has(norm(e.path)) || [...files.keys()].some(k => k.startsWith(`${norm(e.path)}/`)) }))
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
      if (args.action === 'status') {
        looks.push(args.project!)
        if (broken.status) return { deny: 'server gone' }
        if (want.git === 'no') return text('not in a git repository', true)
        const main = mainOf(fullOf(args.project!))
        const held = JSON.parse(files.get(fileOf(CORE, main)) ?? files.get(fileOf(DIR, main)) ?? project(null, main))
        if (want.isCoreNew && held.pmId && (e.args as { by_mod?: unknown }).by_mod !== true) held.pmId = 'another Claude Code chat'

        return text(lang === 'en' ? `Project "${main.split(/[\\/]/).at(-1)}" (${main})\nPM: ${held.pmId ?? '(nobody)'}\nWork items: 0 open of 0\nBoard: -` : `專案「${main.split(/[\\/]/).at(-1)}」（${main}）\nPM：${held.pmId ?? '（沒有）'}\n工作項目：0 項未結案，共 0 項\n看板：-`)
      }
      coreCalls.push(`${e.tool} ${args.action}`)
      coreArgs.push({ ...args })
      state.onCore()
      if (broken.claim) return { deny: 'timed out' }
      // As the real one: the repository's main folder is the project, whatever folder of it is named.
      const main = mainOf(fullOf(args.project!))
      const [CORE_FILE, FILE] = [fileOf(CORE, main), fileOf(DIR, main)]
      const now = JSON.parse(files.get(CORE_FILE) ?? files.get(FILE) ?? project(null, main))
      if (want.isCoreNew && args.action === 'claim' && !args.handover_from && now.pmId && now.pmId !== self && ((args as { by_mod?: unknown }).by_mod !== true || now.pmId !== args.take_over_from)) return text('kept', true)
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
    passedOn.push({ ...(e as unknown as Record<string, unknown>) })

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
    coreArgs,
    passedOn,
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
    fileOf,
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
        expect(said).toContain(is('這個對話已擔任「Acme Storefront」的 PM。', 'This chat is now the PM of "Acme Storefront".'))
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
    expect(said).toContain(is('這個對話已擔任', 'This chat is now the PM'))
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
    expect([words, (await w.say(words)).includes('這個對話已擔任')]).toEqual([words, true])
    expect(w.pmOf()).toBe('local_me')
  }
})

test('"PM" alone asks for it only as the first words of a chat, and never in the PM\'s own', ZH, async ($, on) => {
  const w = world($, on, { pm: null })
  await w.start()
  expect(await w.say(' pm ')).toContain('這個對話已擔任')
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
    expect(said.split('# ')[0]).toContain(isRenamed ? `這個對話已改名為「${TITLE}」` : source === 'user' ? '你取的名稱沒有動' : LEFT)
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

// ── One project, whatever folder of it the chat is in (T-252) ──

const WEB = `${PROJECT}\\packages\\web`
const TREE = 'C:\\Users\\dev\\Projects\\acme-feature'
const APP_TREE = `${PROJECT}\\.claude\\worktrees\\x`
const OTHER = 'D:\\Work\\Acme Ledger'
const MAINS = { [PROJECT]: PROJECT, [WEB]: PROJECT, [TREE]: PROJECT, [OTHER]: OTHER, [`${OTHER}\\api`]: OTHER }
const IS_PM = '這個對話已擔任「Acme Storefront」的 PM。'
const STILL = '什麼都沒有改：「Acme Storefront」的 PM 還是「規劃週會」這個對話。'
const PLACES = { 'a subfolder': WEB, 'a worktree elsewhere': TREE, 'a worktree of the app': APP_TREE } as const

for (const [place, cwd] of Object.entries(PLACES))
  for (const [way, take] of Object.entries(WAYS))
    for (const isCoreNew of [true, false]) {
      const at = `${place}, ${way}, ${isCoreNew ? 'this core' : 'an older core'}`

      test(`another PM of the repository is asked about, by the repository's name: no writes nothing, yes takes it (${at})`, ZH, async ($, on) => {
        const w = world($, on, { core: true, isCoreNew, pm: null, cwd, mains: MAINS })
        await w.start()
        // It came after this chat last looked: the button is still there.
        w.files.set(FILE, w.project('local_old') + '  ')
        w.state.onAsk = () => expect([w.writes, w.coreCalls]).toEqual([[], []])
        const said = (await take(w, 'zh-TW'))!
        expect(w.asked).toEqual(['「Acme Storefront」的 PM 現在是「規劃週會」這個對話。要改由這個對話接手嗎？'])
        expect(said).toContain(STILL)
        expect([w.writes, w.coreCalls, w.renames, w.panes]).toEqual([[], [], [], []])
        expect(w.pmOf()).toBe('local_old')

        w.state.answer = YES['zh-TW']
        const taken = (await (way === 'button' ? w.pm() : take(w, 'zh-TW')))!
        expect(w.asked.length).toBe(2)
        expect(w.pmOf()).toBe('local_me')
        expect(taken).toContain('這個對話接手當「Acme Storefront」的 PM 了（原本是「規劃週會」這個對話）。')
        expect(w.titles.local_me).toBe(TITLE)
        expect(w.coreArgs.map(one => [norm(String(one.project)), one.take_over_from, one.by_mod])).toEqual([[norm(cwd), 'local_old', true]])
        // One project, one file: none for the folder the chat is in.
        expect([...w.files.keys()].filter(path => path.includes('/projects/')).sort()).toEqual([CORE_FILE, FILE].sort())
      })
    }

for (const [place, cwd] of Object.entries(PLACES))
  test(`no PM: the chat is the repository's, and known as such when it opens again (${place})`, ZH, async ($, on) => {
    const w = world($, on, { core: true, isCoreNew: true, pm: null, cwd, mains: MAINS })
    await w.start()
    expect(await w.say('當 PM')).toContain(IS_PM)
    expect([w.pmOf(), w.titles.local_me, w.asked]).toEqual(['local_me', TITLE, []])
    await w.start()
    expect(await w.say('當 PM')).toContain('這個對話已經是「Acme Storefront」的 PM 了')
    expect(w.coreCalls).toEqual(['pm claim'])
  })

for (const [name, cwd, project] of [
  ['a subfolder by its full path', PROJECT, WEB],
  ['a subfolder from here', PROJECT, 'packages/web'],
  ['a dot', WEB, '.'],
  ['a dot, in a worktree elsewhere', TREE, '.'],
  ['a folder above', WEB, '..\\..'],
  ['a worktree elsewhere', PROJECT, '../acme-feature'],
] as const)
  test(`the tool, for ${name}: this project, so its PM is asked about`, ZH, async ($, on) => {
    const w = world($, on, { core: true, pm: 'local_old', cwd, mains: MAINS })
    await w.start()
    expect(await w.tool({ project })).toContain(STILL)
    expect(w.asked.length).toBe(1)
    expect([w.writes, w.coreCalls, w.coreTakes, w.pmOf()]).toEqual([[], [], [], 'local_old'])
  })

test('the tool with an empty hand-over is a claim like any other, and an agent makes none of either', ZH, async ($, on) => {
  const w = world($, on, { core: true, pm: 'local_old', mains: MAINS })
  await w.start()
  for (const handover_from of ['', ' ', '\n\t']) expect(await w.tool({ handover_from })).toContain(STILL)
  expect(w.asked.length).toBe(3)
  for (const handover_from of [undefined, ' ', 'local_old'])
    for (const action of ['claim', 'release']) {
      const made = (await $.tool.call({ tool: PM_TOOL, action, handover_from, agentId: 'a1' } as never)) as { deny?: string }
      expect(made.deny).toBe('Agent 不能當 PM。')
    }
  expect([w.writes, w.coreCalls, w.coreTakes, w.pmOf()]).toEqual([[], [], [], 'local_old'])
})

test('the yes is for the PM asked about: one that came in the meantime keeps the role', ZH, async ($, on) => {
  const w = world($, on, { core: true, isCoreNew: true, pm: 'local_old', cwd: WEB, mains: MAINS, answer: YES['zh-TW'], titles: { local_third: '結帳頁' } })
  await w.start()
  const third = () => void w.files.set(FILE, w.project('local_third') + '    ')
  w.state.onAsk = third
  expect(await w.pm()).toContain('PM 還是「結帳頁」這個對話')
  expect([w.coreCalls, w.pmOf()]).toEqual([[], 'local_third'])
  // And one that came between the last look and the core's own write: the core says no, and nothing is written over it.
  w.files.set(FILE, w.project('local_old') + '  ')
  w.state.onAsk = () => {}
  w.state.onCore = third
  for (const take of [() => w.pm(), () => w.say('當 PM'), () => w.tool()]) {
    w.files.set(FILE, w.project('local_old') + '  ')
    expect(await take()).toContain('PM 還是「結帳頁」這個對話')
    expect([w.pmOf(), w.renames, w.writes]).toEqual(['local_third', [], []])
  }
  // Nobody was there, and somebody came: not taken from them either.
  w.files.set(FILE, w.project(null))
  const before = w.asked.length
  expect(await w.pm()).toContain('PM 還是「結帳頁」這個對話')
  expect([w.asked.length, w.pmOf()]).toEqual([before, 'local_third'])
})

test('the tool for another project: its PM is asked about first, and the core is told whom the yes was for', ZH, async ($, on) => {
  const w = world($, on, { core: true, pm: null, mains: MAINS })
  await w.start()
  const file = w.fileOf(DIR, OTHER)
  const input = { project: `${OTHER}\\api` }
  w.files.set(file, w.project('local_old', OTHER))
  expect(await w.tool(input)).toContain('什麼都沒有改：「Acme Ledger」的 PM 還是「規劃週會」這個對話。')
  expect(w.asked).toEqual(['「Acme Ledger」的 PM 現在是「規劃週會」這個對話。要改由這個對話接手嗎？'])
  expect(w.coreTakes).toEqual([])
  w.state.answer = YES['zh-TW']
  // Another chat took it while the question was open.
  w.state.onAsk = () => void w.files.set(file, w.project('claude-code:77', OTHER) + '  ')
  expect(await w.tool(input)).toContain('PM 還是另一個 Claude Code 對話')
  expect(w.coreTakes).toEqual([])
  w.state.onAsk = () => {}
  expect(await w.tool(input)).toBe('core')
  expect([norm(String(w.passedOn[0]!.project)), w.passedOn[0]!.take_over_from, w.passedOn[0]!.by_mod]).toEqual([norm(`${OTHER}\\api`), 'claude-code:77', true])
  // No PM there: no question, and whoever came since is left alone.
  w.files.set(file, w.project(null, OTHER))
  expect(await w.tool(input)).toBe('core')
  expect([w.asked.length, w.passedOn[1]!.take_over_from]).toEqual([3, undefined])
  expect([w.writes, w.coreCalls]).toEqual([[], []])
})

test('a folder of the same name in another repository is another project', ZH, async ($, on) => {
  const twin = 'D:\\Work\\Acme Storefront'
  const w = world($, on, { core: true, isCoreNew: true, pm: 'local_old', cwd: `${twin}\\web`, mains: { [twin]: twin, [`${twin}\\web`]: twin } })
  await w.start()
  expect(await w.pm()).toContain(IS_PM)
  expect(w.asked).toEqual([])
  expect(JSON.parse(w.files.get(w.fileOf(CORE, twin))!).pmId).toBe('local_me')
  expect(w.pmOf()).toBe('local_old')
})

test('without the core, a folder stands for itself as before, and the PM of the repository is not touched', ZH, async ($, on) => {
  const w = world($, on, { pm: 'local_old', cwd: WEB, mains: MAINS })
  await w.start()
  expect(await w.pm()).toContain('這個對話已擔任「web」的 PM。')
  expect([w.asked, w.pmOf()]).toEqual([[], 'local_old'])
})

for (const [place, cwd, sign] of [
  ['a subfolder', WEB, [`${norm(PROJECT)}/.git/HEAD`, 'ref: refs/heads/main\n']],
  ['a worktree elsewhere', TREE, [`${norm(TREE)}/.git`, `gitdir: ${norm(PROJECT)}/.git/worktrees/acme-feature\n`]],
  ['the main folder', PROJECT, [`${norm(PROJECT)}/.git/HEAD`, 'ref: refs/heads/main\n']],
] as const)
  test(`git does not answer: the folders say whose repository it is, and its PM is asked about (${place})`, ZH, async ($, on) => {
    const w = world($, on, { core: true, pm: 'local_old', cwd, mains: MAINS })
    w.files.set(sign[0], sign[1])
    w.broken.git = true
    await w.start()
    for (const [way, take] of Object.entries(WAYS)) if (way !== 'button') expect(await take(w, 'zh-TW')).toContain(STILL)
    expect([w.asked.length, w.writes, w.coreCalls, w.coreTakes]).toEqual([3, [], [], []])
  })

test('neither git nor the core answers, and the folder names a repository nobody can tell: nothing is claimed', ZH, async ($, on) => {
  const w = world($, on, { core: true, pm: 'local_old', cwd: TREE, mains: MAINS })
  w.files.set(`${norm(TREE)}/.git`, 'gitdir: somewhere\n')
  w.broken.git = true
  w.broken.status = true
  await w.start()
  for (const [way, take] of Object.entries(WAYS)) if (way !== 'button') expect(await take(w, 'zh-TW')).toContain('沒有接任成功')
  expect([w.writes, w.coreCalls, w.coreTakes, w.pmOf()]).toEqual([[], [], [], 'local_old'])
})

test('a hand-over in a subfolder asks nobody', ZH, async ($, on) => {
  const w = world($, on, { core: true, isCoreNew: true, pm: 'local_old', cwd: WEB, mains: MAINS })
  w.files.set(`${DIR}/sessions/local_old.json`, track('local_old', { selfHandoff: { at: NOW, tokens: 320_000, to: 'local_me' } }))
  await w.start()
  await w.say(`${handoverMarker('local_old')} 你是「Acme Storefront」的 PM，先讀交接筆記。`)
  expect([w.asked, w.pmOf()]).toEqual([[], 'local_me'])
  expect(w.coreArgs).toEqual([{ action: 'claim', project: w.coreArgs[0]!.project, handover_from: 'local_old' }])
})

// ── A claim that could not be written (T-252) ──

for (const lang of LANGS) {
  const options = { options: { language: lang } }
  const is = (zh: string, en: string) => (lang === 'en' ? en : zh)
  const NOT_MADE = is('沒有接任成功', 'This chat did not become the PM')

  for (const core of [true, false])
    for (const [way, take] of Object.entries({ ...WAYS, marker: (w: World, _: Lang) => w.say(`${CLAIM} 你是 PM。`) })) {
      if (way === 'tool' && !core) continue

      test(`a claim that cannot be written is said to have failed, with what to do (${way}, ${core ? 'with' : 'without'} the core, ${lang})`, options, async ($, on) => {
        const w = world($, on, { core, pm: null })
        await w.start()
        w.broken.core = true
        w.broken.write = true
        const made = way === 'tool' ? (await $.tool.call({ tool: PM_TOOL, action: 'claim' } as never)) as { deny?: string } : null
        const said = made ? made.deny! : (await take(w, lang))!
        expect(said).toContain(NOT_MADE)
        expect(said).toContain(is('磁碟', 'disk'))
        expect(said).not.toMatch(CODES)
        expect(said).not.toContain('disk full')
        expect(said).not.toContain(is('# 你是', '# You are'))
        // The model hears it too, and that it is not the PM.
        if (way === 'words' || way === 'marker') expect(said).toContain(is('你不是 PM', 'You are not the PM'))
        expect([w.pmOf(), w.renames, w.coreTakes]).toEqual([null, [], []])
      })
    }

  test(`a claim that was written is not said to have failed when the board does not open (${lang})`, options, async ($, on) => {
    const w = world($, on, { core: true, pm: null })
    await w.start()
    w.broken.open = true
    expect(await w.say(SAY[lang])).toContain(is(IS_PM, 'This chat is now the PM of "Acme Storefront".'))
    expect(w.pmOf()).toBe('local_me')
  })

  // ── What is said, once, and how much of it ──

  for (const [name, more] of Object.entries({
    'no PM': {},
    'a name of the person\'s': { sources: { local_me: 'user' } },
    'a name that could not be changed': { isNameFixed: true },
    'another PM': { pm: 'local_old', answer: YES[lang] },
  } as Record<string, Want>))
    test(`what a claim brings the model is no longer than in 1.16.0, and the person reads nothing twice (${name}, ${lang})`, options, async ($, on) => {
      const most = lang === 'en' ? 7_919 : 3_275
      const w = world($, on, { core: true, pm: null, ...more })
      await w.start()
      const made = (await $.command.run({ command: 'pm', args: '' } as never)) as { text: string; context: string[] }
      expect(w.pmOf()).toBe('local_me')
      const told = made.context.join('\n').split('# ')[0]!
      for (const sentence of made.text.split(/(?<=[。.])/).filter(one => one.trim())) expect(told).not.toContain(sentence.trim())
      expect(made.text.length + told.length).toBeGreaterThan(60)
      expect(made.context.join('').length).toBeLessThan(most + 1)
    })

  test(`by words, what a claim brings the model is no longer than in 1.16.0 (${lang})`, options, async ($, on) => {
    const w = world($, on, { core: true, pm: null, sources: { local_me: 'auto' } })
    await w.start()
    const said = await w.say(SAY[lang])
    expect(said).toContain(is('# 你是', '# You are'))
    expect(said.length).toBeLessThan((lang === 'en' ? 7_919 : 3_275) + 1)
    // One word for the chat in all of it that the person reads.
    expect(said.split('# ')[0]).not.toMatch(/session/i)
  })

  test(`a name the person gave is said to be left as it is, not to have failed (${lang})`, options, async ($, on) => {
    const w = world($, on, { pm: null, titles: { local_me: '我的總管' }, sources: { local_me: 'user' } })
    await w.start()
    const said = await w.pm()
    expect(said).toContain(is('你取的名稱沒有動', 'keeps the name you gave it'))
    expect(said).not.toContain(is('沒有改成', 'did not change'))
  })
}

// ── Ways in and out that nothing kept watch on (T-252) ──

test('stepping down by the tool is the mod\'s own for this project, in whatever folder of it, and the core\'s for another', ZH, async ($, on) => {
  const w = world($, on, { core: true, isCoreNew: true, pm: null, mains: MAINS })
  await w.start()
  await w.tool()
  expect(w.titles.local_me).toBe(TITLE)
  expect(await w.tool({ action: 'release', project: OTHER })).toBe('core')
  expect([w.pmOf(), w.titles.local_me]).toEqual(['local_me', TITLE])
  expect(await w.tool({ action: 'release', project: WEB })).toContain('這個對話已卸任「Acme Storefront」的 PM')
  expect([w.pmOf(), w.titles.local_me]).toEqual([null, '列表頁'])
  expect([w.coreTakes, w.coreCalls]).toEqual([['release'], ['pm claim', 'pm release']])
})

test('the button pressed again while the question is open asks nothing more', ZH, async ($, on) => {
  const w = world($, on, { pm: null })
  await w.start()
  w.files.set(FILE, w.project('local_old') + '  ')
  const ui = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'AbovePrompt', props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 12, bodyColumns: 118, scroll: { offset: 0, bodyRows: 11 } } } as never)
  const again: Promise<unknown>[] = []
  w.state.onAsk = () => void again.push((ui.press({ key: 'pm:here' }) as Promise<unknown>).catch(() => undefined))
  await (ui.press({ key: 'pm:here' }) as Promise<unknown>)
  await w.clock.advance(1_000)
  await Promise.all(again)
  await w.clock.advance(1_000)
  await ui.unmount()
  expect(again.length).toBe(1)
  expect(w.asked.length).toBe(1)
  expect(w.toasts.length).toBe(1)
})

for (const cwd of [PROJECT, WEB])
  test(`the marker of a PM chat the mod starts: no PM, this chat, another PM (${cwd === PROJECT ? 'main folder' : 'subfolder'})`, ZH, async ($, on) => {
    const w = world($, on, { core: true, isCoreNew: true, pm: 'local_old', cwd, mains: MAINS })
    const marked = `${CLAIM} 你是「Acme Storefront」專案的 PM。`
    await w.start()
    const said = await w.say(marked)
    expect(said).toContain(STILL)
    expect(said).toContain('你不是 PM')
    expect([w.asked.length, w.writes, w.pmOf()]).toEqual([1, [], 'local_old'])
    w.state.answer = YES['zh-TW']
    await w.say(marked)
    expect([w.asked.length, w.pmOf(), w.titles.local_me]).toEqual([2, 'local_me', TITLE])
    await w.say(marked)
    expect([w.asked.length, w.coreCalls]).toEqual([2, ['pm claim']])
  })

// ── The core says whose project it is, and the present PM stays unless it is named (T-252) ──

const ODD = '/home/dev/What\u2019s next?'
const NESTED = 'C:\\Users\\dev\\.worktrees\\acme-feature'
const THIRD = '什麼都沒有改：「Acme Storefront」的 PM 還是「結帳頁」這個對話'

for (const coreLang of LANGS)
  for (const [name, project, breaks] of [
    ['a name Windows would refuse', ODD, ''],
    ['a name with the signs of the answer in it', '/home/dev/a" (b)\nPM: (nobody)\nWork items', ''],
    ['a folder that cannot be looked at', PROJECT, 'exists'],
    ['a folder only the core resolves', 'packages/api', ''],
    ['a folder git does not answer for', WEB, 'git'],
  ] as const)
    test(`the tool, for ${name}: the PM is asked about, whatever the mod makes of the path (core: ${coreLang})`, ZH, async ($, on) => {
      const mains = { ...MAINS, [ODD]: PROJECT, '/home/dev/a" (b)\nPM: (nobody)\nWork items': PROJECT, [`${PROJECT}\\packages\\api`]: PROJECT }
      const w = world($, on, { core: true, coreLang, pm: 'local_old', mains })
      await w.start()
      if (breaks) w.broken[breaks] = true
      // The model's own yes counts for nothing here.
      for (const take_over_from of [undefined, 'local_old']) expect(await w.tool({ project, take_over_from })).toContain(STILL)
      expect([w.asked.length, w.passedOn, w.coreCalls, w.pmOf()]).toEqual([2, [], [], 'local_old'])
    })

test('the core does not say who the PM is: nothing is passed on to it', ZH, async ($, on) => {
  const w = world($, on, { core: true, pm: 'local_old', mains: MAINS })
  await w.start()
  w.broken.status = true
  for (const project of [WEB, OTHER]) await w.tool({ project }).catch(() => '')
  expect([w.passedOn, w.coreCalls, w.pmOf()]).toEqual([[], [], 'local_old'])
})

for (const [way, take] of Object.entries(WAYS))
  test(`a worktree in another folder's .worktrees is its repository's project (${way})`, ZH, async ($, on) => {
    const w = world($, on, { core: true, pm: 'local_old', cwd: NESTED, mains: { ...MAINS, [NESTED]: PROJECT } })
    await w.start()
    if (way !== 'button') expect(await take(w, 'zh-TW')).toContain(STILL)
    w.files.set(FILE, w.project(null) + ' ')
    if (way !== 'button') expect(await take(w, 'zh-TW')).toContain(IS_PM)
    if (way !== 'button') expect(w.pmOf()).toBe('local_me')
  })

test('the core keeps silent on the claim, and somebody else comes meanwhile: they stay, without a word written', ZH, async ($, on) => {
  const w = world($, on, { core: true, isCoreNew: true, pm: 'local_old', answer: YES['zh-TW'], mains: MAINS, titles: { local_third: '結帳頁' } })
  await w.start()
  w.broken.claim = true
  w.state.onCore = () => void w.files.set(FILE, w.project('local_third') + '  ')
  expect(await w.pm()).toContain(THIRD)
  expect([w.pmOf(), w.writes, w.renames]).toEqual(['local_third', [], []])
  // Nobody else came: the mod's own copy names the PM, as before.
  w.files.set(FILE, w.project('local_old'))
  w.state.onCore = () => {}
  expect(await w.pm()).toContain('接手當「Acme Storefront」的 PM 了')
  expect(w.pmOf()).toBe('local_me')
})

test('asked for by /pm and by the tool at once: one question, and both hear the same', ZH, async ($, on) => {
  const w = world($, on, { core: true, isCoreNew: true, pm: 'local_old', answer: YES['zh-TW'], mains: MAINS })
  await w.start()
  const both = await Promise.all([w.pm(), w.tool(), w.tool({ project: '.' })])
  for (const said of both) expect(said).toContain('接手當「Acme Storefront」的 PM 了')
  expect([w.asked.length, w.coreCalls]).toEqual([1, ['pm claim']])
})

test('the board does not open: what is passed on is never an empty sentence', ZH, async ($, on) => {
  const w = world($, on, { core: true, pm: null, mains: MAINS })
  await w.start()
  w.broken.open = true
  const said = await w.pm()
  expect(said).not.toMatch(/轉告使用者：\s*(?:\n|$)/)
  expect(w.pmOf()).toBe('local_me')
})

test('what the model brings along as if it were the mod is never passed on', ZH, async ($, on) => {
  const w = world($, on, { core: true, isCoreNew: true, pm: 'local_old', mains: MAINS })
  await w.start()
  const own = { by_mod: true, take_over_from: 'local_old' }
  expect(await w.tool(own)).toContain(STILL)
  w.files.set(w.fileOf(DIR, OTHER), w.project('local_old', OTHER))
  expect(await w.tool({ ...own, project: OTHER })).toContain('「Acme Ledger」的 PM 還是')
  expect(w.passedOn).toEqual([])
  // What goes to the core as it is: a status, a hand-over, another project's release.
  for (const input of [{ action: 'status' }, { handover_from: 'local_old' }, { action: 'release', project: OTHER }]) await w.tool({ ...own, ...input })
  expect(w.passedOn.map(one => [one.by_mod, one.take_over_from])).toEqual([[undefined, undefined], [undefined, undefined], [undefined, undefined]])
  // The app itself fails on the way: still not passed on.
  w.broken.status = w.broken.app = true
  await w.tool({ ...own, project: OTHER })
  expect(w.passedOn.every(one => one.by_mod === undefined && one.take_over_from === undefined)).toBe(true)
})

for (const lang of LANGS)
  for (const [way, take] of Object.entries(WAYS))
    test(`an answer typed into the question takes nothing over, and says what to press (${way}, ${lang})`, { options: { language: lang } }, async ($, on) => {
      const w = world($, on, { core: true, isCoreNew: true, pm: null })
      await w.start()
      w.files.set(FILE, w.project('local_old') + '  ')
      const typed = lang === 'en' ? ['yes', 'take over', 'Take over please', 'no', '好，接手'] : ['好，接手', '好', '由這個對話接手吧', '不要', 'yes']
      for (const answer of way === 'button' ? typed.slice(0, 1) : typed) {
        w.state.answer = answer
        const said = (await take(w, lang))!
        expect(said).toContain(lang === 'en' ? 'Nothing was changed: the PM of "Acme Storefront" is still the chat "規劃週會".' : STILL)
        expect(said).toContain(lang === 'en' ? 'A typed answer does not take over.' : '打字回答不會接手。')
        expect(said).toContain(lang === 'en' ? 'say "Be the PM" again and press "Take over"' : '再說一次「當 PM」，然後按「由這個對話接手」')
        expect(said).not.toMatch(CODES)
        expect([w.pmOf(), w.writes, w.coreCalls]).toEqual(['local_old', [], []])
      }
      // The button that says no, and a closed question, hear nothing of typing.
      for (const answer of [lang === 'en' ? 'Not now' : '先不要', null]) {
        if (way === 'button') break
        w.state.answer = answer
        expect(await take(w, lang)).not.toMatch(/typed|打字/)
      }
    })

for (const lang of LANGS)
  test(`what a folder kept of its own before is said as the chat takes the role, once, with where it is, and left as it is (${lang})`, { lang } as never, async ($, on) => {
    const w = world($, on, { core: true, pm: null, cwd: WEB, mains: MAINS })
    const left = w.fileOf(DIR, WEB)
    const kept = JSON.stringify({ ...JSON.parse(w.project(null, WEB)), ledger: [{ id: 1, text: 'One', status: 'open', createdAt: 1, updatedAt: 1 }, { id: 2, text: 'Two', status: 'done', createdAt: 1, updatedAt: 1 }] })
    w.files.set(left, kept)
    await w.start()
    expect(w.toasts.join()).not.toContain(left)
    const said = await w.pm()
    expect(said.split(left).length).toBe(2)
    // Opened again, and asked again: it was said.
    await w.start()
    for (const again of [await w.pm(), await w.say('當 PM'), await w.say('One more thing')]) expect(again).not.toContain(left)
    expect(w.toasts.join()).not.toContain(left)
    expect(w.files.get(left)).toBe(kept)
  })

test('the offer put away while another chat became the PM: it stays the PM, and is not put away', ZH, async ($, on) => {
  const w = world($, on, { pm: null })
  await w.start()
  const ui = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'AbovePrompt', props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 12, bodyColumns: 118, scroll: { offset: 0, bodyRows: 11 } } } as never)
  w.files.set(FILE, w.project('local_old') + '  ')
  await ui.press({ key: 'pm:no' })
  const now = JSON.parse(w.files.get(FILE)!) as { pmId: string; isDismissed: boolean }
  expect([now.pmId, now.isDismissed]).toEqual(['local_old', false])
  await ui.unmount()
})
