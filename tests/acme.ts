// A made-up project for the tests that draw the board and the band (T-179): "Acme Storefront" and an engine pretended
// from memory, whose state a test sets as it likes, so that one drawing is one call. No real session, no real file.
import type { EngineInterface } from 'claude-code'

import { renderBand } from '../hooks/band'
import { NO_METER } from '../hooks/meter'
import { projectKey } from '../hooks/sessions'
import { NO_SETUP } from '../hooks/setup'
import { renderPane } from '../hooks/view'
import type { AgentRecord, LedgerItem, Meter, ProjectFile, Session, Setup, Track } from '../types'

export const NOW = Date.parse('2026-10-17T12:00:00.000Z')
export const MINUTE = 60_000
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR
export const PATH = '/work/Acme Storefront'
export const KEY = projectKey(PATH)

export type Drawn = { type?: string; props?: Record<string, unknown> & { key?: string; label?: string }; children?: unknown; onPress?: (press?: unknown) => unknown }
type State = Record<string, unknown>
/** `isWorking`: a turn of this chat runs, as the app says it to the band. */
type Site = { surface: 'desktop' | 'terminal'; bodyColumns: number; isWorking?: boolean }

const session = (id: string, title: string, minutes: number, isRunning = false): Session => ({ id, title, cwd: PATH, isRunning, lastActivityAt: new Date(NOW - minutes * MINUTE).toISOString(), isPinned: false, hasOpenPr: false })
export const track = (id: string, title: string, minutes: number, more: Partial<Track> = {}): Track => ({ id, title, cwd: PATH, plan: [], recap: null, ask: null, lastPrompt: '', lastAnswer: '', turnAt: NOW - minutes * MINUTE, planAt: NOW - minutes * MINUTE, ...more })
export const item = (id: number, text: string, owner: string | null = null, more: Partial<LedgerItem> = {}): LedgerItem => ({ id, text, owner, status: 'open', note: '', createdAt: NOW - 2 * DAY, updatedAt: NOW - HOUR, ...more })
export const agent = (id: string, description: string, code: number | null, more: Partial<AgentRecord> = {}): AgentRecord => ({ id, description, item: code, type: 'general-purpose', isolated: true, state: 'running', startedAt: NOW - 3 * MINUTE, tokens: 41_000, tools: 23, ...more })
export const report = (status: string, summary: string, minutes: number, more: object = {}): Partial<Track> => ({ report: { status, summary, ...more } as Track['report'], reportAt: NOW - minutes * MINUTE })

const DONE = ['首頁載入速度', '購物車數量', '訂單匯出', '商品分類', '會員登入', '搜尋排序'].map((text, i) => item(i + 1, text, null, { status: 'done', closedAt: NOW - (9 - i) * DAY, updatedAt: NOW - (9 - i) * DAY }))

