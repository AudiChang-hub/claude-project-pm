/**
 * The web board in a real browser (T-43): titles, reports and work items that hold HTML or script are shown as the
 * very text they are, never run, and no full session id reaches the page. Runs headless Edge or Chrome (or the one
 * PROJECT_PM_BROWSER names); without one the test is skipped and says so. Acme data in a temporary home only.
 */
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { MESSAGES, setLang } from '../../hooks/messages'
import { RUNES } from '../../hooks/scifi'
import { STATUS } from '../../hooks/sessions'
import type { Status } from '../../hooks/sessions'
import type { Served } from '../src/http'
import { boardAddress, serve } from '../src/http'
import { resolveProject } from '../src/project'
import { ledgerTool, pmTool, reportTool } from '../src/tools'
import { browserPath, openBrowser } from './browser'
import type { World } from './helpers'
import { git, hostWith, world } from './helpers'

const HOSTILE = `<img src=x onerror="document.body.setAttribute('data-pwned','img')">`
const BREAKOUT = `</script><script>document.body.setAttribute('data-pwned','script')</script>`
const DEV = 'claude-code:1c7e9a40-5b2d-4e8f-a316-27d0b9e4c5f1'

describe('the web board in a browser (T-43)', () => {
  let w: World
  let served: Served

  beforeEach(async () => {
    w = world('en')
    served = await serve({ port: 0, env: w.env, ctx: { run: hostWith(), cwd: w.repo } })
    await pmTool(w.ctx(), { action: 'claim' })
    await ledgerTool(w.ctx(), { action: 'add', text: `Acme coupon ${HOSTILE} & "quotes" 'too'`, owner: DEV, criteria: BREAKOUT })
    await reportTool(w.ctx(DEV), { status: 'waiting_user', summary: `Ship ${BREAKOUT}?`, title: `Coupon ${HOSTILE}` })
  })
  afterEach(async () => {
    await served.close()
    w.done()
  })

  test('hostile titles, reports and items are shown as text, run nothing, and no session id is shown', async t => {
    const exe = browserPath()
    if (!exe) return t.skip('no Edge or Chrome here: set PROJECT_PM_BROWSER to run it')
    const ref = (await resolveProject(w.repo))!
    const page = await openBrowser(exe)
    let dom: string
    try {
      dom = await page.evaluate<string>(boardAddress(served.info, ref.key), `!!document.getElementById('board') && !document.getElementById('board').hidden`, 'document.documentElement.outerHTML')
    } finally {
      await page.close()
    }
    // The board drew (its project name is there), so the script ran and fetched the board.
    assert.ok(dom.includes('id="board"') && !/<div id="board" hidden/.test(dom), dom.slice(0, 2000))
    assert.ok(dom.includes('Acme coupon'), dom.slice(0, 2000))
    // Nothing the data held became an element or ran.
    assert.ok(!/<body[^>]*data-pwned/i.test(dom), 'a payload ran')
    assert.ok(!/<img\b/i.test(dom), 'an <img> was made from the data')
    assert.equal((dom.match(/<script\b/gi) ?? []).length, 1, 'only the page\'s own script')
    // The payloads are there as text, escaped by the browser when it wrote the DOM out.
    assert.ok(dom.includes('&lt;img src=x onerror="document.body.setAttribute(\'data-pwned\',\'img\')"&gt;'), 'the item text as text')
    assert.ok(dom.includes('&amp; "quotes" \'too\''))
    // No full session id anywhere on the page: the owner and the session by name.
    assert.ok(!dom.includes(DEV), 'a full session id is on the page')
    assert.ok(dom.includes('Coupon &lt;img'), 'the session by its reported title')
  })

  test('an empty project draws its empty states, the pane figures at zero and no horizontal scroll at 375px (T-44)', async t => {
    const exe = browserPath()
    if (!exe) return t.skip('no Edge or Chrome here: set PROJECT_PM_BROWSER to run it')
    const empty = world('en')
    const server = await serve({ port: 0, env: empty.env, ctx: { run: hostWith(), cwd: empty.repo } })
    const page = await openBrowser(exe)
    try {
      await pmTool(empty.ctx(), { action: 'claim' })
      const ref = (await resolveProject(empty.repo))!
      const seen = await page.evaluate<{ empties: string[]; figures: string[]; percent: string; overflow: number }>(
        boardAddress(server.info, ref.key),
        `!!document.getElementById('board') && !document.getElementById('board').hidden`,
        `({ empties: [...document.querySelectorAll('.empty strong')].map(e => e.textContent), figures: [...document.querySelectorAll('.metric dd')].map(e => e.textContent), percent: document.getElementById('percent').textContent, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth })`,
        { width: 375, scheme: 'dark' },
      )
      assert.deepEqual(seen.empties, ['Nothing needs you right now', 'No work items yet', 'No session has reported yet'])
      assert.deepEqual(seen.figures, ['0', '0', '0'])
      assert.equal(seen.percent, '—')
      assert.equal(seen.overflow, 0)
      // The live mark pulses, unless the person asked for less motion.
      const url = boardAddress(server.info, ref.key)
      const ready = `!!document.getElementById('board') && !document.getElementById('board').hidden`
      const motion = `getComputedStyle(document.querySelector('.live__dot')).animationName`
      assert.notEqual(await page.evaluate<string>(url, ready, motion), 'none')
      assert.equal(await page.evaluate<string>(url, ready, motion, { reducedMotion: true }), 'none')
    } finally {
      await page.close()
      await server.close()
      empty.done()
    }
  })

  test('the project picker and its open list read at WCAG AA in dark, light and system themes (T-56)', async t => {
    const exe = browserPath()
    if (!exe) return t.skip('no Edge or Chrome here: set PROJECT_PM_BROWSER to run it')
    // A second project, so the picker is shown.
    const admin = join(w.root, 'acme-admin')
    mkdirSync(admin)
    git(admin, 'init', '-q', '-b', 'main')
    await pmTool(w.ctx('claude-code:pm2', { cwd: admin }), { action: 'claim' })
    const ref = (await resolveProject(w.repo))!
    const url = boardAddress(served.info, ref.key)
    const ready = `!!document.getElementById('board') && !document.getElementById('board').hidden && document.getElementById('project').options.length === 2`
    // The open list is the browser's own window, out of the page's reach: Chromium (Chrome, Edge) paints it with each option's
    // background, or where that is transparent with the select's, flattened onto white. Colors are read back from a
    // canvas, composited the same way, so any color syntax the browser computes is measured as painted.
    const measure = (theme: string) => `(() => {
      const button = document.getElementById('theme')
      for (let i = 0; i < 3 && (document.documentElement.dataset.theme ?? 'auto') !== '${theme}'; i++) button.click()
      const select = document.getElementById('project')
      const pen = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true })
      const paint = (...layers) => { pen.clearRect(0, 0, 1, 1); for (const c of layers) { pen.fillStyle = c; pen.fillRect(0, 0, 1, 1) } return [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3) }
      const lum = rgb => { const [r, g, b] = rgb.map(v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
      const contrast = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05) }
      const s = getComputedStyle(select)
      const bar = getComputedStyle(select.closest('.top')).backgroundColor
      return {
        shown: !select.closest('.picker').hidden,
        scheme: s.colorScheme,
        closed: contrast(paint('white', bar, s.color), paint('white', bar, s.backgroundColor)),
        list: Math.min(...[...select.options].map(o => { const c = getComputedStyle(o); return contrast(paint('white', c.color), paint('white', s.backgroundColor, c.backgroundColor)) })),
      }
    })()`
    const page = await openBrowser(exe)
    try {
      for (const [system, theme, looks] of [
        ['dark', 'auto', 'dark'],
        ['light', 'auto', 'light'],
        ['light', 'dark', 'dark'],
        ['dark', 'light', 'light'],
      ] as const) {
        const seen = await page.evaluate<{ shown: boolean; scheme: string; closed: number; list: number }>(url, ready, measure(theme), { scheme: system })
        const label = `system ${system}, theme ${theme}: ${JSON.stringify(seen)}`
        assert.equal(seen.shown, true, label)
        assert.equal(seen.scheme, looks, label)
        assert.ok(seen.closed >= 4.5, label)
        assert.ok(seen.list >= 4.5, label)
      }
    } finally {
      await page.close()
    }
  })

  test('the page sets every word as text: no innerHTML, outerHTML, insertAdjacentHTML or document.write', () => {
    const source = readFileSync(fileURLToPath(new URL('../src/web/app.js', import.meta.url)), 'utf8')
    for (const sink of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'new Function']) assert.ok(!source.includes(sink), sink)
  })

  test('the motion switch: off for reduced motion, turned on and off by hand, remembered per browser, and the canvases follow (T-58)', async t => {
    const exe = browserPath()
    if (!exe) return t.skip('no Edge or Chrome here: set PROJECT_PM_BROWSER to run it')
    const ref = (await resolveProject(w.repo))!
    const url = boardAddress(served.info, ref.key)
    const ready = `!!document.getElementById('board') && !document.getElementById('board').hidden`
    // What moves: the page's switch, the CSS motion (the live mark) and the canvases' loop (the field's data-fx).
    const read = `({
      motion: document.documentElement.dataset.motion,
      pressed: document.getElementById('motion').getAttribute('aria-pressed'),
      label: document.getElementById('motion').getAttribute('aria-label'),
      live: getComputedStyle(document.querySelector('.live__dot')).animationName,
      fx: document.getElementById('field').dataset.fx,
      stored: localStorage.getItem('pm-motion'),
    })`
    const click = `(() => { document.getElementById('motion').click(); return ${read} })()`
    type Seen = { motion: string; pressed: string; label: string; live: string; fx: string; stored: string | null }
    // Each evaluate opens a new tab in the same browser, so what one tab stored the next one reads.
    const page = await openBrowser(exe)
    try {
      // The system asks for less motion and nothing is chosen yet: still.
      const less = await page.evaluate<Seen>(url, ready, read, { reducedMotion: true })
      assert.deepEqual(less, { motion: 'off', pressed: 'false', label: 'Animation', live: 'none', fx: 'still', stored: null })
      // Turned on by hand, it moves even so, and says so.
      const on = await page.evaluate<Seen>(url, ready, click, { reducedMotion: true })
      assert.equal(on.motion, 'on')
      assert.equal(on.pressed, 'true')
      assert.notEqual(on.live, 'none')
      assert.equal(on.fx, 'live')
      assert.equal(on.stored, 'on')
      // Turned off, everything stops, and a new tab remembers it, whatever the system says.
      const off = await page.evaluate<Seen>(url, ready, click)
      assert.deepEqual(off, { motion: 'off', pressed: 'false', label: 'Animation', live: 'none', fx: 'still', stored: 'off' })
      const again = await page.evaluate<Seen>(url, ready, read)
      assert.deepEqual(again, off)
      // A browser that refuses to store anything still switches: the choice just is not kept.
      const refused = await page.evaluate<Seen>(url, ready, `(() => { Storage.prototype.setItem = () => { throw new Error('denied') }; return ${click} })()`)
      assert.equal(refused.motion, 'on')
      assert.equal(refused.fx, 'live')
      assert.equal(refused.stored, 'off')
    } finally {
      await page.close()
    }
  })

  test('a hidden tab draws nothing and holds its CSS motion, and carries on once in sight again (T-58 QA)', async t => {
    const exe = browserPath()
    if (!exe) return t.skip('no Edge or Chrome here: set PROJECT_PM_BROWSER to run it')
    const ref = (await resolveProject(w.repo))!
    const url = boardAddress(served.info, ref.key)
    const ready = `!!document.getElementById('board') && !document.getElementById('board').hidden`
    // The page is told it is hidden as the browser tells it (document.hidden, then visibilitychange); each canvas frame
    // starts with a clearRect on the field or the core, so those are counted.
    const watch = `(async () => {
      const sleep = ms => new Promise(ok => setTimeout(ok, ms))
      let draws = 0
      const proto = CanvasRenderingContext2D.prototype
      const clear = proto.clearRect
      proto.clearRect = function (...args) {
        if (this.canvas.id === 'field' || this.canvas.id === 'core') draws++
        return clear.apply(this, args)
      }
      const fx = () => document.getElementById('field').dataset.fx
      const css = () => getComputedStyle(document.querySelector('.live__dot')).animationPlayState
      const tell = hidden => {
        if (hidden) {
          Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
          Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
        } else {
          delete document.hidden
          delete document.visibilityState
        }
        document.dispatchEvent(new Event('visibilitychange'))
      }
      await sleep(600)
      const live = { fx: fx(), css: css(), draws }
      tell(true)
      draws = 0
      await sleep(1000)
      const hidden = { fx: fx(), css: css(), draws, mark: 'hidden' in document.documentElement.dataset }
      tell(false)
      draws = 0
      await sleep(600)
      const back = { fx: fx(), css: css(), draws, mark: 'hidden' in document.documentElement.dataset }
      return { live, hidden, back }
    })()`
    type Seen = { fx: string; css: string; draws: number; mark?: boolean }
    const page = await openBrowser(exe)
    try {
      const seen = await page.evaluate<{ live: Seen; hidden: Seen; back: Seen }>(url, ready, watch)
      assert.equal(seen.live.fx, 'live')
      assert.equal(seen.live.css, 'running')
      assert.ok(seen.live.draws > 0, `drew ${seen.live.draws} frames while in sight`)
      assert.deepEqual(seen.hidden, { fx: 'paused', css: 'paused', draws: 0, mark: true })
      assert.equal(seen.back.fx, 'live')
      assert.equal(seen.back.css, 'running')
      assert.equal(seen.back.mark, false)
      assert.ok(seen.back.draws > 0, `drew ${seen.back.draws} frames once in sight again`)
    } finally {
      await page.close()
    }
  })

  test('every word on the board reads at WCAG AA on what it sits on, in light and dark (T-58)', async t => {
    const exe = browserPath()
    if (!exe) return t.skip('no Edge or Chrome here: set PROJECT_PM_BROWSER to run it')
    // More statuses than the one waiting on you, so their plates and colors are measured too.
    await reportTool(w.ctx('claude-code:2b7e4f19-c3a8-4d65-9f12-8e0b6d3a5c71'), { status: 'waiting_ci', summary: 'Acme tax rounding: CI runs', title: 'Acme tax', commit: '8c41d2e' })
    await reportTool(w.ctx('claude-code:5f9a2c7e-6b1d-4e03-8c4f-1d2e7a9b3c85'), { status: 'waiting_release', summary: 'Acme banner merged, not pushed', title: 'Acme banner', commit: 'a3f9c21' })
    await reportTool(w.ctx('claude-code:9d3c5e1b-7a2f-4c86-b0d9-3e6f1a8c4b27'), { status: 'done', summary: 'Acme emails fixed', title: 'Acme emails' })
    await ledgerTool(w.ctx(), { action: 'add', text: 'Acme sitemap' })
    const ref = (await resolveProject(w.repo))!
    const url = boardAddress(served.info, ref.key)
    const ready = `!!document.getElementById('board') && !document.getElementById('board').hidden && document.querySelectorAll('.scard').length >= 3`
    // Each element that holds words, its text color over the backgrounds it sits on, composited from the page down
    // (as T-56's test does, through a canvas, so any color syntax is measured as painted). Large text needs 3:1.
    const measure = `(() => {
      const pen = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true })
      const paint = layers => { pen.clearRect(0, 0, 1, 1); for (const c of layers) { pen.fillStyle = c; pen.fillRect(0, 0, 1, 1) } return [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3) }
      const lum = rgb => { const [r, g, b] = rgb.map(v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
      const contrast = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05) }
      const poor = []
      let checked = 0
      for (const node of document.querySelectorAll('body *')) {
        if (!node.getClientRects().length || node.closest('[hidden], [aria-hidden="true"], .visually-hidden, .skip, option')) continue
        const own = [...node.childNodes].filter(n => n.nodeType === 3 && n.nodeValue.trim()).map(n => n.nodeValue.trim()).join(' ')
        if (!own) continue
        const chain = []
        for (let n = node; n; n = n.parentElement) chain.unshift(getComputedStyle(n).backgroundColor)
        const s = getComputedStyle(node)
        const ground = paint(['white', ...chain])
        const ratio = contrast(paint(['white', ...chain, s.color]), ground)
        const size = parseFloat(s.fontSize)
        const large = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700)
        checked++
        if (ratio < (large ? 3 : 4.5)) poor.push(node.tagName.toLowerCase() + '.' + [...node.classList].join('.') + ' "' + own.slice(0, 40) + '" ' + ratio.toFixed(2))
      }
      return { checked, poor }
    })()`
    const page = await openBrowser(exe)
    try {
      for (const scheme of ['light', 'dark'] as const) {
        for (const width of [375, 1280]) {
          const seen = await page.evaluate<{ checked: number; poor: string[] }>(url, ready, measure, { scheme, width })
          assert.ok(seen.checked > 40, `${scheme} ${width}: only ${seen.checked} texts`)
          assert.deepEqual(seen.poor, [], `${scheme} ${width}`)
        }
      }
    } finally {
      await page.close()
    }
  })
})

