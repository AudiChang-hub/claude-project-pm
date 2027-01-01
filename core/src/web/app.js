// Project PM web board: read-only, drawn as the desktop pane draws it (hooks/view.tsx). Every word from the board is set
// as text (never as HTML). The pane's own words and figures come with the board (data.pane); the words here are only
// the page's own: its states, its controls, its empty lists.
;(() => {
  'use strict'

  const WORDS = {
    en: {
      project: 'Project',
      attention: 'Needs attention',
      showDone: 'Show done and dropped',
      readonly: 'This board only shows. To close, hand over or drop a work item, tell the PM in Claude Code, for example "close T-03".',
      theme: { auto: 'Theme: system', light: 'Theme: light', dark: 'Theme: dark' },
      themeShort: { auto: 'System', light: 'Light', dark: 'Dark' },
      motion: { label: 'Animation', short: 'Motion', on: 'On', off: 'Off', title: on => (on ? 'Animation is on: click to turn it off' : 'Animation is off: click to turn it on') },
      progress: (d, n) => `${d} of ${n} work items done`,
      updated: s => (s < 5 ? 'Live · just updated' : `Live · updated ${s}s ago`),
      stale: 'Not updating: the board server does not answer',
      pm: name => `PM: ${name}`,
      noPm: 'No PM yet. Open this project in Claude Code and tell Claude: "Be the PM for this project."',
      nothing: ['Nothing needs you right now', 'Questions, failed checks and work left half done show up here.'],
      noItems: ['No work items yet', 'Tell the PM what you want built; it adds each request to this list.'],
      allDone: ['Every work item is done', 'Tick "Show done and dropped" to see them.'],
      noSessions: ['No session has reported yet', 'The sessions you open in Claude Code for this project show up here once they start working.'],
      status: { open: 'open', done: 'done', dropped: 'dropped' },
      criteria: 'How it is checked',
      stage: 'Stage',
      stages: ['Build', 'QA', 'Closed'],
      readyToClose: 'ready to close',
      note: 'Note',
      untracked: 'No record',
      ago: ms => {
        const m = Math.round(ms / 60000)
        if (m < 1) return 'just now'
        if (m < 60) return `${m} min ago`
        const h = Math.round(m / 60)
        return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`
      },
      states: {
        noToken: ['Open the board from Project PM', 'This page needs the link Project PM gives you, with its key: the address alone does not open it. In the desktop app, press “Open in browser” on the board pane, or ask the PM for “the board link”. In a terminal, run this in your project’s folder:', 'git pm open'],
        expired: ['This board link has expired', 'The board server restarted and its key changed. In the desktop app, press “Open in browser” on the board pane again. In a terminal, run this in your project’s folder for a fresh link:', 'git pm open'],
        down: ['The board server does not answer', 'It stops after 30 minutes without use, or it was closed. In the desktop app, press “Open in browser” on the board pane to start it again. In a terminal, run this in your project’s folder:', 'git pm open'],
        unreadable: ['This project’s data file cannot be read', '', ''],
        noProject: ['No project yet', 'Open your project in Claude Code and tell Claude: "Be the PM for this project." Once there is work to track, it shows up here.', ''],
      },
      unreadable: name => `${name} (cannot be read)`,
      retry: 'Try again',
      loading: 'Loading the board…',
    },
    'zh-TW': {
      project: '專案',
      attention: '需要處理',
      showDone: '顯示已結案和放棄的',
      readonly: '這個看板只能看。要結案、換負責人或放棄工作項目，請在 Claude Code 裡對 PM 說，例如「T-03 結案」。',
      theme: { auto: '配色：跟隨系統', light: '配色：淺色', dark: '配色：深色' },
      themeShort: { auto: '跟隨系統', light: '淺色', dark: '深色' },
      motion: { label: '動態效果', short: '動態', on: '開', off: '關', title: on => (on ? '動態效果：開（按一下關閉）' : '動態效果：關（按一下打開）') },
      progress: (d, n) => `${n} 項工作完成 ${d} 項`,
      updated: s => (s < 5 ? '即時 · 剛更新' : `即時 · ${s} 秒前更新`),
      stale: '沒有更新：看板伺服器沒有回應',
      pm: name => `PM：${name}`,
      noPm: '還沒有 PM。在 Claude Code 打開這個專案，跟 Claude 說：「請當這個專案的 PM」。',
      nothing: ['目前沒有需要你處理的事', '等你回覆的問題、沒過的檢查、做到一半停下的工作，都會出現在這裡。'],
      noItems: ['還沒有工作項目', '把要做的事告訴 PM，它會一項一項登記在這裡。'],
      allDone: ['工作項目都完成了', '勾選「顯示已結案和放棄的」可以看到它們。'],
      noSessions: ['還沒有 Session 回報', '你在 Claude Code 為這個專案開的對話，開始工作後就會出現在這裡。'],
      status: { open: '進行中', done: '已結案', dropped: '已放棄' },
      criteria: '驗收條件',
      stage: '階段',
      stages: ['開發', '驗收', '結案'],
      readyToClose: '待結案',
      note: '備註',
      untracked: '無追蹤紀錄',
      ago: ms => {
        const m = Math.round(ms / 60000)
        if (m < 1) return '剛剛'
        if (m < 60) return `${m} 分鐘前`
        const h = Math.round(m / 60)
        return h < 48 ? `${h} 小時前` : `${Math.round(h / 24)} 天前`
      },
      states: {
        noToken: ['請從 Project PM 打開看板', '這個頁面需要 Project PM 給的連結（含金鑰），只輸入網址打不開。桌面版：按看板面板上的「在瀏覽器開啟」，或問 PM「看板網址」。終端機：在專案資料夾執行：', 'git pm open'],
        expired: ['這個看板連結已過期', '看板伺服器重新啟動過，金鑰換了。桌面版：再按一次看板面板上的「在瀏覽器開啟」。終端機：在專案資料夾執行下面的指令，打開新的連結：', 'git pm open'],
        down: ['看板伺服器沒有回應', '它閒置 30 分鐘會自動停止，或已經被關掉。桌面版：按看板面板上的「在瀏覽器開啟」重新啟動。終端機：在專案資料夾執行：', 'git pm open'],
        unreadable: ['讀不到這個專案的資料檔', '', ''],
        noProject: ['還沒有專案', '在 Claude Code 打開你的專案，跟 Claude 說：「請當這個專案的 PM」。有了要追蹤的工作，就會出現在這裡。', ''],
      },
      unreadable: name => `${name}（讀不到）`,
      retry: '再試一次',
      loading: '正在讀取看板…',
    },
  }

  /**
   * The app this page is shown in as a panel (T-199, src/panel/bridge.js): it asks for the data, says the theme and has
   * words of its own. The web board has none, and nothing below that asks for it runs there.
   */
  const host = window.projectPmHost || null
  if (host) for (const key of Object.keys(WORDS)) Object.assign(WORDS[key], host.words[key])

  /** The pane's theme colors (hooks/sessions.ts STATUS .color), as this page's text tokens. */
  const TONES = ['claude', 'success', 'warning', 'error', 'permission', 'suggestion', 'planMode', 'inactive', 'subtle']
  const tone = look => (TONES.includes(look) ? `var(--c-${look})` : 'var(--muted)')

  const $ = id => document.getElementById(id)
  const el = (tag, cls, text) => {
    const node = document.createElement(tag)
    if (cls) node.className = cls
    if (text !== undefined && text !== null) node.textContent = String(text)
    return node
  }
  /** A hue from the board, used only as a color: anything else is left out. */
  const hue = value => (/^#[0-9a-f]{3,8}$/i.test(String(value || '')) ? value : '')

  // ── The xeno console's pictures (T-63): a rune per status, a sweep ring per plan, and glyph strips. All SVG elements
  // made here (no markup from data), every one aria-hidden: the words beside them say the same. ──
  const SVG = 'http://www.w3.org/2000/svg'
  const svgNode = (tag, attrs) => {
    const node = document.createElementNS(SVG, tag)
    for (const [key, value] of Object.entries(attrs || {})) node.setAttribute(key, String(value))
    return node
  }
  /**
   * Each status's rune, the strokes hooks/scifi.ts RUNES draws in the pane (tests/scifi.test.ts keeps the two alike):
   * the still strokes, the moving ones and how they move. A stroke that starts with * is filled. Shape, word and color
   * each tell the status, so it reads without color too.
   */
  const RUNES = {
    running: { base: ['M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0'], move: ['M12 6.2L17 14.9H7Z'], motion: 'spin' },
    asking: { base: ['M12 2.5L21.5 12L12 21.5L2.5 12Z'], move: ['*M9.4 12a2.6 2.6 0 1 0 5.2 0a2.6 2.6 0 1 0 -5.2 0'], motion: 'beat' },
    failed: { base: ['M12 2.5L20.5 7.4V11.6M20.5 15V16.6L12 21.5L3.5 16.6V7.4L8 4.8'], move: ['M8.6 8.6L15.4 15.4'], motion: 'glitch' },
    limit: { base: ['M7 3.5H17M7 20.5H17'], move: ['M8 3.5C8 9.5 16 14.5 16 20.5M16 3.5C16 9.5 8 14.5 8 20.5', '*M9.6 19H14.4L12 16.2Z'], motion: 'flip' },
    open: { base: ['*M10.4 12a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0 -3.2 0'], move: ['M19.5 12A7.5 7.5 0 1 1 12 4.5', 'M9.8 2.4L12 4.5L9.8 6.6'], motion: 'turn' },
    unreleased: { base: ['M12 3L21 19H3Z'], move: ['M12 16V10M9.6 12.4L12 10L14.4 12.4'], motion: 'rise' },
    ci: { base: ['M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0', '*M10.4 12a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0 -3.2 0'], move: ['M12 12V4.6'], motion: 'fast' },
    waiting: { base: ['*M9.8 12a2.2 2.2 0 1 0 4.4 0a2.2 2.2 0 1 0 -4.4 0'], move: ['M12 4A8 8 0 0 1 20 12', 'M12 20A8 8 0 0 1 4 12'], motion: 'spin' },
    done: { base: ['M12 2.5L20.5 7.4V16.6L12 21.5L3.5 16.6V7.4Z', 'M8 12.2L11 15.2L16.2 9.2'], move: [], motion: '' },
    stale: { base: ['M12 2.5L20.5 7.4V16.6L12 21.5L3.5 16.6V7.4Z', 'M9 9.5H15L9 15H15'], move: [], motion: '' },
    qa: { base: ['M12 2.5L20.5 7.4V16.6L12 21.5L3.5 16.6V7.4Z', 'M8.6 11.4a2.8 2.8 0 1 0 5.6 0a2.8 2.8 0 1 0 -5.6 0', 'M13.4 13.4L16 16'], move: [], motion: '' },
  }
  function runeLayer(strokes, cls) {
    const svg = svgNode('svg', { class: cls, viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false' })
    for (const d of strokes) svg.append(svgNode('path', d.startsWith('*') ? { d: d.slice(1), class: 'is-fill' } : { d }))
    return svg
  }
  /** A status's rune in its text color; `isMoving`, its moving strokes move (the whole layer, so it is composited). */
  function rune(kind, isMoving) {
    const shape = RUNES[kind] || RUNES.open
    const box = el('span', `rune is-${RUNES[kind] ? kind : 'open'}`)
    box.setAttribute('aria-hidden', 'true')
    box.append(runeLayer(shape.base, 'rune__base'))
    if (shape.move.length) {
      const move = runeLayer(shape.move, 'rune__move')
      if (isMoving && shape.motion) move.classList.add(`is-${shape.motion}`)
      box.append(move)
    }
    return box
  }

  const STEP_STATES = ['completed', 'in_progress', 'pending']
  /**
   * The sweep ring (T-63): a ring cut into one arc per step, done in the status hue, current at half, the rest as
   * track; a hand sweeps round while it runs. `center` is what sits in it (the steps as "3/7", a rune, a diamond).
   */
  function sweep(steps, color, center, isRunning) {
    const box = el('div', 'sweep')
    box.setAttribute('aria-hidden', 'true')
    if (hue(color)) box.style.setProperty('--hue', hue(color))
    const ring = svgNode('svg', { class: 'sweep__ring', viewBox: '0 0 58 58', focusable: 'false' })
    ring.append(svgNode('circle', { class: 'sweep__inner', cx: 29, cy: 29, r: 17 }))
    const r = 23
    const n = steps.length
    const state = s => (STEP_STATES.includes(s) ? s : 'pending')
    if (n <= 1) ring.append(svgNode('circle', { class: `sweep__seg is-${state(steps[0])}`, cx: 29, cy: 29, r }))
    else {
      const gap = Math.min(0.16, 1.6 / n)
      const at = a => `${(29 + Math.cos(a) * r).toFixed(2)} ${(29 + Math.sin(a) * r).toFixed(2)}`
      steps.forEach((s, i) => {
        const a0 = (i / n) * 2 * Math.PI - Math.PI / 2 + gap / 2
        const a1 = ((i + 1) / n) * 2 * Math.PI - Math.PI / 2 - gap / 2
        ring.append(svgNode('path', { class: `sweep__seg is-${state(s)}`, d: `M${at(a0)}A${r} ${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${at(a1)}` }))
      })
    }
    box.append(ring)
    if (isRunning) {
      const hand = svgNode('svg', { class: 'sweep__hand', viewBox: '0 0 58 58', focusable: 'false' })
      hand.append(svgNode('path', { d: 'M29 29V10' }), svgNode('circle', { cx: 29, cy: 6, r: 2.2 }))
      box.append(hand)
    }
    const middle = el('span', 'sweep__n')
    middle.append(center)
    box.append(middle)
    return box
  }

  /**
   * A strip of glyphs in a made-up script (T-63, decoration only): two to four strokes per glyph on a 3×4 lattice,
   * chosen from `seed`, so the same seed always draws the same glyphs. Always aria-hidden, beside the real word.
   */
  function glyphs(seed, count = 3) {
    let h = 2166136261
    for (const ch of String(seed)) h = Math.imul(h ^ ch.codePointAt(0), 16777619) >>> 0
    let state = h || 1
    const next = () => ((state = Math.imul(state ^ (state >>> 15), 2246822507) ^ Math.imul(state ^ (state >>> 13), 3266489909)) >>> 0) / 4294967296
    const points = []
    for (let y = 0; y < 4; y++) for (let x = 0; x < 3; x++) points.push([1 + x * 4, 1 + y * 4])
    let d = ''
    const dots = []
    for (let i = 0; i < count; i++) {
      const ox = i * 14
      let at = Math.floor(next() * points.length)
      d += `M${points[at][0] + ox} ${points[at][1]}`
      const strokes = 2 + Math.floor(next() * 3)
      for (let k = 0; k < strokes; k++) {
        const [x, y] = [at % 3, Math.floor(at / 3)]
        const options = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1]].map(([dx, dy]) => [x + dx, y + dy]).filter(([a, b]) => a >= 0 && a < 3 && b >= 0 && b < 4)
        const [nx, ny] = options[Math.floor(next() * options.length)]
        at = ny * 3 + nx
        d += `L${points[at][0] + ox} ${points[at][1]}`
      }
      if (next() < 0.45) {
        const p = points[Math.floor(next() * points.length)]
        dots.push(svgNode('circle', { cx: p[0] + ox, cy: p[1], r: 1.1 }))
      }
    }
    const width = count * 14 - 4
    const svg = svgNode('svg', { class: 'glyphs', viewBox: `-1 -1 ${width + 2} 16`, width: ((width + 2) * 0.75).toFixed(1), height: 12, 'aria-hidden': 'true', focusable: 'false' })
    svg.append(svgNode('path', { d }), ...dots)
    return svg
  }
  for (const slot of document.querySelectorAll('[data-glyphs]')) slot.replaceChildren(glyphs(slot.dataset.glyphs, Number(slot.dataset.count) || 3))
  // The one data stream (T-63): glyphs running down the hero's edge, twice over so the loop has no seam. It moves only
  // while the page moves, and holds while the tab is hidden or the board is calm (html[data-calm], set by the core's loop).
  {
    const seeds = ['acme', 'session', 'agent', 'ledger', 'core', 'orbit', 'neuron', 'signal', 'review', 'sweep']
    const stream = $('stream')
    for (let round = 0; round < 2; round++) for (const seed of seeds) stream.append(glyphs(seed, 3))
  }

  let lang = /^zh/i.test(navigator.language || '') ? 'zh-TW' : 'en'
  let words = WORDS[lang]
  let token = ''
  let project = ''
  let etag = ''
  let lastOk = 0
  let timer = 0
  let board = null

  const store = {
    get: key => {
      try {
        return sessionStorage.getItem(key) || ''
      } catch {
        return ''
      }
    },
    set: (key, value) => {
      try {
        sessionStorage.setItem(key, value)
      } catch {}
    },
    local: (key, value) => {
      try {
        if (value === undefined) return localStorage.getItem(key) || ''
        localStorage.setItem(key, value)
      } catch {}
      return ''
    },
  }

  // The token comes in the fragment (never sent to a server, never in a Referer), then lives in sessionStorage.
  const fragment = new URLSearchParams(location.hash.slice(1))
  if (fragment.get('t')) store.set('pm-token', fragment.get('t'))
  if (fragment.get('p')) store.set('pm-project', fragment.get('p'))
  if (location.hash) history.replaceState(null, '', location.pathname)
  token = host ? 'host' : store.get('pm-token')
  project = host ? host.project() : store.get('pm-project')

  function applyWords() {
    document.documentElement.lang = lang
    words = WORDS[lang]
    for (const node of document.querySelectorAll('[data-t]')) node.textContent = words[node.dataset.t]
    themeLabel()
    motionLabel()
  }

  // ── The field (T-58) ──
  // One canvas behind the words, never over them: #field, neurons drifting across the whole page. While moving, it draws
  // at most 15 times a second (calm: 3.75); out of sight (the tab hidden) it draws nothing. Still (the switch off, or
  // reduced motion), it holds one frame. The core is the galaxy now (T-73): see below.
  const fx = (() => {
    const field = $('field')
    const f = field.getContext ? field.getContext('2d') : null
    if (!f) return { motion() {}, retheme() {}, wake() {} }
    const TAU = Math.PI * 2
    /** The moment a still frame shows. */
    const STILL = 1250
    /** Frame interval while moving: the field drifts slowly, so 15 a second is plenty. */
    const FIELD_MS = 66
    /**
     * Calm: after a minute with no pointer, key or scroll (a board left open on a second screen), the field, which only
     * drifts, draws a quarter as often.
     */
    const CALM_AFTER = 60000
    const CALM_FIELD = 4
    let lastStir = performance.now()
    /** Calm, said on the page (html[data-calm]) for the CSS that holds then: the glyph stream (T-63). */
    const showCalm = isCalm => {
      if (isCalm === 'calm' in document.documentElement.dataset) return
      if (isCalm) document.documentElement.dataset.calm = ''
      else delete document.documentElement.dataset.calm
    }
    const stir = () => {
      lastStir = performance.now()
      showCalm(false)
    }
    /** The field is drawn at half the page's resolution and stretched: its glows are soft anyway, and it costs a quarter. */
    const FIELD_SCALE = 0.5
    let moving = false
    let raf = 0
    let lastField = 0
    let look = null
    const sprites = new Map()
    let fw = 0
    let fh = 0
    let dots = []
    let sparks = []
    let nextSpark = 0
    let pointer = null

    // Any CSS color as [r, g, b, alpha], read back from a pixel.
    const pen = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true })
    const rgbOf = color => {
      pen.clearRect(0, 0, 1, 1)
      pen.fillStyle = '#000'
      pen.fillStyle = color || '#000'
      pen.fillRect(0, 0, 1, 1)
      const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data
      return [r, g, b, a / 255]
    }
    const rgba = (rgb, a) => `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${Math.max(0, Math.min(1, a)).toFixed(3)})`

    function readLook() {
      const style = getComputedStyle(document.documentElement)
      const v = name => style.getPropertyValue(name).trim()
      const blend = v('--fx-blend') === 'lighter' ? 'lighter' : 'source-over'
      look = { a: rgbOf(v('--fx-a')), b: rgbOf(v('--fx-b')), c: rgbOf(v('--fx-c')), line: rgbOf(v('--fx-line')), dot: rgbOf(v('--fx-dot')), blend, glow: Number(v('--fx-glow')) || 1 }
      sprites.clear()
    }

    /** A soft round glow in one color, drawn once and then stamped. */
    function glow(ctx, rgb, x, y, r, alpha) {
      const key = rgb.slice(0, 3).join()
      let one = sprites.get(key)
      if (!one) {
        one = Object.assign(document.createElement('canvas'), { width: 64, height: 64 })
        const g = one.getContext('2d')
        const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32)
        grad.addColorStop(0, rgba(rgb, 0.95))
        grad.addColorStop(0.22, rgba(rgb, 0.4))
        grad.addColorStop(1, rgba(rgb, 0))
        g.fillStyle = grad
        g.fillRect(0, 0, 64, 64)
        sprites.set(key, one)
      }
      ctx.globalAlpha = Math.max(0, Math.min(1, alpha))
      ctx.drawImage(one, x - r, y - r, r * 2, r * 2)
      ctx.globalAlpha = 1
    }

    function newDot() {
      const tint = Math.random()
      return { x: Math.random() * fw, y: Math.random() * fh, vx: (Math.random() - 0.5) * 16, vy: (Math.random() - 0.5) * 16, r: 0.8 + Math.random() * 1.5, k: tint < 0.55 ? 'a' : tint < 0.85 ? 'b' : 'c', ph: Math.random() * TAU }
    }

    function sizeField() {
      fw = document.documentElement.clientWidth || innerWidth
      fh = innerHeight
      field.width = Math.ceil(fw * FIELD_SCALE)
      field.height = Math.ceil(fh * FIELD_SCALE)
      const count = Math.max(14, Math.min(48, Math.round((fw * fh) / 30000)))
      dots = dots.filter(d => d.x <= fw + 20 && d.y <= fh + 20).slice(0, count)
      while (dots.length < count) dots.push(newDot())
    }

    function drawField(now, dt) {
      f.setTransform(FIELD_SCALE, 0, 0, FIELD_SCALE, 0, 0)
      f.clearRect(0, 0, fw, fh)
      f.globalCompositeOperation = look.blend
      const step = dt / 1000
      for (const d of dots) {
        d.x += d.vx * step
        d.y += d.vy * step
        if (d.x < -20) d.x = fw + 20
        else if (d.x > fw + 20) d.x = -20
        if (d.y < -20) d.y = fh + 20
        else if (d.y > fh + 20) d.y = -20
      }
      // The links, in three strengths by distance, each one path.
      const reach = 150
      const far = reach * reach
      const tiers = [[], [], []]
      for (let i = 0; i < dots.length; i++) {
        for (let j = i + 1; j < dots.length; j++) {
          const dx = dots[i].x - dots[j].x
          const dy = dots[i].y - dots[j].y
          const d2 = dx * dx + dy * dy
          if (d2 < far) tiers[d2 < far * 0.18 ? 2 : d2 < far * 0.5 ? 1 : 0].push(i, j)
        }
      }
      f.lineWidth = 1.6
      tiers.forEach((pairs, tier) => {
        if (!pairs.length) return
        f.beginPath()
        for (let k = 0; k < pairs.length; k += 2) {
          f.moveTo(dots[pairs[k]].x, dots[pairs[k]].y)
          f.lineTo(dots[pairs[k + 1]].x, dots[pairs[k + 1]].y)
        }
        f.strokeStyle = rgba(look.line, look.line[3] * [0.3, 0.6, 1][tier])
        f.stroke()
      })
      // The pointer, while it moves over the page, draws the neurons near it to itself.
      if (pointer && moving) {
        f.beginPath()
        for (const d of dots) {
          const dx = d.x - pointer.x
          const dy = d.y - pointer.y
          if (dx * dx + dy * dy < 200 * 200) {
            f.moveTo(pointer.x, pointer.y)
            f.lineTo(d.x, d.y)
          }
        }
        f.strokeStyle = rgba(look.a, 0.22 * look.glow + 0.08)
        f.stroke()
        glow(f, look.a, pointer.x, pointer.y, 26, 0.3 * look.glow + 0.1)
      }
      // Only the larger neurons glow; the rest are points.
      for (const d of dots) {
        if (d.r < 1.5) continue
        const twinkle = 0.65 + 0.35 * Math.sin(now * 0.0016 + d.ph)
        glow(f, look[d.k], d.x, d.y, d.r * 7, (0.32 * look.glow + 0.12) * twinkle)
      }
      f.beginPath()
      for (const d of dots) {
        f.moveTo(d.x + d.r, d.y)
        f.arc(d.x, d.y, d.r, 0, TAU)
      }
      f.fillStyle = rgba(look.dot, look.dot[3])
      f.fill()
      // Sparks: a signal running down a link now and then.
      if (moving && now > nextSpark && dots.length > 1) {
        const i = Math.floor(Math.random() * dots.length)
        let best = -1
        let bestD = far
        for (let j = 0; j < dots.length; j++) {
          const d2 = (dots[i].x - dots[j].x) ** 2 + (dots[i].y - dots[j].y) ** 2
          if (j !== i && d2 < bestD) {
            best = j
            bestD = d2
          }
        }
        if (best >= 0 && sparks.length < 6) sparks.push({ i, j: best, at: now, dur: 700 + Math.random() * 700 })
        nextSpark = now + 350 + Math.random() * 900
      }
      sparks = sparks.filter(s => now - s.at < s.dur && dots[s.i] && dots[s.j])
      for (const s of sparks) {
        const p = (now - s.at) / s.dur
        const x = dots[s.i].x + (dots[s.j].x - dots[s.i].x) * p
        const y = dots[s.i].y + (dots[s.j].y - dots[s.i].y) * p
        glow(f, look.a, x, y, 12, (0.9 * look.glow + 0.2) * Math.sin(p * Math.PI))
      }
      f.globalCompositeOperation = 'source-over'
    }

    // ── Running it ──

    // Each wake draws what is due, then sleeps (a timer, not every screen refresh) until the next one is.
    let wait = 0
    function frame(now) {
      raf = 0
      if (!moving || document.hidden) return
      const isCalm = now - lastStir > CALM_AFTER
      showCalm(isCalm)
      const fieldMs = FIELD_MS * (isCalm ? CALM_FIELD : 1)
      if (now - lastField >= fieldMs - 6) {
        drawField(now, Math.min(300, now - lastField))
        lastField = now
      }
      wait = setTimeout(
        () => {
          wait = 0
          raf = requestAnimationFrame(frame)
        },
        Math.max(0, lastField + fieldMs - performance.now() - 4),
      )
    }
    function stop() {
      clearTimeout(wait)
      cancelAnimationFrame(raf)
      wait = raf = 0
    }
    function start() {
      field.dataset.fx = moving ? (document.hidden ? 'paused' : 'live') : 'still'
      if (raf || wait || !moving || document.hidden) return
      lastField = performance.now() - FIELD_MS
      raf = requestAnimationFrame(frame)
    }
    function still() {
      stop()
      if (!look) return
      drawField(STILL, 0)
    }
    function redraw() {
      if (!moving) still()
    }

    readLook()
    sizeField()
    field.classList.add('is-on')
    addEventListener('resize', () => {
      sizeField()
      redraw()
    })
    addEventListener(
      'pointermove',
      e => {
        stir()
        pointer = e.pointerType === 'mouse' ? { x: e.clientX, y: e.clientY } : null
      },
      { passive: true },
    )
    for (const type of ['keydown', 'scroll', 'wheel', 'pointerdown']) addEventListener(type, stir, { passive: true })
    document.addEventListener('pointerleave', () => (pointer = null))
    document.addEventListener('visibilitychange', () => {
      // Out of sight, nothing is drawn and the CSS motion holds (the galaxy's too); back in sight, both carry on.
      if (document.hidden) {
        document.documentElement.dataset.hidden = ''
        stop()
      } else delete document.documentElement.dataset.hidden
      start()
    })

    return {
      /** Moving or still. */
      motion(on) {
        moving = !!on
        if (moving) start()
        else {
          field.dataset.fx = 'still'
          still()
        }
      },
      /** The theme changed: read the colors again. */
      retheme() {
        readLook()
        redraw()
      },
      /** Something new on the board: out of calm for a while. */
      wake() {
        lastStir = Math.max(lastStir, performance.now() - CALM_AFTER + 5000)
      },
    }
  })()

  // ── The galaxy (T-73) ──
  // The board server draws it (hooks/galaxy.ts, data.cosmos) as SVG on a dark space of its own, at two sizes: wide, with
  // names, and the pane's, for a phone. It is parsed as XML and only the drawing elements and attributes it is made of
  // are kept (GX_TAGS, GX_ATTRS), so nothing in it can run; its words are text. Each body is a button: pointing at it
  // names it, a click or Enter opens its card (kind, status, title and code, owner, last report, next step, time: names
  // only, never an id, T-43), Esc closes it and gives the focus back. The body pointed at, focused or open holds still.
  // The orbits' delays come from the clock (--gx-t), so a galaxy drawn again carries on where it was. The big bang and
  // the big crunch play once per phase change in this browser (remembered here, so a reload does not play them again).
  //
  // The board's CSP takes no inline style (src/http.ts): the galaxy's rules are in app.css, and a moving part says its
  // motion in data-gx (which keyframes) and its figures in data-gx-d, -n, -o and -at, which are set here as CSS
  // variables through the CSSOM, each only when it is a figure of the form the board draws (GX_FIGURES).
  const GX_TAGS = new Set(['svg', 'g', 'circle', 'ellipse', 'path', 'rect', 'text', 'title', 'style', 'defs', 'radialGradient', 'linearGradient', 'stop'])
  const GX_ATTRS = new Set([
    'xmlns', 'width', 'height', 'viewBox', 'class', 'id', 'transform', 'd', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'x1', 'y1', 'x2', 'y2',
    'fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin', 'opacity',
    'offset', 'stop-color', 'stop-opacity', 'pathLength', 'text-anchor', 'font-family', 'font-size', 'font-weight', 'tabindex', 'role', 'data-key',
    'data-gx', 'data-gx-d', 'data-gx-n', 'data-gx-o', 'data-gx-at',
    // The cosmic web's flowing dashes (T-80): each phase's dashes a quarter period on.
    'stroke-dashoffset',
  ])
  /** What a value must not hold: a link, a script, a load, an escape; url() only to the picture's own gradients. */
  const GX_BAD = /javascript:|expression\s*\(|@import|\\|<|url\(\s*(?!#[\w-]+\s*\))/i
  /** The motions app.css has (hooks/galaxy.ts MOVES). */
  const GX_MOVES = new Set(['spin', 'spinr', 'swell', 'ping', 'jit8', 'jit6', 'blink', 'breathe'])
  /** Each figure's form: a lap in seconds, its steps, a delay (from the board's clock or not). */
  const GX_DELAY = /^(?:-?\d{1,6}(?:\.\d{1,3})?s|calc\(-?\d{1,6}(?:\.\d{1,3})?s - var\(--gx-t,0s\)\))$/
  const GX_FIGURES = { d: /^\d{1,6}(?:\.\d{1,3})?s$/, n: /^[1-9]\d{0,5}$/, o: GX_DELAY }
  /** A part's motion as CSS variables: all its figures right, or it stands still (no data-gx, no motion). */
  function setMotion(node) {
    if (node.hasAttribute('data-gx')) {
      const figures = Object.keys(GX_FIGURES).map(name => [name, node.getAttribute(`data-gx-${name}`) || ''])
      if (GX_MOVES.has(node.getAttribute('data-gx')) && figures.every(([name, value]) => GX_FIGURES[name].test(value))) for (const [name, value] of figures) node.style.setProperty(`--gx-${name}`, value)
      else node.removeAttribute('data-gx')
    }
    const at = node.getAttribute('data-gx-at')
    if (at !== null) {
      if (GX_DELAY.test(at)) node.style.setProperty('--gx-at', at)
      else node.removeAttribute('data-gx-at')
    }
  }
  /** The galaxy as elements of this page, or null for anything that is not one: its drawing elements and attributes only. */
  function galaxyNode(text) {
    if (!window.DOMParser || typeof text !== 'string' || !text) return null
    const doc = new DOMParser().parseFromString(text, 'image/svg+xml')
    const root = doc.documentElement
    if (!root || root.localName !== 'svg' || root.namespaceURI !== SVG || doc.getElementsByTagName('parsererror').length) return null
    for (const node of [root, ...root.querySelectorAll('*')]) {
      if (node.namespaceURI !== SVG || !GX_TAGS.has(node.localName)) return null
      for (const attr of [...node.attributes]) if (!GX_ATTRS.has(attr.name) || GX_BAD.test(attr.value)) node.removeAttribute(attr.name)
      // The CSP would refuse a <style> in the picture: the galaxy's rules are app.css's.
      if (node.localName === 'style') node.remove()
    }
    const node = document.importNode(root, true)
    for (const part of node.querySelectorAll('[data-gx], [data-gx-at]')) setMotion(part)

    return node
  }

  /**
   * The project's history in words (T-80): the readouts (redshift, CMB temperature, epoch, metallicity), (1+z) as the
   * alien count says it, the epoch's line, and what each element means. The timeline itself is drawn with the galaxy.
   */
  let shownHistory = ''
  function showHistory(h) {
    const section = $('mx')
    section.hidden = !h
    if (!h) return
    const key = JSON.stringify([h.readouts, h.plain, h.collapsed, h.alien, h.plusZ, h.why, h.legend, h.label, h.alt])
    if (key === shownHistory) return
    shownHistory = key
    $('mx-h').textContent = h.label
    $('mx-line').setAttribute('aria-label', h.alt)
    const list = $('mx-ro')
    list.replaceChildren(
      ...(Array.isArray(h.readouts) ? h.readouts : []).map(r => {
        const cell = el('div', `mx__cell is-${String(r.key).replace(/[^a-z]/g, '')}`)
        const value = el('dd', 'mx__value')
        if (r.sym) value.append(el('span', 'mx__sym', r.sym), document.createTextNode(' '))
        value.append(el('b', '', r.value))
        if (r.unit) value.append(document.createTextNode(' '), el('span', 'mx__sym', r.unit))
        cell.append(el('dt', '', r.label), value, el('dd', 'mx__sub', r.sub))
        return cell
      }),
    )
    $('mx-alien').textContent = h.alien
    $('mx-plusz').textContent = h.plusZ
    $('mx-alien-note').textContent = h.alienNote || ''
    $('mx-plain').textContent = h.plain
    $('mx-why').textContent = h.why
    $('mx-legend').textContent = h.legend
  }

  const galaxy = (() => {
    const box = $('galaxy')
    const slot = $('core-slot')
    const screen = $('gx-screen')
    const tip = $('gx-tip')
    const card = $('gx-card')
    // The project's history (T-80): its cosmic timeline, drawn with the galaxy (the same clock, so their steps meet).
    const line = $('mx-line')
    let history = null
    let drawnLine = ''
    let drawnBack = ''
    /** How long a bang or a crunch plays, ms (hooks/galaxy.ts ONE_SHOT_S, and a little more). */
    const ONE_SHOT_MS = 4200
    /** Below this width the galaxy is the pane's size, without names, and its card sits under it. */
    const WIDE_FROM = 640
    let cosmos = null
    let project = ''
    let size = ''
    let drawn = ''
    let open = ''
    let opener = null
    let lit = ''
    let playing = 0
    /** The moment on the page's timeline the clock (--gx-t) was read at, when the picture was last drawn (T-87). */
    let clockAt = 0

    /**
     * Left to itself the browser starts new motions at a later frame, or when its compositor says so, and not always
     * all in the same one: on a slow machine that was hundreds of milliseconds after the clock was read and more, so an
     * orbit drawn again jumped and parts stepped on two phases (T-87). Each steady motion of the galaxy and its history
     * that waits to start (drawn, or made again when the motion switch is turned on) starts at the moment the clock says,
     * as if it had run since; so does one a bang or a crunch made again as it ended (none today: their rules replace only
     * their own one-shots). One that is paused (held, pointed at, the tab out of sight) is left to its CSS, and so is a
     * one-shot.
     */
    function startOnClock() {
      for (const root of [...box.children, ...line.children])
        if (root.getAnimations)
          for (const a of root.getAnimations({ subtree: true })) if (a.pending && a.playState === 'running' && a.effect && a.effect.getTiming().iterations === Infinity) a.startTime = clockAt
    }

    const bodies = () => (cosmos ? cosmos[size || 'wide'].bodies : [])
    const bodyOf = key => bodies().find(b => b.key === key)
    const nodesOf = key => [...box.querySelectorAll('.gx-body')].filter(n => n.getAttribute('data-key') === key)
    /** The body `target` is in, or whose name it is where that stands apart from it (gx-tag, T-150). */
    const bodyAt = target => {
      const node = target.closest && target.closest('.gx-body, .gx-tag')

      return node && node.classList.contains('gx-tag') ? nodesOf(node.getAttribute('data-key'))[0] : node
    }
    /** A body held: its orbit stops and its ring shows (pointed at, focused, open or lit from its card in the list). */
    function hold(key, on) {
      for (const node of nodesOf(key)) {
        node.classList.toggle('is-held', on)
        for (let p = node.parentElement; p && p !== box; p = p.parentElement) if (p.classList.contains('gx-orb')) p.classList.toggle('is-held', on)
      }
    }
    const held = () => new Set([open, lit].filter(Boolean))
    function rehold() {
      for (const node of box.querySelectorAll('.is-held')) node.classList.remove('is-held')
      for (const key of held()) hold(key, true)
    }

    function close(isBack) {
      if (card.hidden) return
      card.hidden = true
      card.replaceChildren()
      open = ''
      rehold()
      if (isBack && opener && opener.isConnected) opener.focus()
    }
    /** The card of body `key`, on the side away from it (under the galaxy on a phone). */
    function show(key, node) {
      const b = bodyOf(key)
      if (!b) return close(false)
      const words = cosmos.words
      const kind = el('p', 'gx-card__kind')
      kind.append(document.createTextNode(`${b.card.what} · ${b.typeName} · `), el('b', `is-${b.cls}`, b.word))
      if (b.clsWord) kind.append(document.createTextNode(` (${b.clsWord})`))
      const rows = el('dl', 'gx-card__rows')
      for (const [label, value] of [
        [words.code, b.card.code],
        [words.owner, b.card.owner],
        [words.said, b.card.said],
        [words.next, b.card.next],
        [words.time, b.card.time],
      ]) {
        if (!value) continue
        const row = el('div')
        row.append(el('dt', '', label), el('dd', '', value))
        rows.append(row)
      }
      const shut = el('button', 'gx-close', `${words.close} Esc`)
      shut.type = 'button'
      shut.addEventListener('click', () => close(true))
      // Drawn again with the board (its words may have changed), it keeps the focus it held.
      const hadFocus = card.contains(document.activeElement)
      card.replaceChildren(kind, el('h3', 'gx-card__title', b.card.title || b.name), rows)
      // A session: the board cannot open it, so the card says where to.
      if (b.isSession) card.append(el('p', 'gx-card__open', words.open))
      card.append(shut)
      if (hadFocus) shut.focus()
      card.hidden = false
      open = key
      if (node) {
        const frame = screen.getBoundingClientRect()
        const at = node.getBoundingClientRect()
        card.classList.toggle('is-left', at.left + at.width / 2 - frame.left > frame.width / 2)
        opener = node
      }
      tip.hidden = true
      rehold()
    }
    function point(node) {
      if (!node || !card.hidden) return
      const title = node.querySelector('title')
      tip.textContent = title ? title.textContent : ''
      tip.hidden = !tip.textContent
      const frame = screen.getBoundingClientRect()
      const at = node.getBoundingClientRect()
      const x = Math.min(Math.max(8, at.left - frame.left + at.width / 2 - tip.offsetWidth / 2), frame.width - tip.offsetWidth - 8)
      tip.style.left = `${Math.max(0, x)}px`
      tip.style.top = `${Math.max(8, at.top - frame.top - tip.offsetHeight - 8)}px`
    }

    box.addEventListener('click', e => {
      const node = bodyAt(e.target)
      if (node) show(node.getAttribute('data-key'), node)
    })
    box.addEventListener('keydown', e => {
      const node = bodyAt(e.target)
      if (node && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault()
        show(node.getAttribute('data-key'), node)
      }
    })
    slot.addEventListener('keydown', e => {
      if (e.key === 'Escape') close(true)
    })
    box.addEventListener('pointerover', e => {
      const node = bodyAt(e.target)
      if (node) point(node)
    })
    box.addEventListener('pointerout', e => {
      if (bodyAt(e.target)) tip.hidden = true
    })
    box.addEventListener('focusin', e => {
      const node = bodyAt(e.target)
      if (node) point(node)
    })
    box.addEventListener('focusout', () => (tip.hidden = true))

    /** The big bang (a galaxy began) or the big crunch (it went back to a point), once per change in this browser. */
    function play() {
      const svg = box.firstElementChild
      if (!svg || !cosmos || !cosmos.since) return
      const key = `pm-cosmos:${project}`
      if (store.local(key) === String(cosmos.since)) return
      store.local(key, String(cosmos.since))
      if (!isMoving()) return
      const kind = cosmos.phase === 'galaxy' ? (cosmos.isSingular ? '' : 'is-bang') : 'is-crunch'
      if (!kind) return
      clearTimeout(playing)
      svg.classList.add(kind)
      playing = setTimeout(() => {
        svg.classList.remove(kind)
        startOnClock()
      }, ONE_SHOT_MS)
    }

    function draw(isForced) {
      if (!cosmos) return
      const next = slot.clientWidth && slot.clientWidth < WIDE_FROM ? 'narrow' : 'wide'
      const text = cosmos[next].svg
      const lineText = history ? history[next] : ''
      const backText = history ? history[next === 'wide' ? 'backWide' : 'backNarrow'] : ''
      slot.classList.toggle('is-narrow', next === 'narrow')
      if (!isForced && next === size && text === drawn && lineText === drawnLine && backText === drawnBack) return
      const node = galaxyNode(text)
      const hadFocus = box.contains(document.activeElement) ? document.activeElement.getAttribute('data-key') : ''
      size = next
      drawn = text
      // The clock every motion's delay counts from: the same for every drawing, so one drawn again carries on where it
      // was. To the millisecond (T-83): rounded, an orbit would jump by what was rounded off. Every part counts from it
      // (hooks/galaxy.ts, hooks/cosmic.ts), so all of them still change frame on the same steps, whatever it says.
      const clock = `${((Date.now() % 25200000) / 1000).toFixed(3)}s`
      // The same moment on the page's timeline: every motion drawn here starts then (startOnClock).
      clockAt = performance.now()
      box.style.setProperty('--gx-t', clock)
      // The history's layers: a picture of their own under the galaxy (after it in the page, drawn behind it), so a step of
      // a body paints the galaxy's picture alone.
      const backNode = node && backText ? galaxyNode(backText) : null
      drawnBack = backText
      box.replaceChildren(...(node ? [node] : []), ...(backNode ? [backNode] : []))
      // The timeline in the same task: its motions start with the galaxy's and count from the same clock.
      const lineNode = lineText ? galaxyNode(lineText) : null
      drawnLine = lineText
      line.style.setProperty('--gx-t', clock)
      line.replaceChildren(...(lineNode ? [lineNode] : []))
      startOnClock()
      if (open && !bodyOf(open)) close(false)
      else if (open) show(open, nodesOf(open)[0] || null)
      rehold()
      if (hadFocus) {
        const again = nodesOf(hadFocus)[0]
        if (again) again.focus()
      }
    }

    if (window.ResizeObserver) new ResizeObserver(() => draw(false)).observe(slot)

    return {
      /** The board's galaxy: drawn again only when it changed; an open card follows its body. */
      update(next, projectKey) {
        if (!next || !next.wide) return
        cosmos = next
        project = projectKey || ''
        box.setAttribute('aria-label', next.words.label)
        $('gx-alt').textContent = next.alt
        const hint = $('gx-hint')
        hint.textContent = next.words.hint
        hint.hidden = !!next.isSingular
        $('gx-legend').textContent = next.words.legend
        history = next.history || null
        showHistory(history)
        const before = drawn
        draw(false)
        if (drawn !== before) fx.wake()
        else if (open) show(open, nodesOf(open)[0] || null)
        play()
      },
      /** A session's card in the list under the pointer lights its body. */
      light(ref) {
        const b = ref ? bodies().find(one => one.ref === ref) : null
        lit = b ? b.key : ''
        rehold()
      },
      /** The motions made again (the switch turned on) start on the clock. */
      startOnClock,
      /** Drawn again where it was moved to in the page (T-199). */
      redraw: () => draw(true),
    }
  })()

  // ── Theme: system, light, dark (a per-viewer convenience) ──
  const THEMES = ['auto', 'light', 'dark']
  let theme = host ? host.theme() || 'auto' : store.local('pm-theme') || 'auto'
  function setTheme(next) {
    theme = THEMES.includes(next) ? next : 'auto'
    if (theme === 'auto') delete document.documentElement.dataset.theme
    else document.documentElement.dataset.theme = theme
    store.local('pm-theme', theme)
    themeLabel()
    fx.retheme()
  }
  function themeLabel() {
    const button = $('theme')
    button.textContent = words.themeShort[theme]
    button.setAttribute('aria-label', words.theme[theme])
    button.title = words.theme[theme]
  }
  $('theme').addEventListener('click', () => setTheme(THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length]))
  setTheme(theme)
  if (host) host.on('theme', setTheme)
  const darkQuery = window.matchMedia ? matchMedia('(prefers-color-scheme: dark)') : null
  if (darkQuery && darkQuery.addEventListener) darkQuery.addEventListener('change', () => fx.retheme())

  // ── Motion (T-58): on, unless the system asks for less (prefers-reduced-motion) or the switch here was turned off.
  // The switch's choice is remembered in this browser and outranks the system's either way. ──
  const lessMotion = window.matchMedia ? matchMedia('(prefers-reduced-motion: reduce)') : null
  let motionChoice = store.local('pm-motion')
  const isMoving = () => (motionChoice === 'on' || motionChoice === 'off' ? motionChoice === 'on' : !(lessMotion && lessMotion.matches))
  function applyMotion() {
    const on = isMoving()
    document.documentElement.dataset.motion = on ? 'on' : 'off'
    // Turned on, the galaxy's motions are made anew: they start on its clock, as if they had run all along (T-87).
    if (on) galaxy.startOnClock()
    motionLabel()
    fx.motion(on)
  }
  function motionLabel() {
    const on = isMoving()
    const button = $('motion')
    button.setAttribute('aria-pressed', String(on))
    button.setAttribute('aria-label', words.motion.label)
    button.title = words.motion.title(on)
    const state = el('span', 'motion__state', on ? words.motion.on : words.motion.off)
    state.setAttribute('aria-hidden', 'true')
    $('motion-text').replaceChildren(document.createTextNode(`${words.motion.short} `), state)
  }
  $('motion').addEventListener('click', () => {
    motionChoice = isMoving() ? 'off' : 'on'
    store.local('pm-motion', motionChoice)
    applyMotion()
  })
  if (lessMotion && lessMotion.addEventListener) lessMotion.addEventListener('change', applyMotion)
  applyMotion()

  // ── States ──
  /** `detail`: the server's own words, in place of the state's (T-113). */
  let shownState = ''
  function showState(kind, isError, detail) {
    // A panel asks again by itself: the same state is not said twice (a screen reader would read it each time).
    if (host && shownState === kind && !$('state').hidden && $('board').hidden) return
    shownState = kind
    const [title, body, command] = words.states[kind]
    const box = $('state')
    box.replaceChildren(el('h1', '', title), el('p', '', detail || body))
    if (command) box.append(el('code', '', command))
    if (kind === 'down') {
      const retry = el('button', 'retry', words.retry)
      retry.type = 'button'
      retry.addEventListener('click', () => load(true))
      box.append(retry)
    }
    box.classList.toggle('is-error', !!isError)
    box.hidden = false
    $('board').hidden = true
  }

  function showLoading() {
    shownState = ''
    const box = $('state')
    const line = el('p')
    line.append(el('span', 'spinner'), document.createTextNode(words.loading))
    box.replaceChildren(line)
    box.classList.remove('is-error')
    box.hidden = false
  }

  async function api(path, withTag) {
    if (host) return host.ask(path, withTag ? etag : '')
    const headers = { Authorization: `Bearer ${token}` }
    if (withTag && etag) headers['If-None-Match'] = etag
    return fetch(path, { headers, cache: 'no-store' })
  }

  /** In a panel: the chat's project has no board yet (T-250), so no other one is shown in its place. */
  let isUnclaimed = false

  async function loadProjects() {
    const res = await api(`/api/projects?p=${encodeURIComponent(project)}`)
    if (res.status === 401) return 'expired'
    if (!res.ok) throw new Error(String(res.status))
    const data = await res.json()
    if (data.lang && WORDS[data.lang]) {
      lang = data.lang
      applyWords()
    }
    if (isUnclaimed) {
      $('project').closest('.picker').hidden = true
      return host.noBoard()
    }
    // Those whose data cannot be read are listed too, after the others: chosen, the board says why (T-113).
    const listed = [
      ...data.projects.map(p => ({ key: p.key, text: `${p.name}${p.open ? ` (${p.open})` : ''}` })),
      ...(data.unreadable || []).map(p => ({ key: p.key, text: words.unreadable(p.name) })),
    ]
    const select = $('project')
    select.replaceChildren(
      ...listed.map(p => {
        const option = el('option', '', p.text)
        option.value = p.key
        return option
      }),
    )
    select.closest('.picker').hidden = listed.length < 2
    if (!listed.length) return 'noProject'
    if (!listed.some(p => p.key === project)) project = listed.some(p => p.key === data.current) ? data.current : listed[0].key
    select.value = project
    return 'ok'
  }

  async function load(isFirst) {
    clearTimeout(timer)
    // A panel out of sight asks for nothing; back in sight it asks at once (below).
    if (host && host.isAway()) return void (timer = setTimeout(() => load(isFirst), 1000))
    try {
      if (isFirst) {
        // Tried again by itself, a panel keeps saying what it said.
        if (isFirst !== 'again') showLoading()
        const state = await loadProjects()
        if (state !== 'ok') return showState(state, state === 'expired')
      }
      const query = `/api/board?p=${encodeURIComponent(project)}${$('done').checked ? '&done=1' : ''}`
      const res = await api(query, !isFirst)
      // Asked before the chat said there is no board: the answer is another project's.
      if (isUnclaimed) return
      if (res.status === 401) return showState('expired', true)
      if (res.status === 404) return showState('noProject')
      if (res.status !== 304) {
        if (!res.ok) {
          const said = await res.json().catch(() => ({}))
          if (said.error === 'unreadable') {
            // Read afresh once the file is back: an unchanged board would answer 304, and the state would stay.
            etag = ''
            return showState('unreadable', true, said.message)
          }
          throw new Error(String(res.status))
        }
        etag = res.headers.get('ETag') || ''
        board = await res.json()
        render(board)
      }
      lastOk = Date.now()
      tickLive()
    } catch {
      if (!board && isFirst !== 'again') showState('down', true)
      else if (!board) return
      else tickLive()
    } finally {
      timer = setTimeout(() => load(host && !board ? 'again' : false), 5000)
    }
  }

  function tickLive() {
    const live = $('live')
    const age = Math.round((Date.now() - lastOk) / 1000)
    const isStale = !lastOk || age > 20
    live.classList.toggle('is-stale', isStale)
    $('live-text').textContent = isStale ? words.stale : words.updated(age)
    if (host) tellLost(isStale && !!board && !host.isAway())
  }
  setInterval(tickLive, 1000)

  // ── As a panel of another app (T-199) ──
  /** Over the board as it last was: that it is not being updated, since when, and a button to ask again. */
  let lost = null
  function tellLost(isLost) {
    if (!lost) {
      if (!isLost) return
      lost = el('div', 'lost')
      lost.setAttribute('role', 'status')
      $('board').before(lost)
    }
    if (lost.hidden === !isLost && lost.childElementCount) return
    lost.hidden = !isLost
    if (!isLost) return
    const at = new Date(lastOk).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' })
    const retry = el('button', 'retry', words.retry)
    retry.type = 'button'
    retry.addEventListener('click', () => load(false))
    lost.replaceChildren(el('p', '', words.lost(at)), retry)
  }
  if (host) {
    // One column: what waits for the person and the work first, then the galaxy. In the page itself, not by CSS order,
    // so the keyboard and a screen reader go the way the eye does.
    const core = $('core-slot')
    const hero = core.parentElement
    const oneColumn = matchMedia('(max-width: 1039.98px)')
    const place = () => {
      const to = oneColumn.matches ? document.querySelector('.grid__main') : hero
      if (core.parentElement === to) return
      to.append(core)
      galaxy.redraw()
    }
    oneColumn.addEventListener('change', place)
    place()
    // Back in sight: the board as it is now, not as it was when it was put away.
    let wasAway = host.isAway()
    const back = () => {
      const isAway = host.isAway()
      if (wasAway && !isAway) load(board ? false : true)
      wasAway = isAway
    }
    document.addEventListener('visibilitychange', back)
    new ResizeObserver(back).observe(document.documentElement)
    host.on('project', key => {
      isUnclaimed = !key
      if (isUnclaimed) tellLost(false)
      if (key === project && board) return
      project = key
      etag = ''
      board = null
      load(true)
    })
    // A project taken up since the panel was opened joins the list.
    setInterval(() => {
      if (board && !host.isAway() && document.activeElement !== $('project')) loadProjects().catch(() => {})
    }, 60000)
  }

  // ── Pieces ──

  function empty([title, body], tag = 'li') {
    const box = el(tag, 'empty')
    box.append(el('strong', '', title))
    if (body) box.append(document.createTextNode(body))
    return box
  }

  /** The lines of a card's status: its rune and word in its color, then each piece of meta after a dot. */
  function statusLine(label, look, meta, kind, isMoving) {
    const line = el('p', 'scard__status')
    const strong = el('span', 'label')
    strong.style.setProperty('--tone', tone(look))
    strong.append(rune(kind, isMoving), document.createTextNode(label))
    line.append(strong)
    for (const piece of meta.filter(Boolean)) line.append(el('span', 'meta', piece))
    return line
  }

  /** An agent's state as the session status of the same meaning (hooks/sessions.ts AGENT_STATUS), for its rune. */
  const AGENT_RUNE = { running: 'running', verify: 'unreleased', decide: 'asking', failed: 'failed', lost: 'failed', done: 'done', dropped: 'done' }

  // ── Render ──

  function render(data) {
    if (data.lang && WORDS[data.lang] && data.lang !== lang) {
      lang = data.lang
      applyWords()
    }
    const pane = data.pane
    $('state').hidden = true
    $('board').hidden = false
    document.title = `${data.project.name} · Project PM`
    $('eyebrow').textContent = pane.words.project
    $('name').textContent = data.project.name
    $('path').textContent = data.project.path
    $('pm').textContent = data.project.pmId ? words.pm(data.project.pmName) : words.noPm

    renderProgress(data)
    renderAttention(data.attention)
    renderItems(data)
    renderAgents(data)
    renderSessions(data)
    galaxy.update(data.cosmos, data.project.key)
    // The first draw: the panels rise in (only while the page moves; CSS stops it otherwise).
    if (!hasDrawn) {
      hasDrawn = true
      $('board').classList.add('is-booting')
      setTimeout(() => $('board').classList.remove('is-booting'), 1800)
    }
  }

  // ── Figures that change (T-58): a counter decodes to its new value, the percent counts to it. Only a change moves
  // them: the first draw sets them as they are. ──
  let hasDrawn = false
  const decoding = new WeakMap()
  function figure(node, text) {
    const before = node.textContent
    clearInterval(decoding.get(node))
    if (!hasDrawn || !isMoving() || !before || before === text || !/\d/.test(text)) {
      node.textContent = text
      return
    }
    let tick = 0
    const steps = 9
    decoding.set(
      node,
      setInterval(() => {
        tick++
        const settled = Math.floor((tick / steps) * text.length)
        node.textContent = [...text].map((ch, i) => (i < settled || !/\d/.test(ch) ? ch : String(Math.floor(Math.random() * 10)))).join('')
        if (tick >= steps) {
          clearInterval(decoding.get(node))
          node.textContent = text
        }
      }, 45),
    )
  }
  let shownPercent = null
  let counting = 0
  function percentTo(value) {
    const node = $('percent')
    cancelAnimationFrame(counting)
    const from = shownPercent
    shownPercent = value
    if (value === null) return (node.textContent = '—')
    if (!hasDrawn || !isMoving() || from === null || from === value) return (node.textContent = `${value}%`)
    const start = performance.now()
    const step = now => {
      const p = Math.min(1, (now - start) / 900)
      const eased = 1 - (1 - p) ** 3
      node.textContent = `${Math.round(from + (value - from) * eased)}%`
      if (p < 1) counting = requestAnimationFrame(step)
    }
    counting = requestAnimationFrame(step)
  }
  /** Each session's last status, to flare the card of one that changed. */
  const lastStatus = new Map()

  function renderProgress(data) {
    const { pane, breakdown } = data
    // The share done is the galaxy's accretion disk too (T-73); here it is the figure, said in full on hover.
    $('pct').title = words.progress(data.progress.done, data.progress.total)
    percentTo(pane.percent === null ? null : pane.percent)
    $('ratio-caption').textContent = pane.words.ratioCaption
    // The open items by kind, in the board's own words (T-42): the line the pane and the text board say.
    const line = $('breakdown')
    line.hidden = !breakdown || !breakdown.total
    if (breakdown && breakdown.total) {
      line.replaceChildren(el('span', '', breakdown.prefix))
      breakdown.parts.forEach((part, i) => {
        if (i) line.append(el('span', '', breakdown.joiner))
        line.append(el('span', `is-${part.kind}`, part.text))
      })
    }
    const metric = (id, value, label, sub) => {
      const box = $(id)
      box.querySelector('dt').textContent = label
      figure(box.querySelector('dd'), String(value))
      box.classList.toggle('is-zero', !value)
      const small = box.querySelector('.metric__sub')
      if (small) {
        small.textContent = sub || ''
        small.hidden = !sub
      }
    }
    metric('m-running', pane.kpi.running, pane.words.kpiRunning, pane.words.kpiAgents)
    metric('m-asking', pane.kpi.asking, pane.words.kpiAsking)
    metric('m-open', pane.kpi.open, pane.words.kpiOpen)
  }

  /**
   * An attention line's kind, from its tag (the board's own words, either language): it picks the tile's rune, hue and
   * tag color. Anything not known reads as unfinished work.
   */
  const ATTENTION_KINDS = [
    ['ci', /等待 ?CI|waiting on ci/i],
    ['failed', /fail|失敗|不通過|lost|遺失|失聯|gone|已中斷|interrupt/i],
    ['qa', /待 ?QA|awaiting qa|待驗收|verify/i],
    ['asking', /待回覆|待決定|waiting on you|decide|decision/i],
    // Handing over: the session hit its context threshold, a limit of its own (T-65).
    ['limit', /用量|額度|limit|交接中|handing over/i],
    // PR only as a word, so a tag such as "approve" or "progress" is not taken for it (T-65).
    ['unreleased', /待發布|not released|\bpr\b/i],
  ]
  const attentionKind = tag => (ATTENTION_KINDS.find(([, re]) => re.test(tag)) || ['open'])[0]

  function renderAttention(list) {
    const box = $('attention')
    $('attention-n').textContent = list.length ? String(list.length) : ''
    if (!list.length) return box.replaceChildren(empty(words.nothing))
    box.replaceChildren(
      ...list.map(a => {
        const m = /^-\s*\[([^\]]+)\]\s*(.*)$/s.exec(a.text)
        const kind = m ? attentionKind(m[1]) : 'open'
        const li = el('li', `deck att is-${kind}`)
        const cell = el('span', 'att__rune')
        cell.append(rune(kind, false))
        const body = el('div', 'att__body')
        if (m) {
          const tag = el('p', 'tag', m[1])
          const strip = el('span', 'glyphs-slot')
          strip.setAttribute('aria-hidden', 'true')
          strip.append(glyphs(m[1], 3))
          tag.append(strip)
          body.append(tag, el('p', 'att__text', m[2]))
        } else body.append(el('p', 'att__text', a.text.replace(/^-\s*/, '')))
        li.append(cell, body)
        return li
      }),
    )
  }

  function renderItems(data) {
    const pane = data.pane
    $('items-h').textContent = pane.words.items
    $('items-n').textContent = pane.words.itemsMeta
    const list = $('items')
    if (!data.items.length) return list.replaceChildren(empty(data.progress.total ? words.allDone : words.noItems))
    list.replaceChildren(...data.items.map(itemRow))
  }

  /** Where a work item stands (T-63): in the making (open, nothing delivered), in QA (delivered, or QA failed), at its close (done, or QA passed or skipped and only the closing left). */
  function stageOf(item) {
    if (item.status === 'done') return 3
    if (item.qaShown === 'pass' || item.qaShown === 'skipped') return 3
    if (item.qaShown === 'awaiting' || item.qaShown === 'fail') return 2
    return 1
  }

  /**
   * The 開發 → 驗收 → 結案 track: three linked cells, the one it stands at lit and named as the current step. An open
   * item whose QA passed or was skipped is ready to close, not closed: its QA cell is done and its 結案 cell only
   * outlined, waiting, and named 待結案; only a done item reaches 結案.
   */
  function track(item) {
    const stage = stageOf(item)
    const isReady = stage === 3 && item.status !== 'done'
    const list = el('ol', 'track')
    list.setAttribute('aria-label', isReady ? `${words.stage}: ${words.readyToClose}` : words.stage)
    words.stages.forEach((word, i) => {
      const isDone = i + 1 < stage || (item.status === 'done' && i + 1 === stage)
      const isWaiting = isReady && i + 1 === stage
      const step = el('li', isDone ? 'is-past' : isWaiting ? 'is-ready' : i + 1 === stage ? 'is-now' : '')
      if (i + 1 === stage && !isWaiting) step.setAttribute('aria-current', 'step')
      const cell = el('i')
      cell.setAttribute('aria-hidden', 'true')
      step.append(cell, document.createTextNode(word))
      if (isWaiting) {
        step.title = words.readyToClose
        step.append(el('span', 'visually-hidden', ` (${words.readyToClose})`))
      }
      list.append(step)
    })
    return list
  }

  function itemRow(item) {
    const li = el('li', `item${item.status === 'open' ? '' : ' is-closed'}`)
    li.append(el('span', 'item__code', item.code))
    const body = el('div', 'item__body')
    const top = el('div', 'item__top')
    top.append(el('p', 'item__text', item.text))
    if (item.status !== 'dropped') top.append(track(item))
    body.append(top)
    if (item.status !== 'open') body.append(el('p', 'item__state', words.status[item.status] || item.status))
    // An owner missing is something to see to only while the item is open; a closed one keeps a known owner quietly.
    const isOpen = item.status === 'open'
    if (isOpen || item.ownerLook !== 'warning') {
      const owner = el('p', `item__owner${isOpen && item.ownerLook === 'warning' ? ' is-warning' : ''}`)
      // The owner's rune: its session's status, or its agent's (T-63).
      if (item.ownerStatus && RUNES[item.ownerStatus]) owner.append(rune(item.ownerStatus, false))
      owner.append(document.createTextNode(item.ownerLine))
      body.append(owner)
    }
    if (item.qaText) body.append(el('p', `item__qa${item.qaLook ? ` is-${item.qaLook}` : ''}`, item.qaText))
    for (const [label, text] of [
      [words.criteria, item.criteria],
      [words.note, item.note],
    ]) {
      if (!text) continue
      const details = el('details')
      details.append(el('summary', '', label), el('p', '', text))
      body.append(details)
    }
    li.append(body)
    return li
  }

  function renderAgents(data) {
    const pane = data.pane
    const cards = data.agentCards || []
    $('agents-block').hidden = !cards.length && !data.agentsHidden
    $('agents-h').textContent = pane.words.agents
    $('agents-n').textContent = pane.words.agentsMeta
    $('agents').replaceChildren(...cards.map(agentCard))
    const hidden = $('agents-hidden')
    hidden.hidden = !data.agentsHidden
    hidden.textContent = data.agentsHidden ? pane.words.agentsHidden : ''
  }

  function agentCard(one) {
    const li = el('li', `deck scard is-agent${/^[a-z]+$/.test(one.state || '') ? ` is-agent-${one.state}` : ''}`)
    if (hue(one.hex)) li.style.setProperty('--hue', hue(one.hex))
    // Its ring: one arc, sweeping while it runs; in it, the agent's diamond.
    li.append(sweep([one.isRunning ? 'in_progress' : 'completed'], one.hex, el('span', 'sweep__agent'), one.isRunning))
    const body = el('div', 'scard__body')
    const head = el('div', 'scard__head')
    head.append(el('span', 'scard__title', one.name), el('span', 'card__time', one.time))
    body.append(head, statusLine(one.label, one.look, one.meta, one.status || AGENT_RUNE[one.state] || 'open', one.isRunning), el('p', 'scard__line', one.line))
    if (one.usage) body.append(el('p', 'scard__usage', one.usage))
    li.append(body)
    return li
  }

  function renderSessions(data) {
    const pane = data.pane
    $('sessions-h').textContent = pane.words.sessions
    $('sessions-n').textContent = pane.words.sessionsMeta
    const active = data.actors.filter(a => a.isActive)
    const ended = data.actors.filter(a => !a.isActive)
    const list = $('sessions')
    if (!data.actors.length) list.replaceChildren(empty(words.noSessions))
    else if (!active.length) list.replaceChildren(empty([pane.words.noLive, '']))
    else list.replaceChildren(...active.map(sessionCard))
    const fold = $('ended')
    fold.hidden = !ended.length
    $('ended-toggle').textContent = fold.open ? pane.words.hideEnded : pane.words.showEnded
    $('ended-list').replaceChildren(
      ...ended.map(one => {
        const li = el('li')
        const mark = rune(one.status, false)
        mark.style.setProperty('--tone', tone(one.look))
        li.append(mark, el('span', 'row__title', one.title), el('span', 'card__time', words.ago(Date.now() - one.at)))
        return li
      }),
    )
  }

  function sessionCard(one) {
    const li = el('li', `deck scard${/^[a-z]+$/.test(one.status || '') ? ` is-${one.status}` : ''}`)
    if (hue(one.hex)) li.style.setProperty('--hue', hue(one.hex))
    // Its body in the galaxy holds and shows its ring while the pointer is on the card (T-73); a status that just changed
    // flares the card once.
    const key = `s${one.id}`
    li.addEventListener('pointerenter', () => galaxy.light(one.id))
    li.addEventListener('pointerleave', () => galaxy.light(''))
    if (lastStatus.has(key) && lastStatus.get(key) !== one.status) {
      li.classList.add('is-changed')
      li.addEventListener('animationend', () => li.classList.remove('is-changed'), { once: true })
    }
    lastStatus.set(key, one.status)
    // Its sweep ring (T-63): its steps round the dial and "3/7" in it; with no plan, the dial holds its rune.
    const steps = one.steps || []
    const done = steps.filter(s => s === 'completed').length
    const center = steps.length ? el('span', 'sweep__count', `${done}/${steps.length}`) : rune(one.status, false)
    li.append(sweep(steps, one.hex, center, one.status === 'running'))
    const body = el('div', 'scard__body')
    const head = el('div', 'scard__head')
    head.append(el('span', 'scard__title', one.title), el('span', 'card__time', words.ago(Date.now() - one.at)))
    const meta = [one.stepsText, one.untracked ? words.untracked : '']
    body.append(head, statusLine(one.label, one.look, meta, one.status, one.status !== 'done' && one.status !== 'stale'))
    // Its context, idle time and what waking it costs (T-48); the PM's card, its last compaction too.
    if (one.context) body.append(el('p', 'scard__context', one.context))
    if (one.compacted) body.append(el('p', 'scard__context', one.compacted))
    // What it left running in the background (T-114).
    if (one.background) body.append(el('p', 'scard__context', one.background))
    if (one.current) body.append(el('p', `scard__current${one.status === 'open' ? ' is-open' : ''}`, one.current))
    if (one.caveat) {
      const line = el('p', 'scard__caveat')
      line.append(el('b', '', board ? board.pane.words.caveat : ''), document.createTextNode(one.caveat))
      body.append(line)
    } else body.append(el('p', 'scard__line', one.summary))
    li.append(body)
    return li
  }

  $('project').addEventListener('change', event => {
    project = event.target.value
    store.set('pm-project', project)
    etag = ''
    board = null
    load(false)
  })
  $('done').addEventListener('change', () => {
    etag = ''
    load(false)
  })
  // The folded ended sessions say whether they open or close, in the pane's words.
  $('ended').addEventListener('toggle', () => {
    if (board) $('ended-toggle').textContent = $('ended').open ? board.pane.words.hideEnded : board.pane.words.showEnded
  })

  // A fresh link opened in a tab that already shows the board changes only the fragment: take its token and start over.
  window.addEventListener('hashchange', () => {
    const next = new URLSearchParams(location.hash.slice(1))
    if (!next.get('t')) return
    store.set('pm-token', next.get('t'))
    if (next.get('p')) store.set('pm-project', next.get('p'))
    history.replaceState(null, '', location.pathname)
    token = next.get('t')
    project = next.get('p') || project
    etag = ''
    board = null
    load(true)
  })

  applyWords()
  if (!token) showState('noToken')
  else load(true)
})()