/** The PM's own project in an ordinary hour: one chat asks, one failed its QA, one waits for QA, one agent runs, two items wait. */
export function acmeState(): State {
  const ledger = [
    ...DONE,
    item(7, '停用 v1 優惠券欄位', 's_ask'),
    item(8, '首頁節慶橫幅', 's_banner', { qa: { result: 'pass', by: 'agent:q1', at: NOW - 17 * MINUTE, note: '' } }),
    item(9, '修正訂單通知信的錯字', 's_letter'),
    item(10, '修正結帳稅額四捨五入', 's_tax', { qa: { result: 'fail', by: 'agent:q2', at: NOW - 6 * MINUTE, note: '兩件商品時少一元' } }),
    item(11, '為商品圖片補上替代文字', 'agent:a11'),
    item(12, '商品頁的尺寸表'),
    item(13, '退貨流程說明'),
  ]
  const project: ProjectFile = { key: KEY, name: 'Acme Storefront', path: PATH, pmId: 'local_pm', isDismissed: false, ledger, nextId: 14, releases: Array.from({ length: 8 }, (_, i) => ({ tag: `v0.${i + 1}.0`, at: NOW - (40 - i * 4) * DAY })) }
  // Without the PM's own chat, where the board is: the app's list never holds the one that asks for it.
  const list = [session('s_ask', '優惠券欄位', 12), session('s_banner', '節慶橫幅', 17), session('s_letter', '通知信', 2), session('s_tax', '結帳稅額', 6), session('s_old', '舊的匯出按鈕', 60 * 30), session('s_older', '查付款紀錄', 60 * 50)]
  const done = { delivery: 'not_needed' }

  return {
    me: { id: 'local_pm', title: 'PM', projectKey: KEY, projectName: 'Acme Storefront', projectPath: PATH, isScratch: false, isPm: true },
    sessions: { list, fetchedAt: NOW - 20_000, error: null },
    tracks: {
      local_pm: track('local_pm', 'PM', 1, report('done', '已派工', 1, done)),
      s_ask: track('s_ask', '優惠券欄位', 12, { ...report('waiting_user', '欄位已停用，等你決定', 12), ask: '舊的優惠券欄位，這次就刪掉，還是先保留？' }),
      s_banner: track('s_banner', '節慶橫幅', 17, report('done', '橫幅做好了', 17, done)),
      s_letter: track('s_letter', '通知信', 2, report('done', '錯字改好了', 2, done)),
      s_tax: track('s_tax', '結帳稅額', 6, { plan: [{ content: '找出少一元的原因', status: 'completed' }, { content: '補上兩件商品的測試', status: 'in_progress' }], ...report('in_progress', '正在補測試', 6) }),
      s_old: track('s_old', '舊的匯出按鈕', 60 * 30, report('done', '已移除', 60 * 30, done)),
      s_older: track('s_older', '查付款紀錄', 60 * 50, report('done', '查完了', 60 * 50, done)),
    },
    projects: { [KEY]: project },
    agents: [agent('a11', 'T-11 補上圖片替代文字', 11)],
    meter: { ...NO_METER, limits: [{ kind: 'five_hour', percent: 14, resetsAt: NOW + 3 * HOUR }, { kind: 'seven_day', percent: 76, resetsAt: NOW + 3 * DAY }], limitsAt: NOW, battery: { percent: 77, isPluggedIn: true }, lookedAt: NOW, cpu: 6, rows: [{ kind: 'item', id: 10, percent: 38, reread: 71 }, { kind: 'pm', percent: 27, reread: 60 }, { kind: 'item', id: 8, percent: 21, reread: 40 }, { kind: 'other', percent: 14, reread: 0 }], why: { kind: 'item', id: 10, fails: 2, reread: 71 } } as Meter,
    setup: { ...NO_SETUP, phase: 'set', project: KEY, version: '1.11.0' } as Setup,
  }
}

const isDrawn = (one: unknown): one is Drawn => !!one && typeof one === 'object' && !Array.isArray(one)
/** Every element of a tree, outermost first. */
export const every = (one: unknown): Drawn[] => (Array.isArray(one) ? one.flatMap(every) : isDrawn(one) ? [one, ...every(one.children)] : [])
/** The words of a tree, run together as an element's own. */
export const textOf = (one: unknown): string => (typeof one === 'string' || typeof one === 'number' ? String(one) : Array.isArray(one) ? one.map(textOf).join('') : isDrawn(one) ? textOf(one.children) : '')

