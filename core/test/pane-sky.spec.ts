/**
 * T-88, the PM's galaxy in the pane and the galaxy with the cosmic timeline in the band above the prompt, as the desktop
 * app draws them: each Svg leaf (hooks/sky.ts, as renderPane() and renderBand() give it) laid out the way the app lays
 * one out, in a real headless Edge or Chrome (without one these tests are skipped and say so). Acme data only.
 *
 * The desktop app (Claude 6.28899, its engine surface) draws a live Svg (isInteractive) as an <iframe sandbox srcdoc>
 * styled "display:block;max-width:100%;border:0", plus width and height in px when the leaf gives them; the srcdoc is
 * the markup after a style sheet "html,body{margin:0;height:100%;...}body>svg{display:block;width:100%;height:100%}".
 * An iframe given no size is 300 × 150, whatever its markup says. Here the frame may also be read from the page
 * (allow-same-origin, still no script) so its text can be measured; the layout is the same.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { pathToFileURL } from 'node:url'

import { EPOCHS, cosmicAlt, cosmicOf } from '../../hooks/cosmic'
import type { Cosmic } from '../../hooks/cosmic'
import { cosmosScene, galaxyAlt } from '../../hooks/galaxy'
import type { CosmosInput } from '../../hooks/galaxy'
import { MESSAGES, setLang } from '../../hooks/messages'
import type { MessageKey } from '../../hooks/messages'
import { bandSky, bandWidth, paneSky } from '../../hooks/sky'
import type { SkyLeaf } from '../../hooks/sky'
import { browserPath, openBrowser } from './browser'

const DAY = 86_400_000
const NOW = Date.UTC(2026, 10, 30, 12)

/** The demo's history (docs/demo/board.html, webboard.mts): begun 240 days ago, six items done, a release every 30 days. */
function acmeHistory(): Cosmic {
  const born = NOW - 240 * DAY
  const ledger = [
    ...[10, 35, 90, 150, 215, 236].map(d => ({ status: 'done', createdAt: born + (d - 3) * DAY, updatedAt: born + d * DAY, closedAt: born + d * DAY })),
    ...[0, 1, 2, 3, 4].map(i => ({ status: 'open', createdAt: born + (225 + i) * DAY, updatedAt: born + (225 + i) * DAY })),
  ]
  ledger[0]!.createdAt = born

  return cosmicOf(ledger, [20, 50, 80, 110, 140, 170, 200, 230].map((d, i) => ({ tag: `v0.${i + 1}.0`, at: born + d * DAY })), NOW)
}

const acmeScene = () => {
  const input: CosmosInput = {
    sessions: [
      { ref: 'a', name: 'Acme coupon', status: 'asking', isHandoff: false, background: 0, said: 'Acme: drop the v1 coupon columns?', next: '', time: '5 min ago', codes: ['T-12'] },
      { ref: 'b', name: 'Acme search', status: 'running', isHandoff: false, background: 0, said: '', next: '', time: 'now', codes: [] },
    ],
    agents: [{ ref: 'c', name: 'T-21 Acme stock check', state: 'running', said: '', time: 'running 6 min' }],
    items: [1, 2, 3].map(i => ({ uid: `acme:${i}`, code: `T-${i}`, title: `Acme item ${i}`, kind: 'normal' as const, owner: null, ownerName: 'Nobody yet', said: '' })),
    done: 6,
    ratio: 6 / 11,
  }

  return cosmosScene(input)
}

/** The leaves as the desktop app frames them, in a box `slot` px wide, under one another. */
function page(leaves: SkyLeaf[], slot: number): string {
  const frameDoc = (svg: string) =>
    `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; font-src 'none'; script-src 'none'; form-action 'none'"><style>:root{color-scheme:light dark}html,body{margin:0;height:100%;background:transparent;overflow:hidden}body>svg{display:block;width:100%;height:100%}</style>${svg}`
  const style = (leaf: SkyLeaf) => ['display:block', 'max-width:100%', 'border:0', `width:${leaf.width}px`, `height:${leaf.height}px`].join(';')

  return `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0}#slot{width:${slot}px;display:flex;flex-direction:column;align-items:center;row-gap:6px}</style></head><body><div id="slot"></div><script>
    const leaves = ${JSON.stringify(leaves.map(leaf => ({ key: leaf.key, doc: frameDoc(leaf.source), style: style(leaf), alt: leaf.alt })))}
    let left = leaves.length
    for (const leaf of leaves) {
      const frame = document.createElement('iframe')
      frame.setAttribute('sandbox', 'allow-same-origin')
      frame.setAttribute('title', leaf.alt)
      frame.setAttribute('aria-label', leaf.alt)
      frame.setAttribute('style', leaf.style)
      frame.dataset.key = leaf.key
      frame.onload = () => { left--; if (!left) window.framed = true }
      frame.setAttribute('srcdoc', leaf.doc)
      document.getElementById('slot').appendChild(frame)
    }
  </script></body></html>`
}

