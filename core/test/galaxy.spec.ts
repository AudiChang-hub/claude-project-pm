/**
 * T-73, the galaxy: the phase the core writes with the ledger, the galaxy the board JSON carries, and the web board that
 * inlines it (a real headless Edge or Chrome; without one those tests are skipped and say so). Acme data in a
 * temporary home only.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { GALAXY_CSS, GALAXY_WEB_CSS } from '../../hooks/galaxy'
import { kpiOf } from '../../hooks/sessions'
import type { Served } from '../src/http'
import { boardAddress, serve } from '../src/http'
import { resolveProject } from '../src/project'
import { mergeLegacy, paths } from '../src/store'
import { boardOf, boardTool, ledgerTool, pmTool, reportTool } from '../src/tools'
import type { CoreProject } from '../src/types'
import { browserPath, openBrowser } from './browser'
import type { World } from './helpers'
import { hostWith, world } from './helpers'

const DEV = 'claude-code:1c7e9a40-5b2d-4e8f-a316-27d0b9e4c5f1'
const TAX = 'claude-code:2b7e4f19-c3a8-4d65-9f12-8e0b6d3a5c71'
const HOSTILE = `<img src=x onerror="document.body.setAttribute('data-pwned','img')">`

describe('the galaxy\'s phase follows the ledger (T-73)', () => {
  let w: World
  beforeEach(() => {
    w = world('en')
  })
  afterEach(() => w.done())

  test('the first item opened is a big bang, the last one closed a big crunch, and nothing else moves the phase', async () => {
    await pmTool(w.ctx(), { action: 'claim' })
    const ref = (await resolveProject(w.repo))!
    const kept = () => (JSON.parse(readFileSync(paths(w.env).project(ref), 'utf8')) as CoreProject).cosmos
    // Claimed with nothing open: the singularity, since a moment not known (nothing to play).
    assert.deepEqual(kept(), { phase: 'singularity', since: 0, lastOpen: 0 })
    const before = Date.now()
    await ledgerTool(w.ctx(), { action: 'add', text: 'Acme coupon field' })
    const bang = kept()!
    assert.equal(bang.phase, 'galaxy')
    assert.ok(bang.since >= before && bang.since <= Date.now(), JSON.stringify(bang))
    assert.equal(bang.lastOpen, 1)
    // A second item, a note: the same galaxy, the same moment.
    await ledgerTool(w.ctx(), { action: 'add', text: 'Acme tax rounding' })
    await ledgerTool(w.ctx(), { action: 'update', id: 1, note: 'Acme: v2 only' })
    assert.deepEqual(kept(), bang)
    // The last one closed: the crunch, with the two that were open.
    await ledgerTool(w.ctx(), { action: 'update', id: 1, status: 'dropped' })
    assert.equal(kept()!.phase, 'galaxy')
    await ledgerTool(w.ctx(), { action: 'update', id: 2, status: 'dropped' })
    const crunch = kept()!
    assert.equal(crunch.phase, 'singularity')
    assert.ok(crunch.since >= bang.since)
    assert.equal(crunch.lastOpen, 1)
  })

  test('the two copies of a project keep the phase that began later', () => {
    const base: CoreProject = { key: 'k', name: 'acme-shop', path: '/acme-shop', pmId: null, isDismissed: false, ledger: [], nextId: 1 }
    const older = { phase: 'galaxy' as const, since: 100, lastOpen: 1 }
    const newer = { phase: 'singularity' as const, since: 200, lastOpen: 1 }
    assert.deepEqual(mergeLegacy({ ...base, cosmos: older }, { ...base, cosmos: newer }, false).cosmos, newer)
    assert.deepEqual(mergeLegacy({ ...base, cosmos: newer }, { ...base, cosmos: older }, true).cosmos, newer)
    assert.deepEqual(mergeLegacy({ ...base }, { ...base, cosmos: older }, false).cosmos, older)
    assert.equal('cosmos' in mergeLegacy({ ...base }, { ...base }, false), false)
  })
})

describe('the board JSON carries the galaxy, and keeps everything else (T-73)', () => {
  let w: World
  beforeEach(() => {
    w = world('en')
  })
  afterEach(() => w.done())

  test('the galaxy at both sizes with each body\'s card, no session id in it, and the pane\'s figures as before', async () => {
    await pmTool(w.ctx(), { action: 'claim' })
    await ledgerTool(w.ctx(), { action: 'add', text: `Acme coupon ${HOSTILE}`, owner: DEV })
    await ledgerTool(w.ctx(), { action: 'add', text: 'Acme sitemap' })
    await reportTool(w.ctx(DEV), { status: 'waiting_user', summary: 'Acme: drop the v1 coupon columns?', title: `Coupon ${HOSTILE}` })
    await reportTool(w.ctx(TAX), { status: 'waiting_ci', summary: 'Acme tax rounding: CI runs', title: 'Acme tax', commit: '8c41d2e' })
    const ref = (await resolveProject(w.repo))!
    const { json } = await boardOf(w.ctx(), ref, false)
    // Everything the board said before is still there, the pane's three figures counted as before.
    for (const key of ['project', 'attention', 'items', 'actors', 'agents', 'agentCards', 'agentsHidden', 'pane', 'progress', 'breakdown', 'boardUrl', 'revision', 'sessionsError', 'isCheckingCi', 'noPush', 'pushProblems']) assert.ok(key in json, key)
    assert.deepEqual(Object.keys(json.pane).sort(), ['kpi', 'percent', 'words'])
    assert.deepEqual(json.pane.kpi, kpiOf(json.actors.map(a => a.status), json.agents as never))
    assert.deepEqual(json.pane.kpi, { running: 0, runningAgents: 0, asking: 1, open: 1 })
    assert.equal(json.pane.percent, 0)
    // The galaxy: the phase as the file keeps it, a picture for a wide screen and one for a phone.
    const { cosmos } = json
    assert.equal(cosmos.phase, 'galaxy')
    assert.ok(cosmos.since > 0)
    assert.equal(cosmos.lastOpen, 1)
    assert.equal(cosmos.isSingular, false)
    assert.match(cosmos.wide.svg, /^<svg [^>]*viewBox="0 0 900 470" class="gx-svg"/)
    assert.match(cosmos.narrow.svg, /^<svg [^>]*viewBox="0 0 428 236" class="gx-svg"/)
    for (const svg of [cosmos.wide.svg, cosmos.narrow.svg]) {
      assert.ok(!svg.includes(DEV) && !svg.includes(TAX) && !svg.includes('1c7e9a40'), 'a session id in the picture')
      assert.ok(!/<(img|script|image|foreignObject)\b/i.test(svg), 'an element made from the data')
      assert.ok(svg.includes('tabindex="0" role="button"'), 'the bodies are buttons')
      assert.ok(svg.length < 131072)
    }
    // Each body: its kind and class in words, its card; a session's card has no id (T-43), its id is for programs.
    const types = cosmos.wide.bodies.map(b => b.type).sort()
    assert.deepEqual(types, ['beacon', 'nursery', 'pulsar', 'planet'].sort())
    const beacon = cosmos.wide.bodies.find(b => b.type === 'beacon')!
    assert.equal(beacon.ref, DEV)
    assert.equal(beacon.isSession, true)
    assert.equal(beacon.typeName, 'Beacon star')
    assert.equal(beacon.clsWord, 'Waiting on you')
    assert.equal(beacon.card.title, `Coupon ${HOSTILE}`)
    assert.equal(beacon.card.code, 'T-01')
    assert.ok(!JSON.stringify(cosmos.wide.bodies.map(b => b.card)).includes(DEV), 'an id on a card')
    const nursery = cosmos.wide.bodies.find(b => b.type === 'nursery')!
    assert.equal(nursery.card.code, 'T-02')
    assert.equal(cosmos.words.code, 'Code')
    assert.match(cosmos.alt, /^Galaxy: Beacon star · Waiting on you: Coupon/)
    // The pictures are the web board's alone: the board tool's answer to the model is as before.
    const answer = await boardTool(w.ctx(), {})
    assert.equal('cosmos' in (answer.structured ?? {}), false)
    assert.ok('pane' in (answer.structured ?? {}))
    assert.ok(!answer.text.includes('<svg'))
  })

  test('with nothing in progress the board says the singularity, and a project file without a phase reads as its ledger', async () => {
    await pmTool(w.ctx(), { action: 'claim' })
    const ref = (await resolveProject(w.repo))!
    const { json } = await boardOf(w.ctx(), ref, false)
    assert.equal(json.cosmos.isSingular, true)
    assert.equal(json.cosmos.phase, 'singularity')
    assert.equal(json.cosmos.since, 0)
    assert.deepEqual(json.cosmos.wide.bodies, [])
    assert.equal(json.cosmos.alt, 'Singularity: no work in progress')
  })
})

describe('the galaxy on the web board (T-73)', () => {
  let w: World
  let served: Served
  let url: string
  const ready = `!!document.getElementById('board') && !document.getElementById('board').hidden && !!document.querySelector('#galaxy svg .gx-body')`
  /**
   * For a probe that sets the slot's width: `slot`, `picture()`, and `redrawn(width, was)`, which waits until the board has
   * drawn that width in place of the picture `was` (T-91, T-104). Its ResizeObserver redraws in a later frame, on a slow
   * machine (the macos-15-intel runner) after any fixed sleep. draw() marks the slot narrow or not and puts a new picture
   * in, in one task, so both together say the redraw happened; up to 5 s, then it says what it lacked.
   */
  const redrawing = `
      const slot = document.getElementById('core-slot')
      const picture = () => document.querySelector('#galaxy > svg.gx-svg')
      const redrawn = async (width, was) => {
        const narrow = width !== ''
        const until = performance.now() + 5000
        while (slot.classList.contains('is-narrow') !== narrow || picture() === was) {
          if (performance.now() > until) throw new Error('waited 5000 ms for the board to redraw at width ' + JSON.stringify(width) + ' (the slot ' + (narrow ? '' : 'not ') + 'narrow, a new picture): the slot is ' + (slot.classList.contains('is-narrow') ? '' : 'not ') + 'narrow, and the picture is ' + (picture() === was ? 'the old one' : 'new'))
          await new Promise(ok => setTimeout(ok, 10))
        }
      }`
  /**
   * `ready`, which also watches the page for the big bang from its first call, before the board is drawn (T-109): the bang
   * plays for 4.2 s from the first drawing, and a slow machine may read the page only after that. `hadBang` says it plays
   * now, or played and lasted: at least 300 ms, as a reading that long after the drawing (test/browser.ts) saw.
   */
  const readyWatchingBang = `(() => {
    if (!window.bangSeen) {
      const seen = (window.bangSeen = { began: null, ended: null })
      const look = () => {
        const on = !!document.querySelector('#galaxy svg.is-bang')
        if (on && seen.began === null) seen.began = performance.now()
        if (!on && seen.began !== null && seen.ended === null) seen.ended = performance.now()
      }
      new MutationObserver(look).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] })
      look()
    }
    return ${ready}
  })()`
  const hadBang = `(window.bangSeen.began !== null && (window.bangSeen.ended === null || window.bangSeen.ended - window.bangSeen.began >= 300))`

  beforeEach(async () => {
    w = world('en')
    served = await serve({ port: 0, env: w.env, ctx: { run: hostWith(), cwd: w.repo } })
    await pmTool(w.ctx(), { action: 'claim' })
    await ledgerTool(w.ctx(), { action: 'add', text: `Acme coupon ${HOSTILE}`, owner: DEV })
    await ledgerTool(w.ctx(), { action: 'add', text: 'Acme sitemap' })
    await reportTool(w.ctx(DEV), { status: 'waiting_user', summary: 'Acme: drop the v1 coupon columns?', title: `Coupon ${HOSTILE}` })
    await reportTool(w.ctx(TAX), { status: 'waiting_ci', summary: 'Acme tax rounding: CI runs', title: 'Acme tax', commit: '8c41d2e' })
    url = boardAddress(served.info, (await resolveProject(w.repo))!.key)
  })
  afterEach(async () => {
    await served.close()
    w.done()
  })

  test('the page keeps only the galaxy\'s drawing elements: no markup from the data, and a picture that is not one is left out', () => {
    const source = readFileSync(fileURLToPath(new URL('../src/web/app.js', import.meta.url)), 'utf8')
    const tags = new Function(`return ${/const GX_TAGS = (new Set\(\[[^\]]*\]\))/.exec(source)![1]}`)() as Set<string>
    assert.deepEqual([...tags].sort(), ['circle', 'defs', 'ellipse', 'g', 'linearGradient', 'path', 'radialGradient', 'rect', 'stop', 'style', 'svg', 'text', 'title'].sort())
    const bad = new Function(`return ${/const GX_BAD = (\/.*\/i)\n/.exec(source)![1]}`)() as RegExp
    for (const value of ['javascript:alert(1)', 'url(https://x.example/a.png)', 'url( http://x)', '@import "x"', 'a\\62 c', '</style><script>']) assert.ok(bad.test(value), value)
    for (const value of ['url(#gw-halo)', 'animation:gx-spin 10s linear infinite', 'calc(-7s - var(--gx-t,0s))', 'translate(-12.5 4)']) assert.ok(!bad.test(value), value)
  })

  test('app.css has the galaxy\'s rules word for word, and the page takes each motion\'s figures only in the forms the board draws (T-73 QA)', async () => {
    const css = readFileSync(fileURLToPath(new URL('../src/web/app.css', import.meta.url)), 'utf8')
    for (const rule of [...GALAXY_CSS, ...GALAXY_WEB_CSS]) assert.ok(css.includes(rule), `app.css lacks ${rule}`)
    const source = readFileSync(fileURLToPath(new URL('../src/web/app.js', import.meta.url)), 'utf8')
    const moves = new Function(`return ${/const GX_MOVES = (new Set\(\[[^\]]*\]\))/.exec(source)![1]}`)() as Set<string>
    const delay = new Function(`return ${/const GX_DELAY = (\/.*\/)\n/.exec(source)![1]}`)() as RegExp
    // The page knows every motion app.css has, and no other.
    assert.deepEqual([...moves].sort(), GALAXY_WEB_CSS.map(rule => /^\[data-gx=([a-z0-9]+)\]/.exec(rule)?.[1]).filter(Boolean).sort())
    // Every delay the board's pictures carry is one the page takes; nothing else is.
    const { json } = await boardOf(w.ctx(), (await resolveProject(w.repo))!, false)
    for (const svg of [json.cosmos.wide.svg, json.cosmos.narrow.svg]) {
      assert.ok(!/<style|\sstyle=/.test(svg), 'an inline style in the board\'s picture')
      const delays = [...svg.matchAll(/data-gx-(?:o|at)="([^"]*)"/g)].map(m => m[1]!)
      assert.ok(delays.length > 10)
      for (const value of delays) assert.ok(delay.test(value), value)
    }
    for (const value of ['1s;color:red', 'calc(1s - var(--x))', 'var(--gx-t)', '-7s - var(--gx-t,0s)', 'url(#x)', '']) assert.ok(!delay.test(value), value)
  })

  test('each body opens its card by click or Enter, names only, Esc closes it and the focus goes back; nothing from the data runs', async t => {
    const exe = browserPath()
    if (!exe) return t.skip('no Edge or Chrome here: set PROJECT_PM_BROWSER to run it')
    const page = await openBrowser(exe)
    try {
      const seen = await page.evaluate<{ bodies: number; tip: string; card: string; held: boolean; closed: boolean; back: boolean; byKey: string; dom: string }>(
        url,
        ready,
        `(async () => {
          const sleep = ms => new Promise(ok => setTimeout(ok, ms))
          const beacon = [...document.querySelectorAll('#galaxy .gx-body')].find(n => n.querySelector('title').textContent.startsWith('Beacon star'))
          beacon.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }))
          const tip = document.getElementById('gx-tip').hidden ? '' : document.getElementById('gx-tip').textContent
          beacon.dispatchEvent(new MouseEvent('click', { bubbles: true }))
          await sleep(50)
          const card = document.getElementById('gx-card').hidden ? '' : document.getElementById('gx-card').textContent
          const held = beacon.classList.contains('is-held') && !!beacon.closest('.gx-orb, g')
          document.getElementById('gx-card').querySelector('.gx-close').focus()
          document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
          await sleep(50)
          const closed = document.getElementById('gx-card').hidden
          const back = document.activeElement === beacon
          const other = [...document.querySelectorAll('#galaxy .gx-body')].find(n => n.querySelector('title').textContent.startsWith('Pulsar'))
          other.focus()
          other.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
          await sleep(50)
          const byKey = document.getElementById('gx-card').textContent
          return { bodies: document.querySelectorAll('#galaxy .gx-body').length, tip, card, held, closed, back, byKey, dom: document.documentElement.outerHTML }
        })()`,
      )
      assert.equal(seen.bodies, 4)
      assert.match(seen.tip, /^Beacon star · Waiting on you: Coupon <img/)
      // Kind, status, title and code, last report, time; where to open it, since the board cannot.
      assert.match(seen.card, /Session · Beacon star · Waiting on you \(Waiting on you\)/)
      assert.ok(seen.card.includes(`Coupon ${HOSTILE}`), seen.card)
      assert.ok(seen.card.includes('CodeT-01'), seen.card)
      assert.ok(seen.card.includes('Last report'), seen.card)
      assert.ok(seen.card.includes("session list"), seen.card)
      assert.equal(seen.held, true)
      assert.equal(seen.closed, true)
      assert.equal(seen.back, true)
      assert.match(seen.byKey, /Pulsar · Waiting on CI/)
      // Nothing the data held became an element or ran; no session id on the page.
      assert.ok(!/<body[^>]*data-pwned/i.test(seen.dom), 'a payload ran')
      assert.ok(!/<img\b/i.test(seen.dom), 'an <img> was made from the data')
      assert.ok(!seen.dom.includes(DEV) && !seen.dom.includes(TAX), 'a full session id is on the page')
    } finally {
      await page.close()
    }
  })

  test('an item\'s name stands apart from it, by its session: pointing at the name or clicking it is as on the item (T-150)', async t => {
    const exe = browserPath()
    if (!exe) return t.skip('no Edge or Chrome here: set PROJECT_PM_BROWSER to run it')
    await ledgerTool(w.ctx(), { action: 'add', text: 'Acme rounding', owner: TAX })
    await ledgerTool(w.ctx(), { action: 'update', id: 3, qa: 'fail', qa_by: DEV, qa_note: 'rounds half down' })
    const page = await openBrowser(exe)
    try {
      const seen = await page.evaluate<{ names: string[]; tip: string; card: string; back: boolean }>(
        url,
        ready,
        `(async () => {
          const names = [...document.querySelectorAll('#galaxy .gx-tag')]
          const name = names.find(n => n.textContent.startsWith('T-03'))
          const hidden = id => document.getElementById(id).hidden
          name.querySelector('text').dispatchEvent(new PointerEvent('pointerover', { bubbles: true }))
          const tip = hidden('gx-tip') ? '' : document.getElementById('gx-tip').textContent
          name.querySelector('text').dispatchEvent(new MouseEvent('click', { bubbles: true }))
          await new Promise(ok => setTimeout(ok, 50))
          const card = hidden('gx-card') ? '' : document.getElementById('gx-card').textContent
          document.getElementById('gx-card').querySelector('.gx-close').focus()
          document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
          const at = document.activeElement
          return { names: names.map(n => n.textContent), tip, card, back: at.classList.contains('gx-body') && at.getAttribute('data-key') === name.getAttribute('data-key') }
        })()`,
      )
      assert.deepEqual([seen.names.filter(name => name.startsWith('T-03')).length, seen.back], [1, true])
      assert.match(seen.tip, /T-03 Acme rounding/)
      assert.match(seen.card, /Acme rounding/)
    } finally {
      await page.close()
    }
  })

  test('at 375px the galaxy is the pane\'s size, its card under it on the page, with no horizontal scroll', async t => {
    const exe = browserPath()
    if (!exe) return t.skip('no Edge or Chrome here: set PROJECT_PM_BROWSER to run it')
    const page = await openBrowser(exe)
    try {
      for (const scheme of ['light', 'dark'] as const) {
        const seen = await page.evaluate<{ narrow: boolean; view: string; overflow: number; left: number; right: number; width: number }>(
          url,
          ready,
          `(async () => {
            document.querySelector('#galaxy .gx-body').dispatchEvent(new MouseEvent('click', { bubbles: true }))
            await new Promise(ok => setTimeout(ok, 50))
            const r = document.getElementById('gx-card').getBoundingClientRect()
            return { narrow: document.getElementById('core-slot').classList.contains('is-narrow'), view: document.querySelector('#galaxy svg').getAttribute('viewBox'), overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, left: r.left, right: r.right, width: innerWidth }
          })()`,
          { width: 375, scheme },
        )
        assert.equal(seen.narrow, true, scheme)
        assert.equal(seen.view, '0 0 428 236')
        assert.equal(seen.overflow, 0)
        assert.ok(seen.left >= 0 && seen.right <= seen.width, JSON.stringify(seen))
      }
    } finally {
      await page.close()
    }
  })

  test('the galaxy moves while the page moves: still for reduced motion and with the switch off, its bodies where their orbits have them', async t => {
    const exe = browserPath()
    if (!exe) return t.skip('no Edge or Chrome here: set PROJECT_PM_BROWSER to run it')
    const page = await openBrowser(exe)
    const moving = `[...document.querySelectorAll('#galaxy svg *')].filter(n => getComputedStyle(n).animationName !== 'none').length`
    try {
      assert.ok((await page.evaluate<number>(url, ready, moving)) > 5)
      assert.equal(await page.evaluate<number>(url, ready, moving, { reducedMotion: true }), 0)
      const off = await page.evaluate<{ moving: number; placed: number }>(url, ready, `(() => { document.getElementById('motion').click(); return { moving: ${moving}, placed: new Set([...document.querySelectorAll('#galaxy .gx-body')].map(n => { const r = n.getBoundingClientRect(); return Math.round(r.x) + ',' + Math.round(r.y) })).size } })()`)
      assert.equal(off.moving, 0)
      // Each body still where it stands: four bodies, four places.
      assert.equal(off.placed, 4)
      // Turned on again for the next tab.
      await page.evaluate(url, ready, `document.getElementById('motion').click()`)
    } finally {
      await page.close()
    }
  })

  test('under the board\'s own CSP (no inline style) every body moves, the bang plays, and no one-shot effect or focus ring shows otherwise (T-73 QA)', async t => {
    // The page as the board serves it: its policy allows no inline style, so the galaxy cannot lean on a <style> in
    // the picture or a style attribute; what it needs is in app.css, each element's own figures set through the CSSOM.
    const csp = (await fetch(url)).headers.get('content-security-policy') ?? ''
    assert.match(csp, /(^|;)\s*style-src 'self'\s*(;|$)/)
    assert.ok(!csp.includes('unsafe-inline'), csp)
    const exe = browserPath()
    if (!exe) return t.skip('no Edge or Chrome here: set PROJECT_PM_BROWSER to run it')
    const page = await openBrowser(exe)
    const inSvg = `const svg = document.querySelector('#galaxy svg'); const runs = n => n.getAnimations().filter(a => a.playState === 'running').length`
    try {
      // The first visit plays the big bang (the first item was opened a moment ago): its flash and shock wave animate.
      const bang = await page.evaluate<{ isBang: boolean; shown: string; flash: number; shock: number }>(
        url,
        ready,
        `(() => { ${inSvg}; return { isBang: svg.classList.contains('is-bang'), shown: getComputedStyle(svg.querySelector('.gx-fx-bang')).display, flash: runs(svg.querySelector('.gx-fx-bang .gx-flash')), shock: runs(svg.querySelector('.gx-fx-bang .gx-shock')) } })()`,
      )
      assert.deepEqual({ ...bang, shown: bang.shown !== 'none' }, { isBang: true, shown: true, flash: 1, shock: 1 })
      // Then the steady galaxy: running animations, every body where its orbit has moved it a second and a half on. Each
      // body's place is read within the picture, not on the page (T-105): the board's first draw rises 10 px, on a slow
      // machine still going at the first reading, which hid a body's own move or passed for one. The slowest body, the
      // planet, moves at least 3.6 px in that time wherever it is on its orbit.
      const seen = await page.evaluate<{ isBang: boolean; anims: number; moved: number[]; fx: string[]; rings: string[]; ringOpen: string; ringOthers: string[] }>(
        url,
        ready,
        `(async () => {
          ${inSvg}
          const bodies = [...svg.querySelectorAll('.gx-body')]
          const where = () => { const at = svg.getBoundingClientRect(); return bodies.map(n => { const r = n.getBoundingClientRect(); return [r.x + r.width / 2 - at.x, r.y + r.height / 2 - at.y] }) }
          const one = where()
          await new Promise(ok => setTimeout(ok, 1500))
          const two = where()
          const anims = document.getAnimations().filter(a => a.playState === 'running' && a.effect && svg.contains(a.effect.target)).length
          const fx = [...svg.querySelectorAll('.gx-fx')].map(n => getComputedStyle(n).display)
          const rings = [...svg.querySelectorAll('.gx-ring')].map(n => getComputedStyle(n).opacity)
          // A body opened shows its own ring, and only it.
          bodies[0].dispatchEvent(new MouseEvent('click', { bubbles: true }))
          await new Promise(ok => setTimeout(ok, 50))
          return {
            isBang: svg.classList.contains('is-bang'),
            anims,
            moved: one.map((p, i) => Math.round(Math.hypot(two[i][0] - p[0], two[i][1] - p[1]) * 10) / 10),
            fx,
            rings,
            ringOpen: getComputedStyle(bodies[0].querySelector('.gx-ring')).opacity,
            ringOthers: bodies.slice(1).map(n => getComputedStyle(n.querySelector('.gx-ring')).opacity),
          }
        })()`,
      )
      assert.equal(seen.isBang, false)
      assert.ok(seen.anims > 5, JSON.stringify(seen))
      assert.equal(seen.moved.length, 4)
      for (const px of seen.moved) assert.ok(px >= 2, `a body that did not move: ${JSON.stringify(seen.moved)}`)
      assert.ok(seen.fx.length >= 1)
      assert.deepEqual(seen.fx, seen.fx.map(() => 'none'))
      assert.deepEqual(seen.rings, seen.rings.map(() => '0'))
      assert.equal(seen.ringOpen, '1')
      assert.deepEqual(seen.ringOthers, ['0', '0', '0'])
    } finally {
      await page.close()
    }
  })

  test('the big bang plays once in a browser: a reload does not play it again', async t => {
    const exe = browserPath()
    if (!exe) return t.skip('no Edge or Chrome here: set PROJECT_PM_BROWSER to run it')
    const page = await openBrowser(exe)
    // Watched from the page's start (T-109): on a slow machine the bang may be over when the page is read.
    const bang = hadBang
    try {
      // The first item was opened a moment ago (the file's phase began then): this browser has not played it yet.
      assert.equal(await page.evaluate<boolean>(url, readyWatchingBang, bang), true)
      // Each evaluate is a new tab of the same browser: what the first one stored, the next one reads.
      assert.equal(await page.evaluate<boolean>(url, readyWatchingBang, bang), false)
    } finally {
      await page.close()
    }
  })

  test('a motion the board does not draw is dropped: an unknown name, a lap or steps not in the board\'s form, and nothing from the data runs (T-76)', async t => {
    const exe = browserPath()
    if (!exe) return t.skip('no Edge or Chrome here: set PROJECT_PM_BROWSER to run it')
    // Each part: its data-gx, -d, -n and -o, as a picture from elsewhere could carry them. Only the first is the board's form.
    const parts: [string, string, string, string, string][] = [
      ['ok', 'spin', '2s', '16', '0s'],
      ['name-unknown', 'evil', '2s', '16', '0s'],
      ['name-case', 'SPIN', '2s', '16', '0s'],
      ['name-space', 'spin ', '2s', '16', '0s'],
      ['name-two', 'spin;ping', '2s', '16', '0s'],
      ['name-proto', '__proto__', '2s', '16', '0s'],
      ['name-empty', '', '2s', '16', '0s'],
      ['d-rule', 'spin', '2s;animation:gx-ping 1s infinite', '16', '0s'],
      ['d-unitless', 'spin', '2', '16', '0s'],
      ['d-other-unit', 'spin', '2000ms', '16', '0s'],
      ['d-negative', 'spin', '-2s', '16', '0s'],
      ['d-var', 'spin', 'var(--gx-t)', '16', '0s'],
      ['d-calc', 'spin', 'calc(2s)', '16', '0s'],
      ['d-exponent', 'spin', '1e3s', '16', '0s'],
      ['d-newline', 'spin', '2s&#10;', '16', '0s'],
      ['d-empty', 'spin', '', '16', '0s'],
      ['n-zero', 'spin', '2s', '0', '0s'],
      ['n-negative', 'spin', '2s', '-4', '0s'],
      ['n-fraction', 'spin', '2s', '1.5', '0s'],
      ['n-exponent', 'spin', '2s', '1e3', '0s'],
      ['n-paren', 'spin', '2s', '16)', '0s'],
      ['n-rule', 'spin', '2s', '16;color:red', '0s'],
      ['n-big', 'spin', '2s', '1234567', '0s'],
      ['n-empty', 'spin', '2s', '', '0s'],
      ['o-rule', 'spin', '2s', '16', '0s;color:red'],
    ]
    const PWN = `document.body.setAttribute('data-pwned','gx')`
    const g = ([id, gx, d, n, o]: (typeof parts)[number]) => `<g id="gx-probe-${id}" data-gx="${gx}" data-gx-d="${d}" data-gx-n="${n}" data-gx-o="${o}" onload="${PWN}" onanimationstart="${PWN}"><circle r="4" fill="#fff"/></g>`
    // Without its data-gx-n and -o: a lap alone is no motion either.
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 470" class="gx-svg" onload="${PWN}">${parts.map(g).join('')}<g id="gx-probe-d-only" data-gx="spin" data-gx-d="2s"><circle r="4"/></g><text x="10" y="10">&lt;img src=x onerror="${PWN}"&gt;</text></svg>`
    const page = await openBrowser(exe)
    try {
      const seen = await page.evaluate<{ drawn: boolean; parts: Record<string, { gx: string | null; vars: string; animation: string; running: number }>; pwned: string | null; handlers: number; made: number; text: string }>(
        url,
        ready,
        `(async () => {
          // The board's next answer carries this picture at both sizes (the page asks again every 5 s).
          const svg = ${JSON.stringify(svg)}
          const real = window.fetch
          window.fetch = async (input, init) => {
            if (!String(input).startsWith('/api/board')) return real(input, init)
            const headers = { ...(init && init.headers) }
            delete headers['If-None-Match']
            const data = await (await real(input, { ...init, headers })).json()
            data.cosmos = { ...data.cosmos, wide: { svg, bodies: [] }, narrow: { svg, bodies: [] } }
            return new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json', ETag: '"probe"' } })
          }
          for (let i = 0; i < 100 && !document.getElementById('gx-probe-ok'); i++) await new Promise(ok => setTimeout(ok, 100))
          await new Promise(ok => setTimeout(ok, 300))
          window.fetch = real
          const parts = {}
          for (const node of document.querySelectorAll('#galaxy [id^="gx-probe-"]')) {
            parts[node.id.slice('gx-probe-'.length)] = {
              gx: node.getAttribute('data-gx'),
              vars: ['d', 'n', 'o'].map(name => node.style.getPropertyValue('--gx-' + name)).join('|'),
              animation: getComputedStyle(node).animationName,
              running: node.getAnimations().length,
            }
          }
          const box = document.getElementById('galaxy')
          return {
            drawn: !!document.getElementById('gx-probe-ok'),
            parts,
            pwned: document.body.getAttribute('data-pwned'),
            handlers: [...box.querySelectorAll('*')].filter(n => [...n.attributes].some(a => /^on/i.test(a.name))).length,
            made: box.querySelectorAll('img, script, foreignObject, image, a, iframe').length,
            text: box.querySelector('svg text').textContent,
          }
        })()`,
      )
      assert.equal(seen.drawn, true, 'the probe picture was not drawn')
      // The board's form moves, its figures set as the variables the rules read.
      assert.deepEqual(seen.parts.ok, { gx: 'spin', vars: '2s|16|0s', animation: 'gx-spin', running: 1 })
      // Everything else stands still: its data-gx taken off, no variable set, no animation.
      const dropped = [...parts.slice(1).map(p => p[0]), 'd-only']
      assert.deepEqual(Object.keys(seen.parts).sort(), ['ok', ...dropped].sort())
      for (const id of dropped) assert.deepEqual(seen.parts[id], { gx: null, vars: '||', animation: 'none', running: 0 }, id)
      // Nothing from the data ran or became an element; its words are text.
      assert.equal(seen.pwned, null)
      assert.equal(seen.handlers, 0)
      assert.equal(seen.made, 0)
      assert.equal(seen.text, `<img src=x onerror="${PWN}">`)
    } finally {
      await page.close()
    }
  })

  test('the orbits change frame on the same steps as every other motion, whatever the clock says when it is drawn (T-76)', async t => {
    const exe = browserPath()
    if (!exe) return t.skip('no Edge or Chrome here: set PROJECT_PM_BROWSER to run it')
    // The board's clock (--gx-t) is set when a picture is drawn; the orbits' delays count from it and the other motions'
    // do not. Drawn again at moments a twelfth, an eighth or a sixth of a second past the whole second, every moving
    // part must still change frame on one grid: 8 times a second, 6 once the picture is dense (more than 12 bodies).
    // Each size is read once the board has drawn it (T-109): read before that, the old picture passed for the new one.
    const probe = `(async () => {
      ${redrawing}
      const real = Date.now
      const wait = () => new Promise(ok => setTimeout(ok, 200))
      const mod = (a, b) => ((a % b) + b) % b
      const out = []
      try {
        for (const ms of [0, 83, 125, 167, 250, 333, 417, 500, 583, 750, 917]) {
          Date.now = () => 1800000000000 + ms
          // Narrow, then wide again: each size is drawn anew, with the clock read then.
          for (const width of ['400px', '']) {
            const was = picture()
            slot.style.width = width
            await wait()
            await redrawn(width, was)
            const svg = document.querySelector('#galaxy svg')
            const anims = svg.getAnimations({ subtree: true }).filter(a => a.playState === 'running' && a.effect.target.hasAttribute('data-gx'))
            const fps = Math.round(Math.max(...anims.map(a => { const s = getComputedStyle(a.effect.target); return parseInt(/steps\\((\\d+)/.exec(s.animationTimingFunction)[1], 10) / parseFloat(s.animationDuration) })))
            const grid = 1000 / fps
            // When each part changes frame, on the page's timeline: its start, less its delay, every step of its lap.
            const instants = []
            const phases = new Set()
            for (const a of anims) {
              const s = getComputedStyle(a.effect.target)
              const step = (parseFloat(s.animationDuration) * 1000) / parseInt(/steps\\((\\d+)/.exec(s.animationTimingFunction)[1], 10)
              const first = mod(a.startTime - a.effect.getTiming().delay, step)
              phases.add(Math.round(mod(first, grid)) % Math.round(grid))
              for (let at = first; at < 1000; at += step) instants.push(at)
            }
            // The moments in a second the picture changes (any part), those under 4 ms apart counted once (one paint:
            // a screen frame is 16.7 ms).
            instants.sort((a, b) => a - b)
            const perSecond = instants.filter((at, i) => (i ? at - instants[i - 1] : at + 1000 - instants[instants.length - 1]) > 4).length || (instants.length ? 1 : 0)
            out.push({ ms, size: slot.classList.contains('is-narrow') ? 'narrow' : 'wide', clock: document.getElementById('galaxy').style.getPropertyValue('--gx-t'), fps, parts: anims.length, orbits: anims.filter(a => a.effect.target.classList.contains('gx-orb')).length, phases: [...phases], perSecond })
          }
        }
      } finally {
        Date.now = real
        slot.style.width = ''
      }
      return out
    })()`
    type Seen = { ms: number; size: string; clock: string; fps: number; parts: number; orbits: number; phases: number[]; perSecond: number }[]
    const check = (seen: Seen, grids: Record<string, number>) => {
      assert.equal(seen.length, 22)
      for (const one of seen) {
        const at = JSON.stringify(one)
        const fps = grids[one.size]!
        assert.equal(one.fps, fps, at)
        assert.ok(one.orbits > 0 && one.parts > one.orbits, at)
        // One phase for all on the grid, within 4 ms (well inside one screen frame): laps and delays are said to the
        // millisecond, so on the grid of 6 a lap such as 1.667 s steps a few hundredths of a millisecond off it each time.
        const grid = Math.round(1000 / fps)
        assert.ok(one.phases.every(p => one.phases.every(q => Math.min(Math.abs(p - q), grid - Math.abs(p - q)) <= 4)), at)
        assert.equal(one.perSecond, fps, at)
      }
    }
    const page = await openBrowser(exe)
    try {
      check(await page.evaluate<Seen>(url, ready, probe), { narrow: 8, wide: 8 })
      // Thirteen sessions more: the wide picture is dense (more than 12 bodies); the narrow one folds them into a cluster.
      for (let i = 0; i < 13; i++) await reportTool(w.ctx(`claude-code:3c5d7e9f-0a1b-4c2d-8e3f-${String(i).padStart(12, '0')}`), { status: 'in_progress', summary: `Acme step ${i}`, title: `Acme part ${i}` })
      check(await page.evaluate<Seen>(url, ready, probe), { narrow: 8, wide: 6 })
    } finally {
      await page.close()
    }
  })

  test('an hour on, every part of the galaxy and of its history still changes frame on the one grid (T-83)', async t => {
    const exe = browserPath()
    if (!exe) return t.skip('no Edge or Chrome here: set PROJECT_PM_BROWSER to run it')
    // Each part changes frame where the page's timeline meets its start (less its delay) plus a whole number of steps of
    // its lap. Now and an hour from now, those frames must fall on one grid for every part, the galaxy's and its
    // history's (the layers under it and the timeline): a lap said a fraction of a millisecond long would carry its part
    // further off the grid every lap. Each size is read once the board has drawn it (T-109).
    const probe = `(async () => {
      ${redrawing}
      const wait = () => new Promise(ok => setTimeout(ok, 300))
      const mod = (a, b) => ((a % b) + b) % b
      const out = []
      try {
        for (const width of ['400px', '']) {
          const was = picture()
          slot.style.width = width
          await wait()
          await redrawn(width, was)
          const galaxy = document.querySelector('#galaxy > svg.gx-svg')
          const roots = [galaxy, ...document.querySelectorAll('#galaxy > svg.mx-under, #mx-line svg')]
          const anims = roots.flatMap(r => r.getAnimations({ subtree: true })).filter(a => a.playState === 'running')
          const figures = a => {
            const s = getComputedStyle(a.effect.target)
            const n = parseInt(/steps\\((\\d+)/.exec(s.animationTimingFunction)[1], 10)
            return { lap: parseFloat(s.animationDuration) * 1000, n }
          }
          const fps = Math.round(Math.max(...anims.filter(a => a.effect.target.hasAttribute('data-gx')).map(a => { const f = figures(a); return (f.n * 1000) / f.lap })))
          const grid = 1000 / fps
          const now = document.timeline.currentTime
          // Where on the grid each part's next frame change falls, at a moment and an hour after it.
          const phasesAt = at => anims.map(a => {
            const { lap, n } = figures(a)
            const step = lap / n
            const start = a.startTime + a.effect.getTiming().delay
            return mod(start + Math.ceil((at - start) / step) * step, grid)
          })
          const spread = phases => Math.max(...phases.map(p => Math.max(...phases.map(q => { const d = mod(p - q, grid); return Math.min(d, grid - d) }))))
          out.push({ size: slot.classList.contains('is-narrow') ? 'narrow' : 'wide', fps, parts: anims.length, history: anims.filter(a => !galaxy.contains(a.effect.target)).length, now: spread(phasesAt(now)), hour: spread(phasesAt(now + 3600000)), laps: [...new Set(anims.map(a => getComputedStyle(a.effect.target).animationDuration))].sort() })
        }
      } finally {
        slot.style.width = ''
      }
      return out
    })()`
    type Seen = { size: string; fps: number; parts: number; history: number; now: number; hour: number; laps: string[] }[]
    const check = (seen: Seen, grids: Record<string, number>) => {
      assert.equal(seen.length, 2)
      for (const one of seen) {
        const at = JSON.stringify(one)
        assert.equal(one.fps, grids[one.size], at)
        assert.ok(one.history > 0 && one.parts > one.history, at)
        // Within 4 ms of each other, now and an hour on (a screen frame is 16.7 ms).
        assert.ok(one.now <= 4, at)
        assert.ok(one.hour <= 4, at)
      }
    }
    const page = await openBrowser(exe)
    try {
      check(await page.evaluate<Seen>(url, ready, probe), { narrow: 8, wide: 8 })
      // Dense (more than 12 bodies), the wide picture steps 6 times a second.
      for (let i = 0; i < 13; i++) await reportTool(w.ctx(`claude-code:3c5d7e9f-0a1b-4c2d-8e3f-${String(i).padStart(12, '0')}`), { status: 'in_progress', summary: `Acme step ${i}`, title: `Acme part ${i}` })
      check(await page.evaluate<Seen>(url, ready, probe), { narrow: 8, wide: 6 })
    } finally {
      await page.close()
    }
  })

  test('drawn again at any moment, an orbit carries on where it was, within a step of the grid (T-83)', async t => {
    const exe = browserPath()
    if (!exe) return t.skip('no Edge or Chrome here: set PROJECT_PM_BROWSER to run it')
    // The picture is drawn again (here, at another size and back) at moments the wall clock is on, a fifth or three fifths
    // of a second past, the half second. Each orbit's place in its lap, read off the page's timeline (its start and
    // delay), must be the same after each drawing as before it, to within one step of the grid (8 a second, 6 dense).
    // Each size is also waited for until the board has drawn it (T-104): on a slow machine the redraw came after the fixed
    // sleep, so the narrow picture, with fewer orbits, was read as the wide one. The orbits run from the task that draws
    // them.
    const probe = `(async () => {
      ${redrawing}
      const mod = (a, b) => ((a % b) + b) % b
      const sleep = ms => new Promise(ok => setTimeout(ok, ms))
      const orbits = () => document.querySelector('#galaxy > svg.gx-svg').getAnimations({ subtree: true }).filter(a => a.playState === 'running' && /gx-orb/.test(a.effect.target.getAttribute('class') || ''))
      // Where each orbit's lap begins on the page's timeline, and how long the lap is.
      const laps = () => orbits().map(a => ({ start: a.startTime + a.effect.getTiming().delay, lap: parseFloat(getComputedStyle(a.effect.target).animationDuration) * 1000 }))
      const out = []
      try {
        let before = null
        for (const past of [0, 200, 300, 0, 200]) {
          const wide = picture()
          slot.style.width = '400px'
          await sleep(150)
          await redrawn('400px', wide)
          const narrow = picture()
          // Back to the wide picture, drawn anew, when the clock is \`past\` ms after a half second.
          await sleep(mod(past - (Date.now() % 500), 500))
          slot.style.width = ''
          await sleep(200)
          await redrawn('', narrow)
          const after = laps()
          const fps = Math.round(Math.max(...orbits().map(a => { const s = getComputedStyle(a.effect.target); return parseInt(/steps\\((\\d+)/.exec(s.animationTimingFunction)[1], 10) / parseFloat(s.animationDuration) })))
          if (before) {
            const jumps = after.map((o, i) => { const d = mod(o.start - before[i].start, o.lap); return Math.min(d, o.lap - d) })
            out.push({ past, fps, orbits: after.length, same: before.length === after.length && after.every((o, i) => o.lap === before[i].lap), jump: Math.max(...jumps) })
          }
          before = after
        }
      } finally {
        slot.style.width = ''
      }
      return out
    })()`
    type Seen = { past: number; fps: number; orbits: number; same: boolean; jump: number }[]
    const check = (seen: Seen, fps: number) => {
      assert.equal(seen.length, 4)
      for (const one of seen) {
        const at = JSON.stringify(one)
        assert.equal(one.fps, fps, at)
        assert.ok(one.orbits > 0 && one.same, at)
        // Less than one step of the grid: 125 ms at 8 a second, 167 ms at 6.
        assert.ok(one.jump < 1000 / fps, at)
      }
    }
    const page = await openBrowser(exe)
    try {
      check(await page.evaluate<Seen>(url, ready, probe), 8)
      for (let i = 0; i < 13; i++) await reportTool(w.ctx(`claude-code:3c5d7e9f-0a1b-4c2d-8e3f-${String(i).padStart(12, '0')}`), { status: 'in_progress', summary: `Acme step ${i}`, title: `Acme part ${i}` })
      check(await page.evaluate<Seen>(url, ready, probe), 6)
    } finally {
      await page.close()
    }
  })

  test('each drawing starts every motion of the galaxy and its history at once, at the moment its clock says (T-87)', async t => {
    const exe = browserPath()
    if (!exe) return t.skip('no Edge or Chrome here: set PROJECT_PM_BROWSER to run it')
    // Left to the browser, new motions start at a later frame or when its compositor says, not always all in the same
    // one: on a slow machine hundreds of milliseconds after the clock (--gx-t) was read, so an orbit drawn again jumped
    // and parts stepped on two phases. Drawn again (another size and back), every part is already started, all at one
    // moment, and that moment on the wall clock is the clock's, within a screen frame.
    // Each size is read once the board has drawn it (T-91).
    const probe = `(async () => {
      ${redrawing}
      const out = []
      try {
        for (const width of ['400px', '', '400px', '']) {
          const was = picture()
          slot.style.width = width
          await redrawn(width, was)
          const roots = [document.querySelector('#galaxy > svg.gx-svg'), ...document.querySelectorAll('#galaxy > svg.mx-under, #mx-line svg')]
          const anims = roots.flatMap(r => r.getAnimations({ subtree: true })).filter(a => a.playState === 'running')
          const starts = [...new Set(anims.map(a => a.startTime))]
          const clock = parseFloat(document.getElementById('galaxy').style.getPropertyValue('--gx-t')) * 1000
          const off = starts[0] === null ? null : ((((performance.timeOrigin + starts[0]) % 25200000) - clock + 37800000) % 25200000) - 12600000
          out.push({ size: slot.classList.contains('is-narrow') ? 'narrow' : 'wide', parts: anims.length, history: anims.filter(a => !roots[0].contains(a.effect.target)).length, pending: anims.filter(a => a.pending).length, starts: starts.length, off: off === null ? null : Math.round(off) })
        }
      } finally {
        slot.style.width = ''
      }
      return out
    })()`
    type Seen = { size: string; parts: number; history: number; pending: number; starts: number; off: number | null }[]
    const page = await openBrowser(exe)
    try {
      const seen = await page.evaluate<Seen>(url, ready, probe)
      assert.deepEqual(seen.map(one => one.size), ['narrow', 'wide', 'narrow', 'wide'])
      for (const one of seen) {
        const at = JSON.stringify(one)
        assert.ok(one.history > 0 && one.parts > one.history, at)
        assert.equal(one.pending, 0, at)
        assert.equal(one.starts, 1, at)
        assert.ok(one.off !== null && Math.abs(one.off) <= 16, at)
      }
    } finally {
      await page.close()
    }
  })

  /**
   * The page's steady motions (every part of the galaxy and its history that loops) as the T-87 tests read them: how
   * many, how many are the history's, how many pending, how many start times, and how far the first one is from the
   * clock (--gx-t), on the wall clock. A one-shot (the bang's, the crunch's) is not one of them.
   */
  const steadyMotions = `() => {
    const roots = [document.querySelector('#galaxy > svg.gx-svg'), ...document.querySelectorAll('#galaxy > svg.mx-under, #mx-line svg')]
    const anims = roots.flatMap(r => r.getAnimations({ subtree: true })).filter(a => a.playState === 'running' && a.effect.getTiming().iterations === Infinity)
    const starts = [...new Set(anims.map(a => a.startTime))]
    const clock = parseFloat(document.getElementById('galaxy').style.getPropertyValue('--gx-t')) * 1000
    const off = starts[0] === null || starts[0] === undefined ? null : ((((performance.timeOrigin + starts[0]) % 25200000) - clock + 37800000) % 25200000) - 12600000
    return { parts: anims.length, history: anims.filter(a => !roots[0].contains(a.effect.target)).length, pending: anims.filter(a => a.pending).length, starts: starts.length, off: off === null ? null : Math.round(off) }
  }`
  type Steady = { parts: number; history: number; pending: number; starts: number; off: number | null }
  const onClock = (one: Steady, at: string) => {
    assert.ok(one.history > 0 && one.parts > one.history, at)
    assert.equal(one.pending, 0, at)
    assert.equal(one.starts, 1, at)
    assert.ok(one.off !== null && Math.abs(one.off) <= 16, at)
  }

  test('the motion switch turned off and on again: every motion starts again on the clock, none pending, all at one moment (T-87)', async t => {
    const exe = browserPath()
    if (!exe) return t.skip('no Edge or Chrome here: set PROJECT_PM_BROWSER to run it')
    // With the switch off the page has no animation; turned on, the browser makes them anew. Left to it, they would
    // start at a frame of its choosing, off the clock the picture was drawn with.
    const probe = `(async () => {
      const steady = ${steadyMotions}
      const sleep = ms => new Promise(ok => setTimeout(ok, ms))
      const button = document.getElementById('motion')
      const out = []
      for (let i = 0; i < 3; i++) {
        button.click()
        await sleep(150)
        const still = document.querySelector('#galaxy svg').getAnimations({ subtree: true }).length
        button.click()
        await sleep(50)
        out.push({ still, pressed: button.getAttribute('aria-pressed'), ...steady() })
      }
      return out
    })()`
    const page = await openBrowser(exe)
    try {
      const seen = await page.evaluate<(Steady & { still: number; pressed: string })[]>(url, ready, probe)
      assert.equal(seen.length, 3)
      for (const one of seen) {
        const at = JSON.stringify(one)
        assert.equal(one.still, 0, at)
        assert.equal(one.pressed, 'true', at)
        onClock(one, at)
      }
    } finally {
      await page.close()
    }
  })

  test('the big bang over: every motion runs on the clock, none pending, all at one moment (T-87)', async t => {
    const exe = browserPath()
    if (!exe) return t.skip('no Edge or Chrome here: set PROJECT_PM_BROWSER to run it')
    // The first visit plays the bang (the first item was opened a moment ago); when it ends, what it replaced runs again.
    // It may be over already when a slow machine gets here: the page is watched for it from its start (T-109).
    const probe = `(async () => {
      const steady = ${steadyMotions}
      const sleep = ms => new Promise(ok => setTimeout(ok, ms))
      const svg = document.querySelector('#galaxy > svg.gx-svg')
      const wasBang = ${hadBang}
      for (let i = 0; i < 100 && svg.classList.contains('is-bang'); i++) await sleep(100)
      const ended = !svg.classList.contains('is-bang') && svg.isConnected
      await sleep(50)
      return { wasBang, ended, ...steady() }
    })()`
    const page = await openBrowser(exe)
    try {
      const seen = await page.evaluate<Steady & { wasBang: boolean; ended: boolean }>(url, readyWatchingBang, probe)
      const at = JSON.stringify(seen)
      assert.equal(seen.wasBang, true, at)
      assert.equal(seen.ended, true, at)
      onClock(seen, at)
    } finally {
      await page.close()
    }
  })
})
