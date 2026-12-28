// The made-up project of the README's pictures of the desktop app: "Acme Storefront", in English and in Traditional
// Chinese, handed to the mod's own renderPane() and renderBand() through the tests' made-up engine (tests/acme.ts).
// Nothing here is drawn by hand: what a picture shows is what hooks/ draws of this data. Its items, its history and its
// commits are webboard.mts's where both have them, so the README's pictures tell of one project.
import { KEY, PATH, pretend } from '../../tests/acme'
import type { Drawn } from '../../tests/acme'
import { setLang } from '../../hooks/messages'
import type { Lang } from '../../hooks/messages'
import { setNewVersionNotice } from '../../hooks/newversion'
import { ciWords } from '../../hooks/sessions'
import { NO_METER, modeNow, setPowerSaving } from '../../hooks/meter'
import { NO_SETUP } from '../../hooks/setup'
import type { AgentRecord, LedgerItem, Meter, Session, Setup, Track } from '../../types'
import { toHtml } from './html'

/** Noon here, so that the times of day in a picture are the same in every time zone. */
const NOW = new Date(2026, 9, 17, 12, 0).getTime()
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const PM = 'local_pm'
/** The project began this long ago; its done items were closed, and its releases made, on these of its days. */
const AGE = 240
const BORN = NOW - AGE * DAY
const CLOSED_ON = [10, 35, 90, 150, 215, 236]
const RELEASED_ON = [20, 50, 80, 110, 140, 170, 200, 230]
/** The pane's and the band's width in cells: a pane about 340 px wide, and hero.html's conversation column. */
const PANE_COLUMNS = 42
const BAND_COLUMNS = 70

const WORDS = {
  en: {
    done: ['Product list page with filters', 'Cart keeps items after sign-in', 'Order confirmation email', 'Stripe test-mode checkout', 'Coupon code field at checkout', 'Sitemap for product pages'],
    tax: 'Fix tax rounding at checkout', coupon: 'Retire the v1 coupon fields', search: 'Show in-stock items first in search', payouts: 'Reconcile October payouts',
    banner: 'Holiday banner on the home page', emails: 'Fix the typo in order emails', sizes: 'Size chart on product pages',
    ask: 'Delete the old coupon fields now, or keep them until the next version?',
    taxFail: 'An order of two items is one cent short.',
    chats: ['Remove the old export button', 'Look up payment records'],
    // how-states: one work item for each state an item under way can show.
    states: { asking: 'Retire the v1 coupon fields', qaFailed: 'Fix tax rounding at checkout', ciFailed: 'Gift cards at checkout', limit: 'Product reviews', stopped: 'Show in-stock items first in search', waitingQa: 'Fix the typo in order emails', waitingCi: 'Upgrade the payment library', started: 'Add alt text to product photos', qaPassed: 'Holiday banner on the home page', ciPassed: 'Faster product pages' },
  },
  'zh-TW': {
    done: ['商品列表頁與篩選', '登入後保留購物車', '訂單確認信', 'Stripe 測試模式結帳', '結帳頁的優惠碼欄位', '商品頁的 sitemap'],
    tax: '修正結帳稅額四捨五入', coupon: '停用 v1 優惠券欄位', search: '搜尋結果先列有庫存的商品', payouts: '10 月撥款對帳',
    banner: '首頁節慶橫幅', emails: '修正訂單通知信的錯字', sizes: '商品頁的尺寸表',
    ask: '舊的優惠券欄位現在就刪掉，還是保留到下一版？',
    taxFail: '買兩件商品時，金額少一元。',
    chats: ['移除舊的匯出按鈕', '查付款紀錄'],
    states: { asking: '停用 v1 優惠券欄位', qaFailed: '修正結帳稅額四捨五入', ciFailed: '結帳可用禮物卡', limit: '商品評論', stopped: '搜尋結果先列有庫存的商品', waitingQa: '修正訂單通知信的錯字', waitingCi: '升級付款套件', started: '為商品圖片補上替代文字', qaPassed: '首頁節慶橫幅', ciPassed: '加快商品頁' },
  },
}