type Seen = { slot: number; overflow: number; frames: { key: string; box: [number, number, number, number]; scale: number; texts: { text: string; px: number; box: [number, number, number, number] }[]; running: number }[] }

/** Each frame: its box in the page, the picture's scale, every word drawn (its size on screen and its box), what moves. */
const MEASURE = `(async () => {
  await document.fonts.ready
  const slot = document.getElementById('slot')
  const frames = [...slot.querySelectorAll('iframe')].map(frame => {
    const r = frame.getBoundingClientRect()
    const doc = frame.contentDocument
    const svg = doc.querySelector('body > svg')
    const texts = [...svg.querySelectorAll('text')].filter(n => n.getClientRects().length && n.getBoundingClientRect().width > 0).map(n => {
      const b = n.getBoundingClientRect()
      return { text: n.textContent, px: n.getScreenCTM().a * parseFloat(n.getAttribute('font-size')), box: [b.left, b.top, b.right, b.bottom] }
    })
    const running = doc.getAnimations().filter(a => a.playState === 'running').length
    return { key: frame.dataset.key, box: [r.left, r.top, r.right, r.bottom], scale: svg.getScreenCTM().a, texts, running }
  })
  return { slot: slot.getBoundingClientRect().width, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, frames }
})()`

/** Words that overlap, or that the frame cuts off. */
function faults(f: Seen['frames'][number]): string[] {
  const [w, h] = [f.box[2] - f.box[0], f.box[3] - f.box[1]]
  const out = f.texts.filter(x => x.box[0] < -0.5 || x.box[1] < -0.5 || x.box[2] > w + 0.5 || x.box[3] > h + 0.5).map(x => `"${x.text}" cut off`)
  for (const [i, a] of f.texts.entries())
    for (const b of f.texts.slice(i + 1))
      if (Math.min(a.box[2], b.box[2]) - Math.max(a.box[0], b.box[0]) > 0.5 && Math.min(a.box[3], b.box[3]) - Math.max(a.box[1], b.box[1]) > 0.5) out.push(`"${a.text}" over "${b.text}"`)

  return out
}

/** The pane widths asked for (T-88), and the KPI box's content in each: the pane's padding and the box's (as docs/demo/board.html). */
const PANES = [360, 470, 600] as const
const paneBox = (pane: number) => pane - 76
/** The conversation column widths asked for, and the band's room in each: its padding and the engine's [-] (5 cells). */
const COLUMNS = [1000, 760, 600] as const
const bandBox = (column: number) => column - 56
/** The band's bodyColumns there, at 8 px a cell (the desktop's 1ch is about 7.5 to 8.5 px). */
const cellsOf = (box: number) => Math.floor(box / 8)
/** The tallest the band shows whole on the desktop: 11 lines (about 20 px) and its 40 px, less its own padding. */
const BAND_MAX_H = 220
const GALAXY_W = 428

const withBrowser = async (t: { skip: (why: string) => void }, run: (b: Awaited<ReturnType<typeof openBrowser>>, dir: string) => Promise<void>) => {
  const exe = browserPath()
  if (!exe) return t.skip('no Edge or Chrome here: set PROJECT_PM_BROWSER to run it')
  const dir = mkdtempSync(join(tmpdir(), 'pm-sky-'))
  const browser = await openBrowser(exe)
  try {
    await run(browser, dir)
  } finally {
    await browser.close()
    rmSync(dir, { recursive: true, force: true })
  }
}

