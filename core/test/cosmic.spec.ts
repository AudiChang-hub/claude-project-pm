/**
 * T-80, the cosmic timeline: the releases the core reads from git and keeps in the project file, the history the board
 * JSON carries (the same the pane draws from that file), and the web board that shows it (a real headless Edge or
 * Chrome under the board's own CSP; without one those tests are skipped and say so). Acme data in a temporary home only.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { COSMIC_WEB_CSS, cosmicOf, readoutsOf, releasesOf, timelinePicture, timelineSvg } from '../../hooks/cosmic'
import type { Run } from '../src/host'
import type { Served } from '../src/http'
import { boardAddress, serve } from '../src/http'
import { resolveProject } from '../src/project'
import { gitReleases, keptReleases } from '../src/releases'
import { loadProject } from '../src/store'
import { boardOf, ledgerTool, pmTool, reportTool } from '../src/tools'
import { browserPath, openBrowser } from './browser'
import type { World } from './helpers'
import { git, hostWith, world } from './helpers'

const DEV = 'claude-code:1c7e9a40-5b2d-4e8f-a316-27d0b9e4c5f1'
const DAY = 86_400_000

describe('the releases are the git tags vX.Y.Z reachable from HEAD, kept in the project file (T-80)', () => {
  let w: World
  beforeEach(() => {
    w = world('en')
  })
  afterEach(() => w.done())

  test('annotated and lightweight tags count, other names and tags off HEAD do not, oldest first with their dates', async () => {
    w.commit('a.txt', 'a', 'Acme first')
    // A lightweight tag: its commit's date; an annotated one: its own (the committer date git writes it with).
    const env = (iso: string) => ({ ...process.env, GIT_COMMITTER_DATE: iso, GIT_AUTHOR_DATE: iso })
    const { execFileSync } = await import('node:child_process')
    const run = (iso: string, ...args: string[]) => execFileSync('git', args, { cwd: w.repo, env: env(iso), windowsHide: true })
    run('2026-01-02T00:00:00Z', 'commit', '-q', '--allow-empty', '-m', 'Acme v0.1')
    run('2026-01-02T00:00:00Z', 'tag', 'v0.1.0')
    run('2026-02-03T00:00:00Z', 'commit', '-q', '--allow-empty', '-m', 'Acme v0.2')
    run('2026-02-04T00:00:00Z', '-c', 'tag.gpgsign=false', 'tag', '-a', '-m', 'Acme 0.2', 'v0.2.0')
    run('2026-02-05T00:00:00Z', 'tag', 'nightly')
    run('2026-02-05T00:00:00Z', 'tag', 'v0.3.0-rc.1')
    // A tag on a branch HEAD does not hold is not this project's release.
    run('2026-02-06T00:00:00Z', 'checkout', '-q', '-b', 'side')
    run('2026-02-06T00:00:00Z', 'commit', '-q', '--allow-empty', '-m', 'Acme side')
    run('2026-02-06T00:00:00Z', 'tag', 'v9.0.0')
    run('2026-02-06T00:00:00Z', 'checkout', '-q', 'main')
    const ref = (await resolveProject(w.repo))!
    const found = await gitReleases(w.ctx(), ref)
    assert.deepEqual(found, [
      { tag: 'v0.1.0', at: Date.parse('2026-01-02T00:00:00Z') },
      { tag: 'v0.2.0', at: Date.parse('2026-02-04T00:00:00Z') },
    ])
  })

  test('a change is written as upkeep (no new revision), the same list is not written again, and a git that cannot answer keeps the list quietly', async () => {
    await pmTool(w.ctx(), { action: 'claim' })
    await ledgerTool(w.ctx(), { action: 'add', text: 'Acme coupon' })
    const ref = (await resolveProject(w.repo))!
    const before = await loadProject(ref, w.env)
    // No tag yet: none kept, nothing written (R = 0).
    assert.deepEqual(await keptReleases(w.ctx(), ref, before), [])
    assert.equal((await loadProject(ref, w.env)).releases, undefined)
    git(w.repo, 'tag', 'v1.0.0')
    const now = await keptReleases(w.ctx(), ref, await loadProject(ref, w.env))
    assert.deepEqual(now.map(r => r.tag), ['v1.0.0'])
    const after = await loadProject(ref, w.env)
    assert.deepEqual(after.releases, now)
    assert.equal(after.revision, before.revision)
    assert.deepEqual(after.cosmos, before.cosmos)
    // git gone: what the file holds stands, and nothing fails.
    const noGit = w.ctx(undefined, { run: async () => null })
    assert.deepEqual(await keptReleases(noGit, ref, after), now)
    assert.deepEqual((await loadProject(ref, w.env)).releases, now)
    // Outside git altogether (no tags, no file): R = 0.
    assert.deepEqual(await keptReleases(noGit, ref, { ...after, releases: undefined }), [])
  })

  test('a board loaded again with nothing changed asks git nothing; a new tag or a new HEAD is read again (T-80 QA)', async () => {
    await pmTool(w.ctx(), { action: 'claim' })
    await ledgerTool(w.ctx(), { action: 'add', text: 'Acme coupon' })
    const ref = (await resolveProject(w.repo))!
    let asked = 0
    const host = hostWith()
    const run: Run = async (argv, cwd, ms) => {
      if (argv[0] === 'git' && argv[1] === 'for-each-ref') asked++
      return host(argv, cwd, ms)
    }
    const ctx = w.ctx(undefined, { run })
    const tags = async () => (await keptReleases(ctx, ref, await loadProject(ref, w.env))).map(r => r.tag)
    git(w.repo, 'tag', 'v0.1.0')
    assert.deepEqual(await tags(), ['v0.1.0'])
    assert.equal(asked, 1)
    // Nothing changed: the board (every 5 s while it is open) asks git nothing more.
    assert.deepEqual(await tags(), ['v0.1.0'])
    await boardOf(ctx, ref, false)
    await boardOf(ctx, ref, false)
    assert.equal(asked, 1)
    // A new tag is read.
    git(w.repo, 'tag', 'v0.2.0')
    assert.deepEqual(await tags(), ['v0.1.0', 'v0.2.0'])
    assert.equal(asked, 2)
    assert.deepEqual(await tags(), ['v0.1.0', 'v0.2.0'])
    assert.equal(asked, 2)
    // A new HEAD is read too (a tag reachable from it or not), and so is a branch checked out.
    w.commit('b.txt', 'b', 'Acme second')
    await tags()
    assert.equal(asked, 3)
    git(w.repo, 'checkout', '-q', '-b', 'side')
    await tags()
    assert.equal(asked, 4)
    await tags()
    assert.equal(asked, 4)
  })

  test('a list read from a file keeps only releases of the form vX.Y.Z with a date', () => {
    assert.deepEqual(releasesOf([{ tag: 'v1.2.0', at: 20 }, { tag: 'v1.1.0', at: 10 }, { tag: 'nightly', at: 5 }, { tag: 'v2.0.0' }, null, 'v3.0.0', { tag: 'v1.3.0', at: 'x' }]), [
      { tag: 'v1.1.0', at: 10 },
      { tag: 'v1.2.0', at: 20 },
    ])
    assert.deepEqual(releasesOf(undefined), [])
    assert.deepEqual(releasesOf({ tag: 'v1.0.0', at: 1 }), [])
  })
})

describe('the board JSON carries the history the pane draws from the same project file (T-80)', () => {
  let w: World
  beforeEach(() => {
    w = world('en')
  })
  afterEach(() => w.done())

  test('releases, readouts and the timelines: the board\'s figures are the ones the project file gives the pane', async () => {
    await pmTool(w.ctx(), { action: 'claim' })
    for (const text of ['Acme coupon', 'Acme tax', 'Acme search']) await ledgerTool(w.ctx(), { action: 'add', text })
    w.advance(3 * DAY)
    await ledgerTool(w.ctx(), { action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'agent:qa1' })
    git(w.repo, 'tag', 'v0.1.0')
    const ref = (await resolveProject(w.repo))!
    const { json } = await boardOf(w.ctx(), ref, false)
    const file = await loadProject(ref, w.env)
    assert.equal(file.releases?.length, 1)
    const pane = cosmicOf(file.ledger, releasesOf(file.releases), w.ctx().now())
    assert.deepEqual(json.cosmos.history.readouts, readoutsOf(pane))
    assert.equal(pane.R, 1)
    assert.equal(pane.D, 1)
    assert.match(json.cosmos.history.releases, /^1 release · latest v0\.1\.0$/)
    for (const svg of [json.cosmos.history.wide, json.cosmos.history.narrow, json.cosmos.history.backWide, json.cosmos.history.backNarrow, json.cosmos.wide.svg, json.cosmos.narrow.svg]) {
      assert.ok(!/<style|\sstyle=|data:|<image|href=/.test(svg), 'an inline style, an image or a link in the board\'s picture')
    }
    // The layers sit behind the galaxy's bodies; the narrow galaxy keeps the pane's size.
    // The layers are a picture of their own under the galaxy, the galaxy's frame unfilled over them, at both sizes.
    assert.ok(!json.cosmos.wide.svg.includes('mx-back') && json.cosmos.history.backWide.includes('class="mx-back"'))
    assert.match(json.cosmos.wide.svg, /^<svg [^>]*><defs>.*?<\/defs><path d="M14 \.5H899\.5V456L886 469\.5H\.5V14Z" fill="none" stroke="#2c3a57"\/>/)
    assert.match(json.cosmos.history.backWide, /viewBox="0 0 900 470" class="mx-under"><path [^>]*fill="#060a12"\/>/)
    assert.match(json.cosmos.history.backNarrow, /viewBox="0 0 428 236" class="mx-under"/)
    assert.match(json.cosmos.narrow.svg, /viewBox="0 0 428 236"/)
    assert.match(json.cosmos.history.narrow, /viewBox="0 0 360 130"/)
  })

  test('the timeline\'s bands, outlines and hatch are 3:1 on its space (non-text, WCAG AA), in the pane and on the web board (T-80 QA)', () => {
    const lum = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
    }
    /** `hex` at `opacity` over the timeline's space, as the screen shows it. */
    const over = (hex: string, opacity: number) =>
      `#${[1, 3, 5].map(i => Math.round(parseInt(hex.slice(i, i + 2), 16) * opacity + parseInt(SPACE.slice(i, i + 2), 16) * (1 - opacity)).toString(16).padStart(2, '0')).join('')}`
    const ratio = (a: string, b: string) => {
      const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p)
      return (x! + 0.05) / (y! + 0.05)
    }
    const SPACE = '#060a12'
    const now = Date.UTC(2026, 10, 30)
    const item = (k: number) => ({ status: 'done', createdAt: now - 200 * DAY, updatedAt: now - (200 - k) * DAY, closedAt: now - (200 - k) * DAY })
    // Young (most epochs ahead: outlined and hatched) and mature (most lived through: filled).
    for (const ledger of [[item(1), item(2)], Array.from({ length: 120 }, (_, k) => item(k))]) {
      const c = cosmicOf(ledger, Array.from({ length: ledger.length > 10 ? 12 : 0 }, (_, i) => ({ tag: `v0.${i + 1}.0`, at: now - (190 - i * 15) * DAY })), now)
      for (const svg of [timelineSvg(c, 'pane', { mode: 'pane', clock: 0, isFull: true }).svg, timelinePicture(c, 'wide'), timelinePicture(c, 'narrow')]) {
        const marks: [string, number][] = []
        for (const m of svg.matchAll(/<rect ([^>]*)\/>/g)) {
          const attr = (name: string) => new RegExp(`(?:^| )${name}="([^"]*)"`).exec(m[1]!)?.[1]
          if (attr('fill')?.startsWith('#')) marks.push([attr('fill')!, Number(attr('fill-opacity') ?? 1)])
          if (attr('stroke')?.startsWith('#')) marks.push([attr('stroke')!, Number(attr('stroke-opacity') ?? 1)])
        }
        // The hatch: the one path of 45° strokes over the epochs ahead.
        const hatch = /<path [^>]*class="mx-hatch"[^>]*\/>/.exec(svg)?.[0] ?? ''
        if (c.m < 0.9) assert.ok(hatch, 'no hatch for the epochs ahead')
        if (hatch) marks.push([/stroke="(#[0-9a-f]{6})"/.exec(hatch)![1]!, Number(/stroke-opacity="([\d.]+)"/.exec(hatch)?.[1] ?? 1)])
        assert.ok(marks.length >= 4, svg)
        for (const [hex, opacity] of marks) assert.ok(ratio(over(hex, opacity), SPACE) >= 3, `${hex} at ${opacity}: ${ratio(over(hex, opacity), SPACE).toFixed(2)}:1`)
      }
    }
  })

  test('app.css has the history\'s rules word for word, every step and delay on the board\'s half-second grid', () => {
    const css = readFileSync(fileURLToPath(new URL('../src/web/app.css', import.meta.url)), 'utf8')
    for (const rule of COSMIC_WEB_CSS) assert.ok(css.includes(rule), `app.css lacks ${rule}`)
    for (const rule of COSMIC_WEB_CSS.filter(r => r.includes('{animation:'))) {
      const m = /animation:mx-[a-z]+ (\d+)s steps\((\d+)\) calc\(0s - var\(--gx-t,0s\)\) infinite/.exec(rule)
      assert.ok(m, rule)
      const step = Number(m[1]) / Number(m[2])
      // A whole number of half seconds: on the 8 and 6 a second grids alike.
      assert.ok(Math.abs(step * 2 - Math.round(step * 2)) < 1e-9 && step >= 0.5, rule)
    }
    // Each phase of a motion made of phases starts a whole number of half seconds on, from the same clock.
    for (const rule of COSMIC_WEB_CSS.filter(r => r.includes('{animation-delay:'))) {
      const m = /^\.mx-[a-z]+\.mx-k\d\{animation-delay:calc\((-?[\d.]+)s - var\(--gx-t,0s\)\)\}$/.exec(rule)
      assert.ok(m, rule)
      assert.equal(Number(m[1]) * 2, Math.round(Number(m[1]) * 2), rule)
    }
    // Only transform and opacity move (an animated stroke-dashoffset is serviced every frame: measured in T-80).
    for (const rule of COSMIC_WEB_CSS.filter(r => r.startsWith('@keyframes'))) assert.ok(!/stroke-dashoffset/.test(rule), rule)
  })
})

