// The board inside another app (MCP Apps, T-199): this page asks the app, the app asks the plugin's own server
// (src/antigravity/apps.ts board_data). app.js finds what it needs here (window.projectPmHost); the web board has none
// of it. No address, key or storage of the browser is used.
;(() => {
  'use strict'

  /** How long an answer may take: a server that stopped never answers. */
  const WAIT_MS = 20000
  let next = 0
  const waiting = new Map()
  const listeners = { theme: () => {}, project: () => {} }
  let theme = ''
  let project = ''
  let isQuiet = false
  const post = message => parent.postMessage({ jsonrpc: '2.0', ...message }, '*')
  const request = (method, params) =>
    new Promise((resolve, reject) => {
      const id = ++next
      const timer = setTimeout(() => {
        waiting.delete(id)
        reject(new Error(`${method}: no answer`))
      }, WAIT_MS)
      waiting.set(id, { resolve, reject, timer })
      post({ id, method, params })
    })

  function look(context) {
    if (!context || (context.theme !== 'light' && context.theme !== 'dark')) return
    theme = context.theme
    listeners.theme(theme)
  }
  /** The project the chat opened the board for (show_board's answer, or the pm tool's: T-229); '' where it has none yet (T-250). */
  function opened(result) {
    const key = result && ((result.structuredContent && result.structuredContent.project) || (result._meta && result._meta['project-pm/project']))
    if (typeof key !== 'string') return
    project = key
    isQuiet = !!(result._meta && result._meta['project-pm/quiet'] === true)
    listeners.project(key)
  }
  addEventListener('message', event => {
    if (event.source !== parent) return
    const message = event.data
    if (!message || typeof message !== 'object') return
    if (message.method === undefined) {
      const one = waiting.get(message.id)
      if (!one) return
      waiting.delete(message.id)
      clearTimeout(one.timer)
      if (message.error) one.reject(new Error(String(message.error.message)))
      else one.resolve(message.result)
    } else if (message.method === 'ui/notifications/host-context-changed') look(message.params)
    else if (message.method === 'ui/notifications/tool-result') opened(message.params)
    else if (message.id !== undefined) post({ id: message.id, result: {} })
  })

  let ready = null
  const start = () =>
    (ready ??= request('ui/initialize', { protocolVersion: '2026-01-26', appInfo: { name: 'project-pm', version: '1' }, appCapabilities: {} }).then(
      result => {
        look(result && result.hostContext)
        post({ method: 'ui/notifications/initialized' })
      },
      err => {
        ready = null
        throw err
      },
    ))

  document.documentElement.dataset.host = 'antigravity'
  window.projectPmHost = {
    /** One of the board's questions (/api/projects, /api/board), answered as fetch would. */
    async ask(path, tag) {
      await start()
      const url = new URL(path, 'http://board')
      const input = { ask: url.pathname === '/api/projects' ? 'projects' : 'board' }
      if (url.searchParams.get('p')) input.project = url.searchParams.get('p')
      if (url.searchParams.get('done')) input.done = true
      if (tag) input.tag = tag
      const result = await request('tools/call', { name: 'board_data', arguments: input })
      if (!result || result.isError) throw new Error('board_data')
      const answer = JSON.parse(result.content[0].text)

      return { status: answer.status, ok: answer.status === 200, headers: { get: () => answer.tag }, json: async () => answer.body }
    },
    theme: () => theme,
    project: () => project,
    /** What is said where the chat's project has no board yet: of the question beside it only where there is one (T-252). */
    noBoard: () => (isQuiet ? 'boardless' : 'unclaimed'),
    on: (name, listener) => (listeners[name] = listener),
    /** Out of sight: a hidden page, or a panel folded away (nothing of it is laid out then; innerWidth keeps its last value). */
    isAway: () => document.hidden || !document.documentElement.getBoundingClientRect().width,
    words: {
      en: {
        readonly: 'This board only shows. To close, hand over or drop a work item, tell the PM in the chat, for example "close T-03".',
        stale: 'Not updating: Project PM does not answer',
        lost: at => `Connection lost. This is the board as it was at ${at}; it carries on by itself once Project PM answers.`,
        noPm: 'No PM yet. Open a new chat in this project and say "Be the PM".',
        noSessions: ['No one has reported yet', 'The subagents and chats that work on this project show up here once they report.'],
        states: {
          down: ['Project PM does not answer', 'It may have just been updated, or have stopped. Try again in a moment; if that does not help, close Antigravity and open it again. Your records are safe.', ''],
          unreadable: ['This project’s data file cannot be read', '', ''],
          noProject: ['Nothing to show yet', 'Open your project in Antigravity, open a new chat and say "Be the PM". Once there is work to track, it shows up here by itself.', ''],
          unclaimed: ['This project has no board yet', 'It appears here once you answer the question on the left.', ''],
          boardless: ['This project has no board yet', 'Say "Be the PM" in the chat, and it appears here.', ''],
        },
      },
      'zh-TW': {
        readonly: '這個看板只能看。要結案、換負責人或放棄工作項目，請在對話裡跟 PM 說，例如「T-03 結案」。',
        stale: '沒有更新：Project PM 沒有回應',
        lost: at => `連線中斷。畫面停在 ${at} 的內容，Project PM 恢復後會自己接著更新。`,
        noPm: '還沒有 PM。在這個專案開一個新對話，說「當 PM」。',
        noSessions: ['還沒有人回報', '在這個專案工作的子代理和對話，回報之後就會出現在這裡。'],
        states: {
          down: ['Project PM 沒有回應', '可能剛更新完，或已經停止。請過一會兒再試；還是不行的話，關掉 Antigravity 再打開。你的紀錄都還在。', ''],
          unreadable: ['讀不到這個專案的資料檔', '', ''],
          noProject: ['還沒有內容可以顯示', '在 Antigravity 打開你的專案，開一個新對話，說「當 PM」。有了要追蹤的工作，就會自己出現在這裡。', ''],
          unclaimed: ['這個專案還沒有看板', '回答左邊的問題後，就會出現在這裡。', ''],
          boardless: ['這個專案還沒有看板', '在對話裡說「當 PM」，就會出現在這裡。', ''],
        },
      },
    },
  }
})()