describe('the PM\'s sky as the desktop app draws it (T-88)', () => {
  test('the pane: at panes 360, 470 and 600 px, light and dark, the galaxy fills its box up to its own 428 px, not 300 × 150', async t => {
    setLang('en')
    const { galaxy, leaves } = paneSky(acmeScene(), acmeHistory(), { clock: 1234.5, lastOpen: 0 })
    assert.deepEqual(
      leaves.map(leaf => leaf.key),
      ['galaxy'],
    )
    assert.equal(leaves[0]!.alt, galaxyAlt(galaxy))
    await withBrowser(t, async (browser, dir) => {
      for (const pane of PANES) {
        const file = join(dir, `pane-${pane}.html`)
        writeFileSync(file, page(leaves, paneBox(pane)))
        for (const scheme of ['light', 'dark'] as const) {
          const seen = await browser.evaluate<Seen>(pathToFileURL(file).href, 'window.framed === true', MEASURE, { width: pane, scheme })
          const sky = seen.frames[0]!
          const drawn = GALAXY_W * sky.scale
          t.diagnostic(`pane ${pane} ${scheme}: box ${seen.slot}, frame ${(sky.box[2] - sky.box[0]).toFixed(0)}×${(sky.box[3] - sky.box[1]).toFixed(0)}, galaxy drawn ${drawn.toFixed(0)} px wide`)
          assert.equal(seen.overflow, 0)
          assert.ok(drawn >= Math.min(seen.slot, GALAXY_W) - 1, `pane ${pane} ${scheme}: the galaxy is drawn ${drawn.toFixed(0)} px wide in a box of ${seen.slot}`)
          assert.ok(sky.running > 0, 'nothing moves')
        }
      }
    })
  })

  for (const lang of ['en', 'zh-TW'] as const)
    test(`the band: at columns 1000, 760 and 600 px, light and dark, the whole sky shows without scrolling, its every word 11 px or more, none over another (${lang})`, async t => {
      setLang(lang)
      const history = acmeHistory()
      const scene = acmeScene()
      const words = [MESSAGES[lang]['cosmic.bigBang'], ...EPOCHS.slice(1).map(e => MESSAGES[lang][`cosmic.epoch.${e.id}` as MessageKey])]
      const bands = COLUMNS.map(column => ({ column, ...bandSky(scene, history, { clock: 1234.5, lastOpen: 0 }, bandWidth(cellsOf(bandBox(column)))) }))
      for (const band of bands) assert.ok(band.leaf.alt.includes(cosmicAlt(history)))
      setLang('en')
      await withBrowser(t, async (browser, dir) => {
        for (const { column, leaf, layout, dropped } of bands) {
          const file = join(dir, `band-${column}.html`)
          writeFileSync(file, page([leaf], bandBox(column)))
          for (const scheme of ['light', 'dark'] as const) {
            const seen = await browser.evaluate<Seen>(pathToFileURL(file).href, 'window.framed === true', MEASURE, { width: column, scheme })
            const f = seen.frames[0]!
            const [w, h] = [f.box[2] - f.box[0], f.box[3] - f.box[1]]
            const smallest = Math.min(...f.texts.map(x => x.px))
            const where = `${lang} column ${column} ${scheme}`
            t.diagnostic(`${where}: box ${seen.slot}, ${layout}, picture ${w.toFixed(0)}×${h.toFixed(0)}, smallest word ${smallest.toFixed(1)} px, names left out: ${dropped.join(', ') || 'none'}`)
            assert.equal(seen.overflow, 0, where)
            // Drawn at its own size (never scaled down), within the band's room and short enough to show whole.
            assert.equal(f.scale, 1, `${where}: scaled ${f.scale}`)
            assert.ok(w <= seen.slot, `${where}: ${w} px in a box of ${seen.slot}`)
            assert.ok(h <= BAND_MAX_H, `${where}: ${h} px tall`)
            assert.ok(smallest >= 11, `${where}: the smallest word is ${smallest.toFixed(1)} px (${f.texts.find(x => x.px === smallest)!.text})`)
            assert.deepEqual(faults(f), [], where)
            // Every epoch named, the Big Bang too.
            assert.deepEqual(
              words.filter(word => !f.texts.some(x => x.text === word)),
              [],
              where,
            )
            assert.ok(f.running > 0, `${where}: nothing moves`)
          }
        }
      })
    })

  test('with reduce motion nothing in the pane\'s galaxy or the band moves', async t => {
    setLang('en')
    const leaves = [...paneSky(acmeScene(), acmeHistory(), { clock: 1234.5, lastOpen: 0 }).leaves, bandSky(acmeScene(), acmeHistory(), { clock: 1234.5, lastOpen: 0 }, 900).leaf]
    await withBrowser(t, async (browser, dir) => {
      const file = join(dir, 'still.html')
      writeFileSync(file, page(leaves, 1000))
      const seen = await browser.evaluate<Seen>(pathToFileURL(file).href, 'window.framed === true', MEASURE, { width: 1000, reducedMotion: true })
      assert.deepEqual(
        seen.frames.map(f => f.running),
        [0, 0],
      )
    })
  })
})