describe('the cosmic timeline on the web board (T-80)', () => {
  let w: World
  let served: Served
  let url: string
  const ready = `!!document.getElementById('board') && !document.getElementById('board').hidden && !!document.querySelector('#mx-line svg') && !!document.querySelector('#galaxy > svg.mx-under .mx-back') && document.querySelector('#galaxy > svg').classList.contains('gx-svg')`

  beforeEach(async () => {
    w = world('en')
    served = await serve({ port: 0, env: w.env, ctx: { run: hostWith(), cwd: w.repo } })
    await pmTool(w.ctx(), { action: 'claim' })
    for (const text of ['Acme coupon', 'Acme sitemap', 'Acme tax']) await ledgerTool(w.ctx(), { action: 'add', text, owner: DEV })
    await ledgerTool(w.ctx(), { action: 'update', id: 3, status: 'done', qa: 'pass', qa_by: 'agent:qa1' })
    git(w.repo, 'tag', 'v0.1.0')
    await reportTool(w.ctx(DEV), { status: 'waiting_user', summary: 'Acme: drop the v1 coupon columns?', title: 'Acme coupon' })
    url = boardAddress(served.info, (await resolveProject(w.repo))!.key)
  })
  afterEach(async () => {
    await served.close()
    w.done()
  })

  const moving = `[...document.querySelectorAll('#galaxy .mx-back *, #mx-line svg *')].filter(n => getComputedStyle(n).animationName !== 'none' && n.getAnimations().some(a => a.playState === 'running')).length`

  test('everything in it moves, under the board\'s own CSP, with no violation; the readouts say the figures in text', async t => {
    const exe = browserPath()
    if (!exe) return t.skip('no Edge or Chrome here: set PROJECT_PM_BROWSER to run it')
    const page = await openBrowser(exe)
    try {
      const seen = await page.evaluate<{ moving: number; names: string[]; violations: number; cells: string[]; plain: string; label: string; differs: boolean }>(
        url,
        ready,
        `(async () => {
          let violations = 0
          document.addEventListener('securitypolicyviolation', () => violations++)
          const names = [...new Set(document.getAnimations().map(a => a.animationName).filter(n => n && n.startsWith('mx-')))].sort()
          const shot = () => [...document.querySelectorAll('#galaxy .mx-back [class^=mx-], #mx-line [class^=mx-]')].map(n => getComputedStyle(n).transform + getComputedStyle(n).strokeDashoffset + getComputedStyle(n).opacity).join('|')
          const one = shot()
          await new Promise(ok => setTimeout(ok, 2100))
          const two = shot()
          return { moving: ${moving}, names, violations, cells: [...document.querySelectorAll('#mx-ro .mx__cell')].map(n => n.textContent), plain: document.getElementById('mx-plain').textContent, label: document.getElementById('mx-line').getAttribute('aria-label'), differs: one !== two }
        })()`,
      )
      assert.deepEqual(seen.names, ['mx-drift', 'mx-flow', 'mx-lamp', 'mx-run', 'mx-turn'])
      assert.ok(seen.moving >= 5, JSON.stringify(seen))
      assert.equal(seen.differs, true)
      assert.equal(seen.violations, 0)
      assert.equal(seen.cells.length, 4)
      assert.match(seen.cells[0]!, /^Redshiftz [\d.]+a = /)
      assert.match(seen.cells[1]!, /^CMB temperature[\d,.]+ KT = 2\.7255 K × \(1\+z\)$/)
      assert.match(seen.cells[3]!, /^Metallicity\[Fe\/H\] −3\.96Population II$/)
      assert.ok(seen.plain.length > 10)
      assert.match(seen.label, /^Cosmic timeline: .*1 release · latest v0\.1\.0\.$/)
    } finally {
      await page.close()
    }
  })

  test('one still frame for reduced motion and with the switch off: nothing changes between two frames half a second apart', async t => {
    const exe = browserPath()
    if (!exe) return t.skip('no Edge or Chrome here: set PROJECT_PM_BROWSER to run it')
    const page = await openBrowser(exe)
    const frames = `(async () => {
      const shot = () => new XMLSerializer().serializeToString(document.querySelector('#mx-line svg')) + [...document.querySelectorAll('#galaxy .mx-back *, #mx-line svg *')].map(n => getComputedStyle(n).transform + getComputedStyle(n).strokeDashoffset + getComputedStyle(n).opacity).join('|')
      const one = shot()
      await new Promise(ok => setTimeout(ok, 600))
      return { moving: ${moving}, same: one === shot() }
    })()`
    try {
      assert.deepEqual(await page.evaluate(url, ready, frames, { reducedMotion: true }), { moving: 0, same: true })
      const off = await page.evaluate<{ moving: number; same: boolean }>(url, ready, `(async () => { document.getElementById('motion').click(); return await ${frames} })()`)
      assert.deepEqual(off, { moving: 0, same: true })
      await page.evaluate(url, ready, `document.getElementById('motion').click()`)
    } finally {
      await page.close()
    }
  })

  test('at 375px and on a laptop, light and dark, nothing scrolls sideways and the timeline is the phone\'s size on a phone', async t => {
    const exe = browserPath()
    if (!exe) return t.skip('no Edge or Chrome here: set PROJECT_PM_BROWSER to run it')
    const page = await openBrowser(exe)
    try {
      for (const width of [375, 1280])
        for (const scheme of ['light', 'dark'] as const) {
          const seen = await page.evaluate<{ overflow: number; view: string; right: number; width: number; under: string; over: string }>(
            url,
            ready,
            `(() => ({ overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, view: document.querySelector('#mx-line svg').getAttribute('viewBox'), right: Math.max(...[...document.querySelectorAll('#mx, #mx *')].map(n => n.getBoundingClientRect().right)), width: innerWidth, under: JSON.stringify(document.querySelector('#galaxy > .mx-under').getBoundingClientRect()), over: JSON.stringify(document.querySelector('#galaxy > .gx-svg').getBoundingClientRect()) }))()`,
            { width, scheme },
          )
          assert.equal(seen.overflow, 0, `${width} ${scheme}`)
          assert.ok(seen.right <= seen.width, JSON.stringify(seen))
          // The layers lie exactly under the galaxy.
          assert.equal(seen.under, seen.over)
          assert.equal(seen.view, width === 375 ? '0 0 360 130' : '0 0 900 189', `${width} ${scheme}`)
        }
    } finally {
      await page.close()
    }
  })
})