const session = (id: string, title: string, minutes: number, isRunning = false): Session => ({ id, title, cwd: PATH, isRunning, lastActivityAt: new Date(NOW - minutes * MINUTE).toISOString(), isPinned: false, hasOpenPr: false })
const track = (id: string, title: string, minutes: number, more: Partial<Track> = {}): Track => ({ id, title, cwd: PATH, plan: [], recap: null, ask: null, lastPrompt: '', lastAnswer: '', turnAt: NOW - minutes * MINUTE, planAt: NOW - minutes * MINUTE, reportAt: NOW - minutes * MINUTE, ...more })
const item = (id: number, text: string, owner: string | null, more: Partial<LedgerItem> = {}): LedgerItem => ({ id, text, owner, status: 'open', note: '', createdAt: NOW - 2 * DAY, updatedAt: NOW - HOUR, ...more })
const agent = (id: string, description: string, code: number): AgentRecord => ({ id, description, item: code, type: 'general-purpose', isolated: true, state: 'running', startedAt: NOW - 3 * MINUTE })
const qa = (result: 'pass' | 'fail', minutes: number, note = '') => ({ qa: { result, by: 'agent:a91c0f2e7b', at: NOW - minutes * MINUTE, note } })
const DONE = { status: 'done', summary: '', delivery: 'not_needed' } as const

type State = Record<string, unknown> & { sessions: { list: Session[] }; tracks: Record<string, Track> }

/** The project in an ordinary hour: one chat asks, a chat and an agent are at work, one item failed its QA, one waits for it, one passed. */
function ordinary(lang: Lang): State {
  const w = WORDS[lang]
  const closedOn = (i: number): Partial<LedgerItem> => {
    const at = BORN + CLOSED_ON[i]! * DAY

    return { status: 'done', createdAt: i ? at - 3 * DAY : BORN, updatedAt: at, closedAt: at }
  }
  const ledger = [
    ...[1, 2, 3, 4, 5, 9].map((id, i) => item(id, w.done[i]!, null, closedOn(i))),
    item(6, w.tax, 's_tax', qa('fail', 6, w.taxFail)),
    item(7, w.coupon, 's_coupon'),
    item(8, w.search, 's_search'),
    item(10, w.payouts, 'agent:a10'),
    item(11, w.banner, 's_banner', qa('pass', 17)),
    item(12, w.emails, 's_emails'),
    item(13, w.sizes, null),
  ]
  const list = [
    session(PM, 'PM', 1), session('s_coupon', w.coupon, 12), session('s_tax', w.tax, 6), session('s_search', w.search, 1, true),
    session('s_banner', w.banner, 17), session('s_emails', w.emails, 2), session('s_export', w.chats[0]!, 60 * 30), session('s_records', w.chats[1]!, 60 * 50),
  ]
  const tracks = Object.fromEntries(list.map(one => [one.id, track(one.id, one.title, Math.round((NOW - Date.parse(one.lastActivityAt)) / MINUTE), one.isRunning ? {} : { report: { ...DONE } })]))
  tracks.s_coupon = track('s_coupon', w.coupon, 12, { ask: w.ask, report: { status: 'waiting_user', summary: w.ask } })

  return {
    me: { id: PM, title: 'PM', projectKey: KEY, projectName: 'Acme Storefront', projectPath: PATH, isScratch: false, isPm: true },
    sessions: { list, fetchedAt: NOW - 20_000, error: null } as State['sessions'],
    tracks,
    projects: { [KEY]: { key: KEY, name: 'Acme Storefront', path: PATH, pmId: PM, isDismissed: false, ledger, nextId: 14, releases: RELEASED_ON.map((day, i) => ({ tag: `v0.${i + 1}.0`, at: BORN + day * DAY })) } },
    agents: [agent('a10', `T-10 ${w.payouts}`, 10)],
    meter: {
      ...NO_METER,
      limits: [{ kind: 'five_hour', percent: 38, resetsAt: NOW + 2.5 * HOUR }, { kind: 'seven_day', percent: 54, resetsAt: NOW + 3 * DAY }],
      limitsAt: NOW,
      battery: { percent: 86, isPluggedIn: true },
      lookedAt: NOW,
      cpu: 12,
      rows: [{ kind: 'item', id: 6, percent: 38, reread: 71 }, { kind: 'pm', percent: 27, reread: 60 }, { kind: 'item', id: 11, percent: 21, reread: 40 }, { kind: 'other', percent: 14, reread: 0 }],
      why: { kind: 'item', id: 6, fails: 2, reread: 71 },
    } as Meter,
    setup: { ...NO_SETUP, phase: 'set', project: KEY, version: '' } as Setup,
  }
}