/**
 * T-63, the xeno console: a rune per status (shape, word and color), a sweep ring per card, a honeycomb, glyph strips
 * and one glyph stream. Acme data in a temporary home only.
 */
describe('the xeno console on the web board (T-63)', () => {
  const TAX = 'claude-code:2b7e4f19-c3a8-4d65-9f12-8e0b6d3a5c71'
  const ready = `!!document.getElementById('board') && !document.getElementById('board').hidden && document.querySelectorAll('.scard').length >= 3`
  /** A project with sessions in four statuses, served in `lang`. */
  async function scene(lang: 'en' | 'zh-TW') {
    const w = world(lang)
    const served = await serve({ port: 0, env: w.env, ctx: { run: hostWith(), cwd: w.repo } })
    await pmTool(w.ctx(), { action: 'claim' })
    await ledgerTool(w.ctx(), { action: 'add', text: 'Acme coupon field', owner: DEV })
    await reportTool(w.ctx(DEV), { status: 'waiting_user', summary: 'Acme: drop the v1 coupon columns?', title: 'Acme coupon' })
    await reportTool(w.ctx(TAX), { status: 'waiting_ci', summary: 'Acme tax rounding: CI runs', title: 'Acme tax', commit: '8c41d2e' })
    await reportTool(w.ctx('claude-code:5f9a2c7e-6b1d-4e03-8c4f-1d2e7a9b3c85'), { status: 'waiting_release', summary: 'Acme banner merged, not pushed', title: 'Acme banner', commit: 'a3f9c21' })
    await reportTool(w.ctx('claude-code:9d3c5e1b-7a2f-4c86-b0d9-3e6f1a8c4b27'), { status: 'done', summary: 'Acme emails fixed', title: 'Acme emails' })
    // The CI session works from a task list of seven, three done: its ring says 3/7.
    const actor = join(w.env.PROJECT_PM_HOME!, 'actors', `${encodeURIComponent(TAX)}.json`)
    const plan = ['c', 'c', 'c', 'p', '_', '_', '_'].map((s, i) => ({ content: `Acme step ${i + 1}`, status: s === 'c' ? 'completed' : s === 'p' ? 'in_progress' : 'pending' }))
    writeFileSync(actor, JSON.stringify({ ...JSON.parse(readFileSync(actor, 'utf8')), plan }))
    const ref = (await resolveProject(w.repo))!
    return {
      url: boardAddress(served.info, ref.key),
      ctx: w.ctx,
      done: async () => {
        await served.close()
        w.done()
      },
    }
  }

  test('the web board draws the very runes the pane does', () => {
    const source = readFileSync(fileURLToPath(new URL('../src/web/app.js', import.meta.url)), 'utf8')
    const block = /const RUNES = (\{[\s\S]*?\n {2}\})\n/.exec(source)?.[1]
    assert.ok(block, 'app.js has its RUNES')
    assert.deepEqual(new Function(`return ${block}`)(), RUNES)
  })

  test('every attention tag picks the same rune in English and in Chinese', () => {
    const source = readFileSync(fileURLToPath(new URL('../src/web/app.js', import.meta.url)), 'utf8')
    const block = /const ATTENTION_KINDS = (\[[\s\S]*?\n {2}\])\n/.exec(source)?.[1]
    assert.ok(block, 'app.js has its ATTENTION_KINDS')
    const kinds = new Function(`return ${block}`)() as [string, RegExp][]
    // The very classifier the page runs: the first pattern that matches, else open.
    const kindOf = (tag: string) => (kinds.find(([, re]) => re.test(tag)) || ['open'])[0]
    // Each board.attention line's tag, as the board writes it: "- [tag] ...", with the limit's {tag} filled in.
    const tagOf = (lang: 'en' | 'zh-TW', key: string) => {
      const tag = /^-\s*\[([^\]]+)\]/.exec(MESSAGES[lang][key as keyof (typeof MESSAGES)['en']])?.[1]
      return tag?.replace('{tag}', MESSAGES[lang]['status.limit.tag'])
    }
    const keys = Object.keys(MESSAGES.en).filter(key => key.startsWith('board.attention.') && tagOf('en', key))
    assert.ok(keys.length >= 15, `only ${keys.length} attention tags`)
    const differ = keys
      .map(key => ({ key, en: tagOf('en', key)!, zh: tagOf('zh-TW', key) ?? '' }))
      .filter(one => kindOf(one.en) !== kindOf(one.zh))
      .map(one => `${one.key}: "${one.en}" is ${kindOf(one.en)}, "${one.zh}" is ${kindOf(one.zh)}`)
    assert.deepEqual(differ, [])
  })

  test('an attention tag is not-released for PR only as a word, and a hand-over in progress takes the limit rune (T-65)', () => {
    const source = readFileSync(fileURLToPath(new URL('../src/web/app.js', import.meta.url)), 'utf8')
    const block = /const ATTENTION_KINDS = (\[[\s\S]*?\n {2}\])\n/.exec(source)?.[1]
    assert.ok(block, 'app.js has its ATTENTION_KINDS')
    const kinds = new Function(`return ${block}`)() as [string, RegExp][]
    const kindOf = (tag: string) => (kinds.find(([, re]) => re.test(tag)) || ['open'])[0]
    const tagOf = (lang: 'en' | 'zh-TW', key: string) => /^-\s*\[([^\]]+)\]/.exec(MESSAGES[lang][key as keyof (typeof MESSAGES)['en']])![1]!
    // "pr" inside a word is no PR: a future tag such as these stays on the default look.
    for (const tag of ['Agent to approve', 'In progress', 'Approval', 'Progress report']) assert.equal(kindOf(tag), 'open', tag)
    // The PR as a word, in either language, is still not released.
    for (const lang of ['en', 'zh-TW'] as const) assert.equal(kindOf(tagOf(lang, 'board.attention.pr')), 'unreleased', lang)
    // A session handing over has hit its context threshold: the limit rune. The rest stay on the default unfinished look.
    for (const lang of ['en', 'zh-TW'] as const) {
      assert.equal(kindOf(tagOf(lang, 'board.attention.handingOver')), 'limit', lang)
      for (const key of ['board.attention.handoffPending', 'board.attention.caveat', 'board.attention.unassigned']) assert.equal(kindOf(tagOf(lang, key)), 'open', `${lang} ${key}`)
    }
  })

  for (const lang of ['en', 'zh-TW'] as const) {
    test(`each card shows its status by rune, word and color, and its steps on a sweep ring, in ${lang}`, async t => {
      const exe = browserPath()
      if (!exe) return t.skip('no Edge or Chrome here: set PROJECT_PM_BROWSER to run it')
      const { url, done } = await scene(lang)
      const page = await openBrowser(exe)
      try {
        type Card = { title: string; status: string; rune: string; word: string; tone: string; label: string; ring: number; inRing: string }
        const seen = await page.evaluate<{ cards: Card[]; comb: number; track: string[]; current: string; glyphs: number }>(
          url,
          ready,
          `({
            cards: [...document.querySelectorAll('#sessions .scard')].map(card => {
              const label = card.querySelector('.scard__status .label')
              const rune = label.querySelector('.rune')
              return {
                title: card.querySelector('.scard__title').textContent,
                status: [...card.classList].find(c => c.startsWith('is-') && c !== 'is-lit').slice(3),
                rune: [...rune.classList].find(c => c.startsWith('is-')).slice(3),
                word: label.textContent,
                tone: getComputedStyle(rune).color,
                label: getComputedStyle(label).color,
                ring: card.querySelectorAll(':scope > .sweep .sweep__seg').length,
                inRing: card.querySelector('.sweep__n').textContent || card.querySelector('.sweep__n .rune').className,
              }
            }),
            comb: document.querySelectorAll('.kpi__metrics .metric').length,
            track: [...document.querySelectorAll('#items .track li')].map(li => li.textContent),
            current: document.querySelector('#items .track [aria-current="step"]')?.textContent ?? '',
            glyphs: document.querySelectorAll('[aria-hidden="true"] svg.glyphs, svg.glyphs[aria-hidden="true"]').length,
          })`,
          { scheme: 'dark' },
        )
        setLang(lang)
        assert.ok(seen.cards.length >= 3, JSON.stringify(seen))
        const statuses = new Set<string>()
        for (const card of seen.cards) {
          statuses.add(card.status)
          // The rune is the card's status, in the word's own color, and the word is the status's in this language.
          assert.equal(card.rune, card.status, JSON.stringify(card))
          assert.equal(card.tone, card.label, JSON.stringify(card))
          assert.equal(card.word, STATUS[card.status as Status].label, JSON.stringify(card))
          // A ring on every card: the CI one's seven steps with 3/7 in it; with no plan, one track arc and the rune in it.
          if (card.title === 'Acme tax') {
            assert.equal(card.ring, 7, JSON.stringify(card))
            assert.equal(card.inRing, '3/7', JSON.stringify(card))
          } else {
            assert.equal(card.ring, 1, JSON.stringify(card))
            assert.match(card.inRing, new RegExp(`\\bis-${card.status}\\b`), JSON.stringify(card))
          }
        }
        assert.ok(seen.cards.some(card => card.title === 'Acme tax'), 'the card with a plan')
        assert.ok(statuses.has('asking'), [...statuses].join())
        assert.ok(statuses.size >= 3, [...statuses].join())
        // The honeycomb's three cells; each work item's track in this language, its current step named.
        assert.equal(seen.comb, 3)
        assert.deepEqual(seen.track.slice(0, 3), lang === 'en' ? ['Build', 'QA', 'Closed'] : ['開發', '驗收', '結案'])
        assert.ok(seen.current, 'a current step')
        assert.ok(seen.glyphs >= 5, `glyph strips, all hidden from readers: ${seen.glyphs}`)
      } finally {
        await page.close()
        await done()
      }
    })
  }

  for (const lang of ['en', 'zh-TW'] as const) {
    test(`an open item whose QA passed or was skipped is ready to close, and only a done one reaches the close, in ${lang}`, async t => {
      const exe = browserPath()
      if (!exe) return t.skip('no Edge or Chrome here: set PROJECT_PM_BROWSER to run it')
      const w = world(lang)
      const served = await serve({ port: 0, env: w.env, ctx: { run: hostWith(), cwd: w.repo } })
      const page = await openBrowser(exe)
      try {
        await pmTool(w.ctx(), { action: 'claim' })
        for (const text of ['Acme coupon field', 'Acme tax rounding', 'Acme banner copy', 'Acme emails']) await ledgerTool(w.ctx(), { action: 'add', text })
        await ledgerTool(w.ctx(), { action: 'update', id: 2, qa: 'pass', qa_by: 'agent:qa1' })
        await ledgerTool(w.ctx(), { action: 'update', id: 3, qa: 'skip', qa_note: 'Acme: copy only' })
        await ledgerTool(w.ctx(), { action: 'update', id: 4, status: 'done', qa: 'pass', qa_by: 'agent:qa1' })
        const ref = (await resolveProject(w.repo))!
        type Track = { code: string; steps: string[]; current: string; label: string; title: string }
        // Done items show once "Show done and dropped" is ticked.
        const seen = await page.evaluate<Track[]>(
          boardAddress(served.info, ref.key),
          `!!document.getElementById('board') && !document.getElementById('board').hidden && document.querySelectorAll('#items .item').length >= 3`,
          `(async () => {
            const box = document.getElementById('done')
            box.checked = true
            box.dispatchEvent(new Event('change'))
            for (let i = 0; i < 100 && document.querySelectorAll('#items .item').length < 4; i++) await new Promise(ok => setTimeout(ok, 50))
            return [...document.querySelectorAll('#items .item')].map(item => {
              const track = item.querySelector('.track')
              return {
                code: item.querySelector('.item__code').textContent,
                steps: [...track.querySelectorAll('li')].map(li => li.className),
                current: track.querySelector('[aria-current="step"]')?.textContent ?? '',
                label: track.getAttribute('aria-label'),
                title: track.querySelector('li:last-child').title,
              }
            })
          })()`,
        )
        const ready = lang === 'en' ? 'ready to close' : '待結案'
        const stage = lang === 'en' ? 'Stage' : '階段'
        const closed = lang === 'en' ? 'Closed' : '結案'
        const byCode = Object.fromEntries(seen.map(one => [one.code, one]))
        assert.deepEqual(Object.keys(byCode).sort(), ['T-01', 'T-02', 'T-03', 'T-04'], JSON.stringify(seen))
        // Still in the making: Build is the current step.
        assert.deepEqual(byCode['T-01']!.steps, ['is-now', '', ''], JSON.stringify(byCode['T-01']))
        assert.equal(byCode['T-01']!.label, stage)
        // QA passed or skipped, still open: QA done, the close outlined and waiting, named ready to close, not current.
        for (const code of ['T-02', 'T-03']) {
          const one = byCode[code]!
          assert.deepEqual(one.steps, ['is-past', 'is-past', 'is-ready'], JSON.stringify(one))
          assert.equal(one.current, '', JSON.stringify(one))
          assert.equal(one.label, `${stage}: ${ready}`, JSON.stringify(one))
          assert.equal(one.title, ready, JSON.stringify(one))
        }
        // Done: every step reached, the close among them.
        assert.deepEqual(byCode['T-04']!.steps, ['is-past', 'is-past', 'is-past'], JSON.stringify(byCode['T-04']))
        assert.equal(byCode['T-04']!.current, closed)
        assert.equal(byCode['T-04']!.label, stage)
      } finally {
        await page.close()
        await served.close()
        w.done()
      }
    })
  }

  test('the new elements read at WCAG AA in light and dark, aria-hidden ones too; runes, ring arcs and track marks hold 3:1', async t => {
    const exe = browserPath()
    if (!exe) return t.skip('no Edge or Chrome here: set PROJECT_PM_BROWSER to run it')
    const { url, ctx, done } = await scene('en')
    // Two items past QA and still open, so the track shows its reached steps and the line into the ready-to-close cell.
    await ledgerTool(ctx(), { action: 'add', text: 'Acme tax rounding' })
    await ledgerTool(ctx(), { action: 'add', text: 'Acme banner copy' })
    await ledgerTool(ctx(), { action: 'update', id: 2, qa: 'pass', qa_by: 'agent:qa1' })
    await ledgerTool(ctx(), { action: 'update', id: 3, qa: 'skip', qa_note: 'Acme: copy only' })
    const measure = `(() => {
      const pen = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true })
      const paint = layers => { pen.clearRect(0, 0, 1, 1); for (const c of layers) { pen.fillStyle = c; pen.fillRect(0, 0, 1, 1) } return [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3) }
      const lum = rgb => { const [r, g, b] = rgb.map(v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
      const contrast = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05) }
      const ground = node => { const chain = []; for (let n = node; n; n = n.parentElement) chain.unshift(getComputedStyle(n).backgroundColor); return ['white', ...chain] }
      const name = node => (node.tagName || '').toLowerCase() + '.' + [...node.classList].join('.')
      const poor = []
      const seen = {}
      // Words: each of the new elements, hidden from readers or not.
      for (const [kind, selector] of Object.entries({
        count: '.sweep__n', metricFigure: '.metric dd', metricWord: '.metric dt', metricSub: '.metric__sub:not([hidden])', status: '.scard__status .label',
        track: '.track li', tag: '.att .tag', attText: '.att__text', code: '.item__code', meta: '.block__meta:not(:empty)', eyebrow: '.eyebrow',
      })) {
        for (const node of document.querySelectorAll(selector)) {
          if (!node.textContent.trim()) continue
          const s = getComputedStyle(node)
          const back = ground(node)
          const ratio = contrast(paint([...back, s.color]), paint(back))
          const size = parseFloat(s.fontSize)
          const large = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700)
          seen[kind] = (seen[kind] || 0) + 1
          if (ratio < (large ? 3 : 4.5)) poor.push(kind + ' ' + name(node) + ' "' + node.textContent.trim().slice(0, 30) + '" ' + ratio.toFixed(2))
        }
      }
      // Graphics: each rune's strokes and each done arc on what they sit on (WCAG 1.4.11, 3:1).
      for (const node of document.querySelectorAll('.rune')) {
        const back = ground(node)
        const ratio = contrast(paint([...back, getComputedStyle(node).color]), paint(back))
        seen.rune = (seen.rune || 0) + 1
        if (ratio < 3) poor.push('rune ' + name(node) + ' ' + ratio.toFixed(2))
      }
      for (const node of document.querySelectorAll('.sweep__seg.is-completed')) {
        const back = ground(node.closest('.sweep'))
        const ratio = contrast(paint([...back, getComputedStyle(node).stroke]), paint(back))
        seen.arc = (seen.arc || 0) + 1
        if (ratio < 3) poor.push('arc ' + ratio.toFixed(2))
      }
      // The track's stage marks (reached, current, ready to close) and the lit line into the ready cell, on the item they
      // sit on (1.4.11, 3:1). Steps not reached yet and the plain connectors are drawn in the rim, like the frame lines.
      for (const node of document.querySelectorAll('.track li:is(.is-past, .is-now, .is-ready) i')) {
        const back = ground(node.parentElement)
        const ratio = contrast(paint([...back, getComputedStyle(node).backgroundColor]), paint(back))
        seen.mark = (seen.mark || 0) + 1
        if (ratio < 3) poor.push('mark ' + node.parentElement.className + ' ' + ratio.toFixed(2))
      }
      for (const node of document.querySelectorAll('.track li.is-ready')) {
        const back = ground(node)
        const ratio = contrast(paint([...back, getComputedStyle(node, '::before').backgroundColor]), paint(back))
        seen.connector = (seen.connector || 0) + 1
        if (ratio < 3) poor.push('connector ' + node.className + ' ' + ratio.toFixed(2))
      }
      return { seen, poor }
    })()`
    const page = await openBrowser(exe)
    try {
      for (const scheme of ['light', 'dark'] as const) {
        for (const width of [375, 1280]) {
          const got = await page.evaluate<{ seen: Record<string, number>; poor: string[] }>(url, ready, measure, { scheme, width })
          for (const kind of ['count', 'metricFigure', 'metricWord', 'status', 'track', 'tag', 'attText', 'code', 'rune', 'arc', 'mark', 'connector']) assert.ok(got.seen[kind], `${scheme} ${width}: no ${kind} measured: ${JSON.stringify(got.seen)}`)
          assert.deepEqual(got.poor, [], `${scheme} ${width}`)
        }
      }
    } finally {
      await page.close()
      await done()
    }
  })

  test('the glyph stream moves only while the page moves, and holds while the tab is hidden or the board is calm', async t => {
    const exe = browserPath()
    if (!exe) return t.skip('no Edge or Chrome here: set PROJECT_PM_BROWSER to run it')
    const { url, done } = await scene('en')
    const stream = `getComputedStyle(document.getElementById('stream'))`
    const read = `({ name: ${stream}.animationName, state: ${stream}.animationPlayState, runes: [...document.querySelectorAll('.rune__move')].map(n => getComputedStyle(n).animationName).filter(n => n !== 'none').length })`
    const page = await openBrowser(exe)
    try {
      type Seen = { name: string; state: string; runes: number }
      // Moving: it runs, and so do the small icons.
      const moving = await page.evaluate<Seen>(url, ready, read)
      assert.equal(moving.name, 'stream')
      assert.equal(moving.state, 'running')
      assert.ok(moving.runes > 0, 'the runes of moving statuses move')
      // The system asks for less motion: it stops, the runes too.
      const less = await page.evaluate<Seen>(url, ready, read, { reducedMotion: true })
      assert.deepEqual(less, { name: 'none', state: 'running', runes: 0 })
      // The switch turned off: it stops; turned on again, it runs (and the next tab remembers the choice).
      const off = await page.evaluate<Seen>(url, ready, `(() => { document.getElementById('motion').click(); return ${read} })()`)
      assert.equal(off.name, 'none')
      assert.equal(off.runes, 0)
      const on = await page.evaluate<Seen>(url, ready, `(() => { document.getElementById('motion').click(); return ${read} })()`)
      assert.equal(on.name, 'stream')
      // The tab hidden (as the browser says it): it holds; calm: it holds, and so do the runes; stirred again: it runs.
      const held = await page.evaluate<{ hidden: string; back: string; calm: string; calmRune: string; stirred: string }>(
        url,
        ready,
        `(async () => {
          const sleep = ms => new Promise(ok => setTimeout(ok, ms))
          const state = () => ${stream}.animationPlayState
          Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
          document.dispatchEvent(new Event('visibilitychange'))
          const hidden = state()
          delete document.hidden
          document.dispatchEvent(new Event('visibilitychange'))
          const back = state()
          document.documentElement.dataset.calm = ''
          const calm = state()
          const calmRune = getComputedStyle(document.querySelector('.rune__move.is-beat')).animationPlayState
          dispatchEvent(new KeyboardEvent('keydown'))
          await sleep(50)
          return { hidden, back, calm, calmRune, stirred: state() }
        })()`,
      )
      assert.deepEqual(held, { hidden: 'paused', back: 'running', calm: 'paused', calmRune: 'paused', stirred: 'running' })
    } finally {
      await page.close()
      await done()
    }
  })
})
