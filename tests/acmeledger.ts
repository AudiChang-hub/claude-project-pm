// A made-up project for the tests of what the board and ledger tools answer the model with (T-238): "Acme Storefront"
// at three sizes, its texts as long as a real ledger's (a title of 60 to 200 characters, criteria and a note of 200 to
// 800 each). No real session, no real file.
import { ciWords } from '../hooks/sessions'
import type { BoardInput } from '../hooks/sessions'
import type { AgentRecord, LastWord, LedgerItem, Session, Track } from '../types'

export const NOW = Date.parse('2026-10-17T12:00:00.000Z')
const MINUTE = 60_000
const PATH = '/work/Acme Storefront'

const WORDS = ['訂單', '優惠券', '欄位', '結帳', '稅額', '匯出', '商品頁', '尺寸表', '退貨', '通知信', '會員', '搜尋', '排序', '庫存', '首頁', '橫幅', '要能', '改成', '不再', '顯示', '時', '和', '的', '，', '。', ' CSV ', ' API ', ' checkout ']

/** `length` characters of Acme text, the same for the same `seed`. */
function words(seed: number, length: number): string {
  let [text, at] = ['', seed * 7919 + 13]
  while (text.length < length) {
    at = (at * 1103515245 + 12345) % 2147483648
    text += WORDS[Math.floor(at / 65536) % WORDS.length]
  }

  return text.slice(0, length).trim()
}

const span = (seed: number, from: number, to: number) => from + ((seed * 37) % (to - from + 1))

/** A work item with texts as long as a real one's. */
export const longItem = (id: number, owner: string | null = null, more: Partial<LedgerItem> = {}): LedgerItem => ({
  id,
  text: `項目${id}：${words(id, span(id, 60, 200))}`,
  owner,
  status: 'open',
  note: `備註${id}：${words(id + 1000, span(id, 200, 800))}`,
  criteria: `條件${id}：${words(id + 2000, span(id + 3, 200, 800))}`,
  createdAt: NOW - 86_400_000,
  updatedAt: NOW - 3_600_000,
  ...more,
})

export const session = (id: string, title: string, minutes: number, isRunning = false): Session => ({ id, title, cwd: PATH, isRunning, lastActivityAt: new Date(NOW - minutes * MINUTE).toISOString(), isPinned: false, hasOpenPr: false })
export const track = (id: string, title: string, minutes: number, more: Partial<Track> = {}): Track => ({ id, title, cwd: PATH, plan: [], recap: null, ask: null, lastPrompt: words(id.length + minutes, 180), lastAnswer: '', turnAt: NOW - minutes * MINUTE, planAt: NOW - minutes * MINUTE, ...more })
export const report = (status: string, summary: string, minutes: number, more: object = {}): Partial<Track> => ({ report: { status, summary, ...more } as Track['report'], reportAt: NOW - minutes * MINUTE })
export const agent = (id: string, description: string, item: number | null, more: Partial<AgentRecord> = {}): AgentRecord => ({ id, description, item, type: 'general-purpose', isolated: true, state: 'running', startedAt: NOW - 20 * MINUTE, ...more })

const input = (ledger: LedgerItem[], more: Partial<BoardInput> = {}): BoardInput => ({ project: { name: 'Acme Storefront', path: PATH }, sessions: [], tracks: {}, words: {}, ledger, now: NOW, isIncludingDone: false, pmId: 'local_pm', ...more })

const closed = (count: number) => Array.from({ length: count }, (_, i) => longItem(i + 1, null, { status: i % 12 === 5 ? 'dropped' : 'done', closedAt: NOW - 86_400_000, qa: { result: 'pass', by: 'agent:q0', at: NOW - 86_400_000, note: '', commit: '1a2b3c4' } }))
const unassigned = (from: number, count: number) => Array.from({ length: count }, (_, i) => longItem(from + i))
const QA = { by: 'agent:q1', at: NOW - 30 * MINUTE }