/** One work item in each state that an item under way can show, for how-states. */
function everyState(lang: Lang): State {
  const words = WORDS[lang].states
  const state = ordinary(lang)
  const kinds = Object.keys(words) as (keyof typeof words)[]
  const minutes = { asking: 12, qaFailed: 6, ciFailed: 26, limit: 54, stopped: 41, waitingQa: 2, waitingCi: 5, started: 1, qaPassed: 17, ciPassed: 33 }
  // What a session waiting for GitHub's checks says: statusOf() reads it as it reads a real one's.
  const pending = 'Pushed; CI is still running.'
  const reports: Partial<Record<keyof typeof words, Partial<Track>>> = {
    asking: { ask: WORDS[lang].ask, report: { status: 'waiting_user', summary: WORDS[lang].ask } },
    ciFailed: { report: { status: 'waiting_ci', summary: pending, commit: '8c41d2e' } },
    waitingCi: { report: { status: 'waiting_ci', summary: pending, commit: '4d7a2e9' } },
    ciPassed: { report: { status: 'waiting_ci', summary: pending, commit: 'a3f9c21' } },
    stopped: { report: { status: 'in_progress', summary: '' } },
    limit: { endedInError: true },
    started: {},
  }
  const list = kinds.map(kind => session(`s_${kind}`, words[kind], minutes[kind], kind === 'started'))
  const tracks = Object.fromEntries(kinds.map(kind => [`s_${kind}`, track(`s_${kind}`, words[kind], minutes[kind], reports[kind] ?? { report: { ...DONE } })]))
  const wordsOf = (id: string) => ciWords(tracks[id], undefined)
  const project = (state.projects as Record<string, object>)[KEY]!

  return {
    ...state,
    sessions: { ...state.sessions, list },
    tracks,
    agents: [],
    lastWords: { s_limit: { said: 'You\'ve hit your 5-hour limit · resets 3pm', isAsking: false, isWaiting: false, isError: true, error: null, activity: list.find(one => one.id === 's_limit')!.lastActivityAt } },
    ciChecks: { s_ciFailed: { words: wordsOf('s_ciFailed'), state: 'failure', at: NOW }, s_ciPassed: { words: wordsOf('s_ciPassed'), state: 'success', at: NOW } },
    projects: { [KEY]: { ...project, ledger: kinds.map((kind, i) => item(i + 1, words[kind], `s_${kind}`, kind === 'qaFailed' ? qa('fail', 6) : kind === 'waitingCi' || kind === 'qaPassed' || kind === 'ciPassed' ? qa('pass', 9) : {})) } },
  }
}

/** The mod's own drawing of `state`, as HTML. `version`: the release the pictures are for (.claude-plugin/plugin.json, or the one named). */
function engineOf(state: State, version: string) {
  const engine = pretend(state)
  engine.w.now = NOW
  const { read } = engine.$.fs
  engine.$.fs.read = (async (file: string) => (/plugin\.json$/.test(file) ? JSON.stringify({ version }) : read(file))) as typeof read

  return engine
}

/** The switches of the pictures: the notice of new versions on; power saving on by itself, as on any computer whose battery was read (T-181), for the pictures show its charge. */
export async function setSwitches() {
  setNewVersionNotice(true)
  setPowerSaving(undefined)
  const computer = pretend({})
  computer.w.store.set('powerTrack', [{ at: NOW, percent: 86, isPluggedIn: true }])
  await modeNow(computer.$)
}

/** Every piece the pages show, in both languages: the three pages of the board, the band small and large, the rows of every state, and the band's alt text. */
export async function drawAll(version: string) {
  const all: Record<string, Record<string, string>> = {}
  for (const lang of ['en', 'zh-TW'] as const) {
    setLang(lang)
    await setSwitches()
    const pane = async (more: object) => toHtml((await engineOf({ ...ordinary(lang), ...more }, version).pane({ bodyColumns: PANE_COLUMNS })).tree)
    const small = await engineOf(ordinary(lang), version).band({ bodyColumns: BAND_COLUMNS })
    const big = await engineOf({ ...ordinary(lang), isBandOpen: true }, version).band({ bodyColumns: BAND_COLUMNS })
    const states = await engineOf(everyState(lang), version).pane({ bodyColumns: PANE_COLUMNS })
    const section = states.find(`section:${KEY}`)!
    // The rows of work alone, without the lists folded below them.
    const rows = { ...section, children: (section.children as Drawn[]).filter(one => one?.props?.key !== `folds:${KEY}`) }
    all[lang] = {
      work: await pane({}),
      usage: await pane({ paneTab: 'usage' }),
      settings: await pane({ paneTab: 'settings' }),
      band: toHtml(small.tree),
      bandOpen: toHtml(big.tree),
      states: toHtml(rows),
      bandAlt: String(small.all.find(one => one.type === 'Svg' && one.props?.alt)?.props?.alt ?? ''),
    }
  }

  return all
}