/** An engine from memory over `state`: what was called of the app is in `calls`, what the store holds in `store`. */
export function pretend(state: State = acmeState()) {
  const held = new Map<string, { value: unknown; version: number }>()
  const put = (key: string, value: unknown) => void held.set(key, { value, version: (held.get(key)?.version ?? 0) + 1 })
  for (const [key, value] of Object.entries(state)) put(key, value)
  const w = {
    now: NOW,
    calls: [] as { server: string; tool: string; args: unknown }[],
    fills: [] as string[],
    /** What stands in the message box. */
    box: '',
    store: new Map<string, unknown>(),
    files: new Map<string, string>(),
    toasts: [] as string[],
    /** The app does what it is asked. */
    isAppWilling: true,
    /** The store takes what is written. */
    isStoreOpen: true,
  }
  const $ = {
    plugin: { root: '/mod' },
    env: { get: async (name: string) => (name === 'HOME' ? '/home/dev' : undefined) },
    clock: { now: async () => w.now, sleep: async () => undefined },
    config: {
      list: async () => [],
      set: async ({ key }: { key: string }) => {
        throw new Error(`no /config row with key ${key}`)
      },
    },
    state: {
      get: async ({ key }: { key: string }) => held.get(key) ?? { value: undefined, version: 0 },
      set: async ({ key }: { key: string }, value: unknown) => {
        put(key, value)

        return { isSet: true, version: held.get(key)!.version }
      },
    },
    store: {
      get: async (key: string) => w.store.get(key),
      set: async (key: string, value: unknown) => {
        if (!w.isStoreOpen) throw new Error('EACCES')
        w.store.set(key, value)
      },
      delete: async (key: string) => void w.store.delete(key),
      keys: async () => [...w.store.keys()],
    },
    fs: {
      exists: async (file: string) => w.files.has(file),
      read: async (file: string) => {
        if (/plugin\.json$/.test(file)) return '{"version":"1.11.0"}'
        const text = w.files.get(file)
        if (text === undefined) throw new Error(`ENOENT ${file}`)

        return text
      },
      write: async (file: string, text: string) => void w.files.set(file, text),
      list: async () => [],
      stat: async () => {
        throw new Error('ENOENT')
      },
    },
    session: { info: async () => ({ platform: 'linux', isHosted: false }), usage: async () => ({ rateLimits: [] }) },
    process: {
      hookEnv: async () => ({}),
      run: async () => {
        throw new Error('command not found')
      },
    },
    http: {
      fetch: async () => {
        throw new Error('offline')
      },
    },
    prompt: {
      read: async () => ({ text: w.box, cursor: w.box.length }),
      fill: async ({ text, mode }: { text: string; mode?: string }) => {
        w.fills.push(text)
        if (w.isAppWilling) w.box = mode === 'insert' ? w.box + text : text

        return { isFilled: w.isAppWilling }
      },
    },
    mcp: {
      call: async (server: string, tool: string, args: unknown) => {
        w.calls.push({ server, tool, args })

        return { content: [{ type: 'text', text: '' }], isError: !w.isAppWilling }
      },
    },
    ui: {
      resolve: (e: Site) => ({ Box: 'Box', Text: 'Text', Button: 'Button', Link: 'Link', ...(e.surface === 'desktop' && { Svg: 'Svg' }) }),
      panes: async () => [{ id: 'project-pm' }],
      toast: (text: string) => void w.toasts.push(text),
      log: () => undefined,
      invalidate: () => undefined,
    },
  } as unknown as EngineInterface
  const site = (o: Partial<Site>, columns: number) => ({ surface: o.surface ?? 'desktop', bodyColumns: o.bodyColumns ?? columns })
  /** The board as it is drawn now: `find` by key, `words` as a reader meets them, `press` a button of it. */
  const pane = async (o: Partial<Site> = {}) => {
    const { surface, bodyColumns } = site(o, 42)
    const e = { surface, bodyColumns, component: 'Pane', requestId: 'project-pm', props: { title: 'PM', isFocused: false, bodyColumns, placement: 'dock', scroll: { offset: 0, bodyRows: 40 } } }

    return view(await renderPane($, e as never))
  }
  const band = async (o: Partial<Site> = {}) => {
    const { surface, bodyColumns } = site(o, 90)
    const e = { surface, bodyColumns, component: 'AbovePrompt', props: { hasSurvey: false, isCollapsed: false, isWorking: o.isWorking ?? false, maxRows: 12, bodyColumns, scroll: { offset: 0, bodyRows: 11 } } }

    return view((await renderBand($, e as never, async () => null)) as unknown)
  }

  return { $, w, put, get: (key: string) => held.get(key)?.value, pane, band }
}

function view(tree: unknown) {
  const all = every(tree)
  const find = (key: string) => all.find(one => one.props?.key === key)
  const has = (key: string) => !!find(key)

  return {
    tree,
    all,
    find,
    has,
    words: (key?: string) => textOf(key === undefined ? tree : find(key)),
    /** Keys that begin with `start`, in the order they are drawn. */
    keys: (start: string) => all.map(one => String(one.props?.key ?? '')).filter(key => key.startsWith(start)),
    press: async (key: string) => {
      const button = find(key)
      const onPress = button?.onPress ?? (button?.props?.onPress as Drawn['onPress'])
      if (!onPress) throw new Error(`nothing to press under ${key}`)
      await onPress({ surface: 'desktop' })
    },
  }
}