/** Everything that needs the PM, once each, on items 101 to 113, and the sessions and agents behind it. */
function needing() {
  const ledger = [
    longItem(101, 'local_ask'),
    longItem(102, 'local_ci'),
    longItem(103, 'local_limit'),
    longItem(104, 'local_done'),
    longItem(105, 'local_fix', { qa: { ...QA, result: 'fail', note: '兩件商品時稅額少一元，重跑三次都一樣', commit: 'bad0001' } }),
    longItem(106, null, { qa: { ...QA, result: 'fail', note: '手機寬度會橫向捲動', commit: 'bad0002' } }),
    longItem(107, 'local_gone'),
    longItem(108, null, { note: `${words(8, 300)}。等使用者決定要用 A 還是 B。${words(9, 200)}` }),
    longItem(109, 'agent:a9'),
    longItem(110, 'agent:a10'),
    longItem(111, 'local_old', { qa: { ...QA, result: 'pass', note: '', commit: '0ldc0de' } }),
    longItem(112, 'local_open'),
    longItem(113, 'local_release'),
  ]
  const list = [
    session('local_ask', '優惠券欄位', 12),
    session('local_ci', '匯出 CSV', 9),
    session('local_limit', '搜尋排序', 20),
    session('local_done', '尺寸表', 8),
    session('local_fix', '結帳稅額', 1, true),
    session('local_old', '節慶橫幅', 2, true),
    session('local_open', '退貨流程', 30),
    session('local_release', '會員登入', 15),
  ]
  const done = { delivery: 'not_needed' }
  const tracks: Record<string, Track> = {
    local_pm: track('local_pm', 'PM', 1, { pendingHandoffs: [{ title: 'T-112 退貨流程（第 2 段）', prompt: 'x', at: NOW - 5 * MINUTE }] }),
    local_ask: track('local_ask', '優惠券欄位', 12, { ...report('waiting_user', '欄位已停用，等你決定', 12), ask: '舊的優惠券欄位，這次就刪掉，還是先保留？' }),
    local_ci: track('local_ci', '匯出 CSV', 9, report('waiting_ci', '匯出做完並推上去了', 9, { commit: 'c1c1c1c' })),
    local_limit: track('local_limit', '搜尋排序', 20, { endedInError: true }),
    local_done: track('local_done', '尺寸表', 8, report('done', '尺寸表做好了', 8, done)),
    local_fix: track('local_fix', '結帳稅額', 1, { plan: [{ content: '找出少一元的原因', status: 'completed' }, { content: '補測試', status: 'in_progress' }] }),
    local_old: track('local_old', '節慶橫幅', 2, report('in_progress', '橫幅又改了一版', 2, { commit: 'feedbee' })),
    local_open: track('local_open', '退貨流程', 30, { plan: [{ content: '寫流程', status: 'completed' }, { content: '補退款說明', status: 'pending' }] }),
    local_release: track('local_release', '會員登入', 15, report('done', '登入改好，還沒推', 15, { delivery: 'pending' })),
  }
  const agents = [
    agent('a9', 'T-109 匯出按鈕', 109, { state: 'verify', endedAt: NOW - 10 * MINUTE, commit: 'ace0009', worktree: { path: '/w/a9', branch: 'worktree-agent-a9' }, result: `[done, ace0009] ${words(40, 110)}` } as Partial<AgentRecord>),
    agent('a10', 'T-110 庫存提醒', 110, { state: 'failed', endedAt: NOW - 11 * MINUTE, result: `[blocked] ${words(41, 110)}` }),
  ]

  const ci = { local_ci: { words: ciWords(tracks.local_ci, undefined), target: 'commit c1c1c1c', state: 'failure' as const, checkedAt: NOW } }
  const said: Record<string, LastWord> = { local_limit: { said: "You've hit your 5-hour limit · resets 3pm (Asia/Taipei)", isAsking: false, isWaiting: false, isError: true, error: null, activity: list.find(one => one.id === 'local_limit')!.lastActivityAt } }

  return { ledger, list, tracks, agents, ci, words: said }
}

