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
        noProject: ['No project yet', 'Open your project in Claude Code and tell Claude: "Be the PM for this project." Once there is work to track, it shows up here.', ''],
      },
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
        noProject: ['還沒有專案', '在 Claude Code 打開你的專案，跟 Claude 說：「請當這個專案的 PM」。有了要追蹤的工作，就會出現在這裡。', ''],
      },
      retry: '再試一次',
      loading: '正在讀取看板…',
    },
  }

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
  token = store.get('pm-token')
  project = store.get('pm-project')

  function applyWords() {
    document.documentElement.lang = lang
    words = WORDS[lang]
    for (const node of document.querySelectorAll('[data-t]')) node.textContent = words[node.dataset.t]
    themeLabel()
    motionLabel()
  }

  // ── The field and the core (T-58) ──
  // Two canvases behind the words, never over them: #field, neurons drifting across the whole page, and #core, the PM
  // as a core around the progress dial, its sessions as nodes on an orbit and its agents as diamonds close in. A
  // session's status gives its node its hue (the pane's) and its own motion; a status that changes sends a pulse down
  // the node's link. While moving, the field draws at most 15 times a second and the core 24 (calm: 3.75 and 12); out of
  // sight (the tab hidden, or the core scrolled away) it draws nothing. Still (the switch off, or reduced motion), each holds one frame.
  const fx = (() => {
    const field = $('field')
    const core = $('core')
    const slot = $('core-slot')
    const f = field.getContext ? field.getContext('2d') : null
    const c = core.getContext ? core.getContext('2d') : null
    if (!f || !c) return { motion() {}, retheme() {}, update() {}, light() {} }
    const TAU = Math.PI * 2
    /** The moment a still frame shows: the statuses' motions caught mid-way, where each reads best. */
    const STILL = 1250
    /** Frame intervals while moving: the field drifts slowly, so 15 a second is plenty; the core 24. */
    const FIELD_MS = 66
    /**
     * Calm: after a minute with no pointer, key or scroll (a board left open on a second screen), the core draws half as
     * often and the field, which only drifts, a quarter as often.
     */
    const CALM_AFTER = 60000
    const CALM_FIELD = 4
    const CALM_CORE = 2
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
    const CORE_MS = 41
    let moving = false
    let raf = 0
    let coreSeen = true
    let lastField = 0
    let lastCore = 0
    let look = null
    const sprites = new Map()
    let fw = 0
    let fh = 0
    let dots = []
    let sparks = []
    let nextSpark = 0
    let pointer = null
    let cw = 0
    let ch = 0
    let ratio = 1
    let cx = 0
    let cy = 0
    let r0 = 80
    let rx = 200
    let ry = 100
    let shell = 120
    let globe = []
    let edges = []
    let fires = []
    let nextFire = 0
    const nodes = new Map()
    let agents = []
    let pulses = []
    let lit = ''
    let running = 0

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
      look = { a: rgbOf(v('--fx-a')), b: rgbOf(v('--fx-b')), c: rgbOf(v('--fx-c')), line: rgbOf(v('--fx-line')), dot: rgbOf(v('--fx-dot')), track: rgbOf(v('--m-track')), blend, glow: Number(v('--fx-glow')) || 1, isDark: blend === 'lighter' }
      sprites.clear()
      for (const n of nodes.values()) n.rgb = rgbOf(n.hex)
      for (const a of agents) a.rgb = rgbOf(a.hex)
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

    // ── The field ──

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

    // ── The core ──

    function sizeCore() {
      const box = slot.getBoundingClientRect()
      const dial = slot.querySelector('.dial').getBoundingClientRect()
      cw = box.width
      ch = box.height
      if (!cw || !ch) return false
      ratio = Math.min(window.devicePixelRatio || 1, 2)
      core.width = Math.round(cw * ratio)
      core.height = Math.round(ch * ratio)
      cx = dial.left - box.left + dial.width / 2
      cy = dial.top - box.top + dial.height / 2
      r0 = dial.width / 2
      shell = Math.min(r0 * 1.5, ch / 2 - 6)
      rx = Math.max(r0 + 30, Math.min(cx - 24, cw - cx - 24, r0 * 2.7))
      ry = Math.max(r0 + 10, Math.min(cy - 20, ch - cy - 20, r0 * 1.12))
      if (!globe.length) {
        // A shell of neurons, evenly spread (a Fibonacci sphere), each linked to its three nearest.
        const n = 72
        for (let i = 0; i < n; i++) {
          const y = 1 - (i / (n - 1)) * 2
          const r = Math.sqrt(1 - y * y)
          const th = i * 2.399963
          globe.push([Math.cos(th) * r, y, Math.sin(th) * r])
        }
        const seen = new Set()
        globe.forEach((p, i) => {
          globe
            .map((q, j) => [j, (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2])
            .filter(([j]) => j !== i)
            .sort((a, b) => a[1] - b[1])
            .slice(0, 3)
            .forEach(([j]) => {
              const key = i < j ? `${i}-${j}` : `${j}-${i}`
              if (!seen.has(key)) {
                seen.add(key)
                edges.push([i, j])
              }
            })
        })
      }
      return true
    }

    /** Where node n sits now, and its link from the dial's rim: a slight curve. */
    function place(n, now) {
      const th = n.ang + (moving ? now : STILL) * ((TAU / 160000) * 1)
      const x = cx + Math.cos(th) * rx
      const y = cy + Math.sin(th) * ry
      const phi = Math.atan2(y - cy, x - cx)
      const sx = cx + Math.cos(phi) * (r0 - 2)
      const sy = cy + Math.sin(phi) * (r0 - 2)
      const mx = (sx + x) / 2
      const my = (sy + y) / 2
      const bend = 0.16
      n.at = { x, y, sx, sy, qx: mx - (y - sy) * bend, qy: my + (x - sx) * bend, depth: Math.sin(th) }
      return n.at
    }
    const onCurve = (a, p) => {
      const u = 1 - p
      return [u * u * a.sx + 2 * u * p * a.qx + p * p * a.x, u * u * a.sy + 2 * u * p * a.qy + p * p * a.y]
    }

    function drawCore(now, dt) {
      c.setTransform(ratio, 0, 0, ratio, 0, 0)
      c.clearRect(0, 0, cw, ch)
      c.globalCompositeOperation = look.blend
      const t = moving ? now : STILL
      const breathe = 0.5 + 0.5 * Math.sin(t * 0.0012)
      // The halo the core gives off.
      glow(c, look.a, cx, cy, r0 * 2.3, (0.22 + 0.12 * breathe) * look.glow + 0.05)
      glow(c, look.b, cx + r0 * 0.4, cy - r0 * 0.3, r0 * 1.7, 0.16 * look.glow + 0.04)

      // The shell of neurons, turning; links behind the dial are hidden by it.
      const a = t * 0.00011
      const tilt = 0.42
      const ca = Math.cos(a)
      const sa = Math.sin(a)
      const ct = Math.cos(tilt)
      const st = Math.sin(tilt)
      const flat = globe.map(([x, y, z]) => {
        const x1 = x * ca + z * sa
        const z1 = -x * sa + z * ca
        const y2 = y * ct - z1 * st
        const z2 = y * st + z1 * ct
        return [cx + x1 * shell, cy + y2 * shell, z2]
      })
      c.lineWidth = 0.8
      for (const front of [false, true]) {
        c.beginPath()
        for (const [i, j] of edges) {
          if (flat[i][2] + flat[j][2] > 0 !== front) continue
          c.moveTo(flat[i][0], flat[i][1])
          c.lineTo(flat[j][0], flat[j][1])
        }
        c.strokeStyle = rgba(look.line, look.line[3] * (front ? 1.25 : 0.55))
        c.stroke()
      }
      // Neurons firing: more of them the more sessions run.
      if (moving && now > nextFire) {
        fires.push({ e: edges[Math.floor(Math.random() * edges.length)], at: now })
        nextFire = now + 520 / (1 + running * 0.7) + Math.random() * 300
      }
      fires = fires.filter(one => now - one.at < 650)
      const firing = moving ? fires : [{ e: edges[7], at: t - 300 }, { e: edges[40], at: t - 200 }, { e: edges[88], at: t - 360 }]
      for (const one of firing) {
        if (!one.e) continue
        const p = (t - one.at) / 650
        const [i, j] = one.e
        const x = flat[i][0] + (flat[j][0] - flat[i][0]) * p
        const y = flat[i][1] + (flat[j][1] - flat[i][1]) * p
        c.beginPath()
        c.moveTo(flat[i][0], flat[i][1])
        c.lineTo(flat[j][0], flat[j][1])
        c.strokeStyle = rgba(look.a, (0.5 * look.glow + 0.25) * Math.sin(p * Math.PI))
        c.lineWidth = 1.4
        c.stroke()
        glow(c, look.a, x, y, 9, 0.9 * Math.sin(p * Math.PI))
      }
      c.beginPath()
      for (const [x, y, z] of flat) {
        if (z < -0.2) continue
        c.moveTo(x + 1.3, y)
        c.arc(x, y, 1.3, 0, TAU)
      }
      c.fillStyle = rgba(look.dot, look.dot[3])
      c.fill()

      // The HUD rings: a tick ring hugging the dial, three arcs farther out, turning against each other.
      c.lineWidth = 1
      c.beginPath()
      const tick = t * 0.00005
      for (let k = 0; k < 72; k++) {
        const ang = tick + (k / 72) * TAU
        const long = k % 6 === 0 ? 7 : 3
        c.moveTo(cx + Math.cos(ang) * (r0 + 4), cy + Math.sin(ang) * (r0 + 4))
        c.lineTo(cx + Math.cos(ang) * (r0 + 4 + long), cy + Math.sin(ang) * (r0 + 4 + long))
      }
      c.strokeStyle = rgba(look.a, 0.45)
      c.stroke()
      const outer = Math.min(shell + 12, ch / 2 - 3)
      c.lineWidth = 1.6
      for (let k = 0; k < 3; k++) {
        const from = -t * 0.00008 + (k * TAU) / 3
        c.beginPath()
        c.arc(cx, cy, outer, from, from + 0.7)
        c.strokeStyle = rgba(look.b, 0.6)
        c.stroke()
      }

      // The orbit the sessions ride.
      c.beginPath()
      c.ellipse(cx, cy, rx, ry, 0, 0, TAU)
      c.setLineDash([2, 6])
      c.lineWidth = 1
      c.strokeStyle = rgba(look.line, look.line[3] * 0.9)
      c.stroke()
      c.setLineDash([])

      // The agents: diamonds skimming the dial's rim, the running ones trailing light.
      agents.forEach((one, i) => {
        const ang = (i / Math.max(1, agents.length)) * TAU + t * (TAU / 26000) + 0.6
        const r = r0 + 18
        const x = cx + Math.cos(ang) * r
        const y = cy + Math.sin(ang) * r
        if (one.running) {
          c.beginPath()
          c.arc(cx, cy, r, ang - 0.9, ang)
          const grad = c.createLinearGradient(cx + Math.cos(ang - 0.9) * r, cy + Math.sin(ang - 0.9) * r, x, y)
          grad.addColorStop(0, rgba(one.rgb, 0))
          grad.addColorStop(1, rgba(one.rgb, 0.85))
          c.strokeStyle = grad
          c.lineWidth = 2
          c.stroke()
        }
        glow(c, one.rgb, x, y, 14, 0.55 * look.glow + 0.15)
        c.save()
        c.translate(x, y)
        c.rotate(Math.PI / 4)
        c.fillStyle = rgba(one.rgb, 1)
        c.fillRect(-3.2, -3.2, 6.4, 6.4)
        c.restore()
      })

      // The sessions: a link from the core, then the node, then its status's own motion.
      for (const n of nodes.values()) {
        if (moving) {
          let diff = (((n.target - n.ang) % TAU) + TAU * 1.5) % TAU - Math.PI
          n.ang += diff * Math.min(1, dt * 0.004)
        } else n.ang = n.target
        const p = place(n, now)
        const fade = n.gone ? Math.max(0, 1 - (now - n.gone) / 700) : 1
        const born = moving ? Math.max(0, Math.min(1, (now - n.born) / 900)) : 1
        const grow = born < 1 ? 1 + 2.70158 * (born - 1) ** 3 + 1.70158 * (born - 1) ** 2 : 1
        const isLit = lit === n.key
        const quiet = n.status === 'done' || n.status === 'stale'
        const strength = fade * (quiet ? 0.45 : 1) * Math.max(0, born)
        const grad = c.createLinearGradient(p.sx, p.sy, p.x, p.y)
        grad.addColorStop(0, rgba(look.a, 0.5 * strength))
        grad.addColorStop(1, rgba(n.rgb, (isLit ? 1 : 0.75) * strength))
        c.beginPath()
        c.moveTo(p.sx, p.sy)
        c.quadraticCurveTo(p.qx, p.qy, p.x, p.y)
        c.strokeStyle = grad
        c.lineWidth = isLit ? 2.2 : 1.2
        c.stroke()
        if (n.status === 'running' && moving) {
          c.setLineDash([3, 11])
          c.lineDashOffset = -t * 0.04
          c.strokeStyle = rgba(n.rgb, 0.95 * strength)
          c.lineWidth = 2
          c.stroke()
          c.setLineDash([])
        }
        if (n.status === 'running' && moving && now > n.nextPulse) {
          pulses.push({ key: n.key, at: now, dur: 1300, big: false })
          n.nextPulse = now + 2200 + Math.random() * 1600
        }
        const scale = (0.85 + 0.2 * p.depth) * grow
        drawNode(n, p.x, p.y, scale, strength, t, isLit)
      }
      for (const [key, n] of nodes) if (n.gone && now - n.gone > 700) nodes.delete(key)

      // Pulses down the links: a bright head with a tail; a status change sends a big one that bursts on arrival.
      pulses = pulses.filter(one => now - one.at < one.dur + (one.big ? 700 : 0) && nodes.has(one.key))
      for (const one of pulses) {
        const n = nodes.get(one.key)
        if (!n.at) continue
        const p = (now - one.at) / one.dur
        if (p <= 1) {
          for (let k = 0; k < 4; k++) {
            const q = p - k * 0.05
            if (q < 0) continue
            const [x, y] = onCurve(n.at, q)
            glow(c, k ? n.rgb : look.a, x, y, (one.big ? 16 : 10) * (1 - k * 0.2), (one.big ? 1 : 0.8) * (1 - k * 0.22))
          }
        } else {
          const q = (now - one.at - one.dur) / 700
          c.beginPath()
          c.arc(n.at.x, n.at.y, 8 + q * 34, 0, TAU)
          c.strokeStyle = rgba(n.rgb, 1 - q)
          c.lineWidth = 2
          c.stroke()
        }
      }
      c.globalCompositeOperation = 'source-over'
    }

    function drawNode(n, x, y, scale, strength, t, isLit) {
      const s = n.status
      const ph = n.ph
      let jx = 0
      if (s === 'failed' && moving) {
        const k = (t + ph * 400) % 2800
        if (k > 2380 && k < 2520) jx = (Math.random() - 0.5) * 4
      }
      x += jx
      glow(c, n.rgb, x, y, 26 * scale * (isLit ? 1.35 : 1), (0.6 * look.glow + 0.25) * strength)
      c.lineWidth = 1.4
      if (s === 'running') {
        for (let k = 0; k < 2; k++) {
          const ang = t * 0.004 + ph + k * Math.PI
          glow(c, n.rgb, x + Math.cos(ang) * 12 * scale, y + Math.sin(ang) * 12 * scale, 6, 0.95 * strength)
        }
      } else if (s === 'asking') {
        for (let k = 0; k < 2; k++) {
          const p = (t / 1600 + k / 2 + ph) % 1
          c.beginPath()
          c.arc(x, y, (6 + 24 * p) * scale, 0, TAU)
          c.strokeStyle = rgba(n.rgb, (1 - p) * 0.9 * strength)
          c.stroke()
        }
      } else if (s === 'failed') {
        const flick = 0.55 + 0.45 * Math.sin(t * 0.009 + ph) * Math.sin(t * 0.0031)
        c.beginPath()
        for (let k = 0; k < 3; k++) {
          const ang = ph + (k * TAU) / 3 + Math.sin(t * 0.002 + k) * 0.3
          let px = x + Math.cos(ang) * 7 * scale
          let py = y + Math.sin(ang) * 7 * scale
          c.moveTo(px, py)
          for (let m = 1; m <= 3; m++) {
            const r = (7 + m * 5) * scale
            const wob = (m % 2 ? 0.35 : -0.35) * (moving ? Math.sin(t * 0.013 + m + k) : 1)
            px = x + Math.cos(ang + wob * 0.4) * r
            py = y + Math.sin(ang + wob * 0.4) * r
            c.lineTo(px, py)
          }
        }
        c.strokeStyle = rgba(n.rgb, 0.8 * flick * strength)
        c.stroke()
      } else if (s === 'limit') {
        const fill = 0.2 + 0.6 * (0.5 + 0.5 * Math.sin(t * 0.0014 + ph))
        c.beginPath()
        c.arc(x, y, 12 * scale, -Math.PI / 2, -Math.PI / 2 + fill * TAU)
        c.strokeStyle = rgba(n.rgb, 0.85 * strength)
        c.lineWidth = 2
        c.stroke()
      } else if (s === 'open') {
        c.beginPath()
        c.setLineDash([3, 4])
        c.lineDashOffset = -t * 0.01
        c.arc(x, y, 12 * scale, 0, TAU * 0.78)
        c.strokeStyle = rgba(n.rgb, 0.85 * strength)
        c.stroke()
        c.setLineDash([])
      } else if (s === 'unreleased') {
        // Chevrons streaming outward, away from the core: ready to go out.
        const ang = Math.atan2(y - cy, x - cx)
        for (let k = 0; k < 3; k++) {
          const p = (t / 1400 + k / 3) % 1
          const d = (12 + p * 22) * scale
          const hx = x + Math.cos(ang) * d
          const hy = y + Math.sin(ang) * d
          c.beginPath()
          c.moveTo(hx + Math.cos(ang + 2.4) * 5, hy + Math.sin(ang + 2.4) * 5)
          c.lineTo(hx, hy)
          c.lineTo(hx + Math.cos(ang - 2.4) * 5, hy + Math.sin(ang - 2.4) * 5)
          c.strokeStyle = rgba(n.rgb, (1 - p) * 0.95 * strength)
          c.stroke()
        }
      } else if (s === 'ci') {
        // A radar sweep: the session waits on a check somewhere else.
        const ang = t * 0.0035 + ph
        c.beginPath()
        c.moveTo(x, y)
        c.arc(x, y, 18 * scale, ang - 0.9, ang)
        c.closePath()
        const grad = c.createRadialGradient(x, y, 0, x, y, 18 * scale)
        grad.addColorStop(0, rgba(n.rgb, 0.05))
        grad.addColorStop(1, rgba(n.rgb, 0.45 * strength))
        c.fillStyle = grad
        c.fill()
        c.beginPath()
        c.arc(x, y, 18 * scale, 0, TAU)
        c.strokeStyle = rgba(n.rgb, 0.35 * strength)
        c.lineWidth = 1
        c.stroke()
      } else if (s === 'waiting') {
        const ang = t * 0.0016 + ph
        glow(c, n.rgb, x + Math.cos(ang) * 13 * scale, y + Math.sin(ang) * 13 * scale, 5, 0.85 * strength)
      }
      if (isLit) {
        c.beginPath()
        c.arc(x, y, 19 * scale, 0, TAU)
        c.strokeStyle = rgba(n.rgb, 0.9)
        c.lineWidth = 1.5
        c.stroke()
      }
      c.beginPath()
      c.arc(x, y, 4.6 * scale, 0, TAU)
      c.fillStyle = rgba(n.rgb, strength)
      c.fill()
      if (look.isDark) {
        c.beginPath()
        c.arc(x, y, 1.8 * scale, 0, TAU)
        c.fillStyle = rgba([255, 255, 255], 0.9 * strength)
        c.fill()
      }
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
      const coreMs = CORE_MS * (isCalm ? CALM_CORE : 1)
      if (now - lastField >= fieldMs - 6) {
        drawField(now, Math.min(300, now - lastField))
        lastField = now
      }
      if (coreSeen && cw && now - lastCore >= coreMs - 6) {
        drawCore(now, Math.min(100, now - lastCore))
        lastCore = now
      }
      const due = Math.min(lastField + fieldMs, coreSeen && cw ? lastCore + coreMs : Infinity)
      wait = setTimeout(() => {
        wait = 0
        raf = requestAnimationFrame(frame)
      }, Math.max(0, due - performance.now() - 4))
    }
    function stop() {
      clearTimeout(wait)
      cancelAnimationFrame(raf)
      wait = raf = 0
    }
    function start() {
      field.dataset.fx = moving ? (document.hidden ? 'paused' : 'live') : 'still'
      if (raf || wait || !moving || document.hidden) return
      lastField = lastCore = performance.now() - CORE_MS
      raf = requestAnimationFrame(frame)
    }
    function still() {
      stop()
      if (!look) return
      drawField(STILL, 0)
      if (cw) drawCore(STILL, 0)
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
    if (window.ResizeObserver)
      new ResizeObserver(() => {
        if (sizeCore()) redraw()
      }).observe(slot)
    if (window.IntersectionObserver)
      new IntersectionObserver(entries => {
        coreSeen = entries.some(e => e.isIntersecting)
      }).observe(slot)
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
      // Out of sight, nothing is drawn and the CSS motion holds; back in sight, both carry on.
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
      /** The board's sessions and agents, as nodes; a node whose status changed gets a pulse. */
      update(actors, agentCards) {
        const now = performance.now()
        // Whether the core shows anything new: a node come or gone, a status or hue changed, the agents changed. A poll
        // whose only change is the words ("5 min ago") leaves a calm board calm.
        let isChanged = false
        const active = actors.filter(a => a.isActive)
        const seen = new Set()
        running = active.filter(a => a.status === 'running').length
        const isFirst = !nodes.size
        active.forEach((one, i) => {
          const key = `s${one.id}`
          const target = -Math.PI / 2 + 0.35 + (i / active.length) * TAU
          const hex = hue(one.hex) || '#9ca3af'
          let n = nodes.get(key)
          if (!n) {
            n = { key, ang: target, born: now + (isFirst ? i * 140 : 0), ph: Math.random(), nextPulse: now + 900 + Math.random() * 2000, status: one.status, hex, rgb: rgbOf(hex) }
            nodes.set(key, n)
            isChanged = true
          } else if (n.status !== one.status) {
            pulses.push({ key, at: now, dur: 1100, big: true })
            n.status = one.status
            isChanged = true
          }
          if (n.hex !== hex || n.target !== target || n.gone) isChanged = true
          n.hex = hex
          n.rgb = rgbOf(hex)
          n.target = target
          n.gone = 0
          seen.add(key)
        })
        for (const [key, n] of nodes) {
          if (seen.has(key)) continue
          if (!moving) nodes.delete(key)
          else if (!n.gone) {
            n.gone = now
            isChanged = true
          }
        }
        const next = (agentCards || []).map(a => ({ hex: hue(a.hex) || '#9ca3af', rgb: rgbOf(hue(a.hex) || '#9ca3af'), running: !!a.isRunning }))
        const agentsKey = list => list.map(a => `${a.hex}${a.running ? '+' : ''}`).join()
        if (agentsKey(next) !== agentsKey(agents)) isChanged = true
        agents = next
        // A change to show wakes it for a while, so its pulses run smooth.
        if (isChanged) lastStir = Math.max(lastStir, now - CALM_AFTER + 5000)
        if (!cw) sizeCore()
        redraw()
      },
      /** A card under the pointer lights its node. */
      light(key) {
        lit = key
        redraw()
      },
    }
  })()

  // ── Theme: system, light, dark (a per-viewer convenience) ──
  const THEMES = ['auto', 'light', 'dark']
  let theme = store.local('pm-theme') || 'auto'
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
  function showState(kind, isError) {
    const [title, body, command] = words.states[kind]
    const box = $('state')
    box.replaceChildren(el('h1', '', title), el('p', '', body))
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
    const box = $('state')
    const line = el('p')
    line.append(el('span', 'spinner'), document.createTextNode(words.loading))
    box.replaceChildren(line)
    box.classList.remove('is-error')
    box.hidden = false
  }

  async function api(path, withTag) {
    const headers = { Authorization: `Bearer ${token}` }
    if (withTag && etag) headers['If-None-Match'] = etag
    return fetch(path, { headers, cache: 'no-store' })
  }

  async function loadProjects() {
    const res = await api('/api/projects')
    if (res.status === 401) return 'expired'
    if (!res.ok) throw new Error(String(res.status))
    const data = await res.json()
    if (data.lang && WORDS[data.lang]) {
      lang = data.lang
      applyWords()
    }
    const select = $('project')
    select.replaceChildren(
      ...data.projects.map(p => {
        const option = el('option', '', `${p.name}${p.open ? ` (${p.open})` : ''}`)
        option.value = p.key
        return option
      }),
    )
    select.closest('.picker').hidden = data.projects.length < 2
    if (!data.projects.length) return 'noProject'
    if (!data.projects.some(p => p.key === project)) project = data.projects[0].key
    select.value = project
    return 'ok'
  }

  async function load(isFirst) {
    clearTimeout(timer)
    try {
      if (isFirst) {
        showLoading()
        const state = await loadProjects()
        if (state !== 'ok') return showState(state, state === 'expired')
      }
      const query = `/api/board?p=${encodeURIComponent(project)}${$('done').checked ? '&done=1' : ''}`
      const res = await api(query, !isFirst)
      if (res.status === 401) return showState('expired', true)
      if (res.status === 404) return showState('noProject')
      if (res.status !== 304) {
        if (!res.ok) throw new Error(String(res.status))
        etag = res.headers.get('ETag') || ''
        board = await res.json()
        render(board)
      }
      lastOk = Date.now()
      tickLive()
    } catch {
      if (!board) showState('down', true)
      else tickLive()
    } finally {
      timer = setTimeout(() => load(false), 5000)
    }
  }

  function tickLive() {
    const live = $('live')
    const age = Math.round((Date.now() - lastOk) / 1000)
    const isStale = !lastOk || age > 20
    live.classList.toggle('is-stale', isStale)
    $('live-text').textContent = isStale ? words.stale : words.updated(age)
  }
  setInterval(tickLive, 1000)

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
    fx.update(data.actors, data.agentCards)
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
    const ratio = pane.percent === null ? 0 : pane.percent / 100
    const circumference = 2 * Math.PI * 17
    $('ring-arc').setAttribute('stroke-dasharray', `${(ratio * circumference).toFixed(2)} ${circumference.toFixed(2)}`)
    $('ring').setAttribute('aria-label', words.progress(data.progress.done, data.progress.total))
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
    // Its node in the core lights while the pointer is on the card; a status that just changed flares the card once.
    const key = `s${one.id}`
    li.addEventListener('pointerenter', () => fx.light(key))
    li.addEventListener('pointerleave', () => fx.light(''))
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