/** About 230 items: 152 closed, 13 that need the PM, 45 nobody has, 20 under way. */
export function bigProject(more: Partial<BoardInput> = {}): BoardInput {
  const needs = needing()
  const busy = Array.from({ length: 20 }, (_, i) => ({ item: longItem(160 + i, i % 2 ? `agent:b${i}` : `local_b${i % 8}`), i }))
  const list = [...needs.list, ...[0, 2, 4, 6].map(i => session(`local_b${i}`, `施工 ${i}`, 1, true))]
  const tracks = { ...needs.tracks, ...Object.fromEntries([0, 2, 4, 6].map(i => [`local_b${i}`, track(`local_b${i}`, `施工 ${i}`, 1, { plan: [{ content: '改程式', status: 'completed' }, { content: '補測試', status: 'in_progress' }] })])) }
  const agents = [...needs.agents, ...busy.filter(one => one.i % 2).map(({ i, item }) => agent(`b${i}`, `T-${item.id} 施工 ${i}`, item.id))]
  const ledger = [...closed(100), ...needs.ledger, ...closed(52).map(one => ({ ...one, id: one.id + 180 })), ...busy.map(one => one.item), ...unassigned(240, 45)]

  return input(ledger, { sessions: list, tracks, agents, ci: needs.ci, words: needs.words, ...more })
}

/** 40 items: 21 closed, the 13 that need the PM, 6 nobody has. */
export function middleProject(more: Partial<BoardInput> = {}): BoardInput {
  const { list, ledger, ...needs } = needing()

  return input([...closed(21), ...ledger, ...unassigned(240, 6)], { sessions: list, ...needs, ...more })
}

/** 0 to 5 items whose texts are short or long, each a way a small project may stand. */
export function smallProjects(): { name: string; input: BoardInput }[] {
  const short = (id: number, owner: string | null = null, more: Partial<LedgerItem> = {}): LedgerItem => ({ id, text: '尺寸表', owner, status: 'open', note: '', createdAt: NOW, updatedAt: NOW, ...more })
  const held = { sessions: [session('local_a', '尺寸表', 8), session('local_b', '橫幅', 1, true)], tracks: { local_a: track('local_a', '尺寸表', 8, report('done', '做好了', 8, { delivery: 'not_needed' })), local_b: track('local_b', '橫幅', 1) } }
  const fail = { qa: { ...QA, result: 'fail' as const, note: '少一元', commit: 'bad0001' } }

  return [
    { name: 'nothing', input: input([]) },
    { name: 'all done', input: input([short(1, null, { status: 'done' })]) },
    ...[1, 2, 3, 4, 5].map(n => ({ name: `${n} unassigned, short`, input: input(Array.from({ length: n }, (_, i) => short(i + 1))) })),
    ...[1, 2, 5].map(n => ({ name: `${n} unassigned, long`, input: input(unassigned(1, n)) })),
    ...[short, (id: number, owner?: string | null, more?: Partial<LedgerItem>) => longItem(id, owner, more)].flatMap((make, i) => [
      { name: `one under way (${i})`, input: input([make(1, 'local_b')], held) },
      { name: `one awaiting QA (${i})`, input: input([make(1, 'local_a')], held) },
      { name: `one that failed QA (${i})`, input: input([make(1, 'local_b', fail)], held) },
      { name: `one that failed QA with no owner (${i})`, input: input([make(1, null, fail)], held) },
      { name: `one that waits on the person (${i})`, input: input([make(1, null, { note: '等使用者決定' })], held) },
      { name: `one whose owner is gone (${i})`, input: input([make(1, 'local_gone')], held) },
      { name: `one of each (${i})`, input: input([make(1, 'local_a'), make(2, 'local_b', fail), make(3), make(4, 'local_gone'), make(5, 'local_b')], held) },
    ]),
  ]
}
