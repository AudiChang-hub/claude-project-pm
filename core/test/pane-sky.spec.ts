/**
 * T-88, the PM's galaxy with the cosmic timeline in the band above the prompt (the pane draws neither), as the desktop
 * app draws it: the Svg leaf (hooks/sky.ts, as renderBand() gives it) laid out the way the app lays one out, in a real headless Edge or Chrome (without one these tests are skipped and say so). Acme data only.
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

import { EPOCHS, cmbTemperature, cosmicAlt, cosmicOf, epochOf } from '../../hooks/cosmic'
import type { EpochId } from '../../hooks/cosmic'
import type { Cosmic } from '../../hooks/cosmic'
import { classWord, cosmosScene } from '../../hooks/galaxy'
import type { CosmosInput } from '../../hooks/galaxy'
import { MESSAGES, setLang } from '../../hooks/messages'
import type { MessageKey } from '../../hooks/messages'
import { bandSky, bandWidth } from '../../hooks/sky'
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

type Box = [number, number, number, number]
type Seen = { slot: number; overflow: number; frames: { key: string; box: Box; scale: number; texts: { text: string; px: number; box: Box; cls: string; epoch: string }[]; leaders: [number, number, number, number][]; strokes: string[]; segments: { hue: string; box: Box }[]; bars: Box[]; galaxy: Box | null; running: number }[] }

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
      return { text: n.textContent, px: n.getScreenCTM().a * parseFloat(n.getAttribute('font-size')), box: [b.left, b.top, b.right, b.bottom], cls: n.getAttribute('class') || '', epoch: n.getAttribute('data-epoch') || '' }
    })
    // The lines from a name to its band, as drawn: their two ends on screen.
    const leaders = [...svg.querySelectorAll('path.mx-leader')].map(n => {
      const [x1, y1, x2, y2] = (n.getAttribute('d').match(/-?[\d.]+/g) || []).map(Number)
      const m = n.getScreenCTM()
      const a = new DOMPoint(x1, y1).matrixTransform(m)
      const b = new DOMPoint(x2, y2).matrixTransform(m)
      return [a.x, a.y, b.x, b.y]
    })
    const strokes = [...svg.querySelectorAll('path.mx-leader')].map(n => n.getAttribute('stroke'))
    // The bar's segments, each known by its epoch's hue (filled, lived through; outlined, ahead).
    const segments = [...svg.querySelectorAll('.mx-bar rect')].map(n => { const b = n.getBoundingClientRect(); return { hue: n.getAttribute('fill') !== 'none' ? n.getAttribute('fill') : n.getAttribute('stroke'), box: [b.left, b.top, b.right, b.bottom] } })
    const bars = [...svg.querySelectorAll('.mx-bar')].map(n => { const b = n.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom] })
    const g = svg.querySelector('svg.gx-svg')
    const gb = g && g.getBoundingClientRect()
    const running = doc.getAnimations().filter(a => a.playState === 'running').length
    return { key: frame.dataset.key, box: [r.left, r.top, r.right, r.bottom], scale: svg.getScreenCTM().a, texts, leaders, strokes, segments, bars, galaxy: gb ? [gb.left, gb.top, gb.right, gb.bottom] : null, running }
  })
  return { slot: slot.getBoundingClientRect().width, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, frames }
})()`

const overlaps = (a: Box, b: Box) => Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > 0.5 && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > 0.5
/** Whether the segment (x1, y1)-(x2, y2) crosses the box, shrunk by a pixel (a line may end at its own name's edge). */
function crosses([x1, y1, x2, y2]: [number, number, number, number], box: Box): boolean {
  const [l, t, r, b] = [box[0] + 1, box[1] + 1, box[2] - 1, box[3] - 1]
  for (let i = 0; i <= 40; i++) {
    const x = x1 + ((x2 - x1) * i) / 40
    const y = y1 + ((y2 - y1) * i) / 40
    if (x > l && x < r && y > t && y < b) return true
  }

  return false
}
/** Words that overlap one another, a line to a band or the bar, or that the frame cuts off. */
function faults(f: Seen['frames'][number]): string[] {
  const [w, h] = [f.box[2] - f.box[0], f.box[3] - f.box[1]]
  const out = f.texts.filter(x => x.box[0] < -0.5 || x.box[1] < -0.5 || x.box[2] > w + 0.5 || x.box[3] > h + 0.5).map(x => `"${x.text}" cut off`)
  for (const [i, a] of f.texts.entries()) {
    // Two words keep 2 px apart: none presses on another.
    for (const b of f.texts.slice(i + 1)) if (overlaps([a.box[0] - 2, a.box[1] - 2, a.box[2] + 2, a.box[3] + 2], b.box)) out.push(`"${a.text}" on "${b.text}"`)
    for (const line of f.leaders) if (crosses(line, a.box)) out.push(`a line through "${a.text}"`)
    for (const bar of f.bars) if (overlaps(a.box, bar)) out.push(`"${a.text}" on the bar`)
  }

  return out
}

/** The contrast of a colour on the band's space (WCAG). */
function onSpace(hex: string): number {
  const lum = (h: string) => {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
  }
  const [x, y] = [lum(hex), lum('#060a12')].sort((p, q) => q - p)

  return (x! + 0.05) / (y! + 0.05)
}

/**
 * The wide band's epochs, each tied to its own segment of the bar: a word for it (its name, or its letter) centred over
 * or under its segment, or a line of 3:1 or more from that word to a point inside it. The names in the key (class
 * mx-key) need their letter on the bar. `only`: that epoch alone (the narrow band names the epoch now). What fails, said.
 */
function untied(f: Seen['frames'][number], names: Record<string, string>, only?: EpochId): string[] {
  const out: string[] = []
  for (const e of only ? EPOCHS.filter(e => e.id === only) : EPOCHS.slice(1)) {
    const parts = f.segments.filter(sg => sg.hue === e.hue).map(sg => sg.box)
    if (!parts.length) {
      out.push(`${e.id}: no segment`)
      continue
    }
    const [a, b] = [Math.min(...parts.map(p => p[0])), Math.max(...parts.map(p => p[2]))]
    const words = f.texts.filter(x => !x.cls.includes('mx-key') && (x.text === names[e.id] || (x.cls.includes('mx-tag') && x.epoch === e.id)))
    if (!words.length) {
      out.push(`${e.id}: no word on the bar`)
      continue
    }
    const tied = words.some(x => {
      const cx = (x.box[0] + x.box[2]) / 2
      if (cx >= a - 0.5 && cx <= b + 0.5) return true
      return f.leaders.some((line, i) => {
        const near = (px: number, py: number) => px >= x.box[0] - 3 && px <= x.box[2] + 3 && py >= x.box[1] - 3 && py <= x.box[3] + 3
        const inside = (px: number) => px > a && px < b
        const ok = (near(line[0], line[1]) && inside(line[2])) || (near(line[2], line[3]) && inside(line[0]))
        return ok && onSpace(f.strokes[i] ?? '#000000') >= 3
      })
    })
    if (!tied) out.push(`${e.id}: "${words[0]!.text}" is not over its segment (${a.toFixed(0)}–${b.toFixed(0)}) and no line ties it there`)
    if (words.every(x => x.cls.includes('mx-tag')) && !f.texts.some(x => x.cls.includes('mx-key') && x.epoch === e.id && x.text === names[e.id])) out.push(`${e.id}: its letter has no name in the key`)
  }

  return out
}

/** The conversation column widths asked for, and the band's room in each: its padding and the engine's [-] (5 cells). */
const COLUMNS = [1000, 760, 600] as const
const bandBox = (column: number) => column - 56
/** The band's bodyColumns there, at 8 px a cell (the desktop's 1ch is about 7.5 to 8.5 px). */
const cellsOf = (box: number) => Math.floor(box / 8)
/** The tallest the band shows whole on the desktop: 11 lines (about 20 px) and its 40 px, less its own padding. */
const BAND_MAX_H = 220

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
  for (const lang of ['en', 'zh-TW'] as const)
    test(`the band: at columns 1000, 760 and 600 px, light and dark, the whole sky shows without scrolling, its every word 11 px or more, none over another (${lang})`, async t => {
      setLang(lang)
      const history = acmeHistory()
      const scene = acmeScene()
      const words = [MESSAGES[lang]['cosmic.bigBang'], ...EPOCHS.slice(1).map(e => MESSAGES[lang][`cosmic.epoch.${e.id}` as MessageKey])]
      const bands = COLUMNS.map(column => ({ column, ...bandSky(scene, history, { clock: 1234.5, lastOpen: 0 }, bandWidth(cellsOf(bandBox(column)))) }))
      const keyWords = (['doing', 'ask', 'broken', 'pickup', 'parked'] as const).map(classWord)
      for (const band of bands) assert.ok(band.leaf.alt.includes(cosmicAlt(history)))
      const now = MESSAGES[lang][`cosmic.epoch.${history.epoch}` as MessageKey]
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
            t.diagnostic(`${where}: box ${seen.slot}, ${layout}, picture ${w.toFixed(0)}×${h.toFixed(0)}, smallest word ${smallest.toFixed(1)} px, galaxy ${f.galaxy ? (f.galaxy[2] - f.galaxy[0]).toFixed(0) + "×" + (f.galaxy[3] - f.galaxy[1]).toFixed(0) : "none"}, names left out: ${dropped.join(', ') || 'none'}`)
            assert.equal(seen.overflow, 0, where)
            // Drawn at its own size (never scaled down), within the band's room and short enough to show whole.
            assert.equal(f.scale, 1, `${where}: scaled ${f.scale}`)
            assert.ok(w <= seen.slot, `${where}: ${w} px in a box of ${seen.slot}`)
            assert.ok(h <= BAND_MAX_H, `${where}: ${h} px tall`)
            assert.ok(smallest >= 11, `${where}: the smallest word is ${smallest.toFixed(1)} px (${f.texts.find(x => x.px === smallest)!.text})`)
            assert.deepEqual(faults(f), [], where)
            // Wide, every epoch tied to its own segment (its word over it, or a line to it).
            if (layout === 'side') assert.deepEqual(untied(f, Object.fromEntries(EPOCHS.map(e => [e.id, MESSAGES[lang][`cosmic.epoch.${e.id}` as MessageKey]]))), [], where)
            // Wide, every epoch named, the Big Bang too; compact, the epoch now (option A).
            assert.deepEqual(
              (layout === 'side' ? words : [now]).filter(word => !f.texts.some(x => x.text === word)),
              [],
              where,
            )
            // The galaxy: 290 px wide or more, as in the wide layout, or as wide as the band leaves it beside the
            // readouts (232 px of them) when it is narrower.
            const gw = f.galaxy ? f.galaxy[2] - f.galaxy[0] : 0
            assert.ok(gw >= Math.min(290, w - 2 * 10 - 12 - 232) - 1, `${where}: the galaxy is ${gw.toFixed(0)} px wide in ${w}`)
            // The legend's key: the five classes, each drawn.
            assert.deepEqual(
              keyWords.filter(word => !f.texts.some(x => x.text === word)),
              [],
              where,
            )
            assert.ok(f.running > 0, `${where}: nothing moves`)
          }
        }
      })
    })

  // T-88 QA: the narrow band names only the epoch now; whatever the epoch, its word must sit over its own segment.
  for (const lang of ['en', 'zh-TW'] as const)
    test(`whatever the epoch now, the band ties it to its own segment, wide and narrow, its words 11 px or more, none over another (${lang})`, async t => {
      setLang(lang)
      const names = Object.fromEntries(EPOCHS.map(e => [e.id, MESSAGES[lang][`cosmic.epoch.${e.id}` as MessageKey]]))
      // The Acme history moved to a redshift in each epoch: first light, the early ones, noon and the late ones.
      const stages = [1200, 200, 20, 10, 4, 2, 0.8, 0.45, 0.1].map(z => ({ ...acmeHistory(), z, T: cmbTemperature(z), epoch: epochOf(z) }))
      const cases = stages.flatMap(c => COLUMNS.map(column => ({ c, column, ...bandSky(acmeScene(), c, { clock: 1234.5, lastOpen: 0 }, bandWidth(cellsOf(bandBox(column)))) })))
      setLang('en')
      await withBrowser(t, async (browser, dir) => {
        const faultsSeen: string[] = []
        for (const { c, column, leaf, layout } of cases) {
          const file = join(dir, `band-${c.epoch}-${column}.html`)
          writeFileSync(file, page([leaf], bandBox(column)))
          const seen = await browser.evaluate<Seen>(pathToFileURL(file).href, 'window.framed === true', MEASURE, { width: column })
          const f = seen.frames[0]!
          const where = `${lang} ${c.epoch} column ${column} (${layout})`
          const smallest = Math.min(...f.texts.map(x => x.px))
          if (smallest < 11) faultsSeen.push(`${where}: a word at ${smallest.toFixed(1)} px`)
          for (const fault of faults(f)) faultsSeen.push(`${where}: ${fault}`)
          if (f.box[3] - f.box[1] > BAND_MAX_H) faultsSeen.push(`${where}: ${f.box[3] - f.box[1]} px tall`)
          const loose = layout === 'side' ? untied(f, names) : untied(f, names, c.epoch)
          for (const fault of loose) faultsSeen.push(`${where}: ${fault}`)
        }
        assert.deepEqual(faultsSeen, [])
      })
    })

  test('with reduce motion nothing in the band moves', async t => {
    setLang('en')
    const leaves = [bandSky(acmeScene(), acmeHistory(), { clock: 1234.5, lastOpen: 0 }, 900).leaf]
    await withBrowser(t, async (browser, dir) => {
      const file = join(dir, 'still.html')
      writeFileSync(file, page(leaves, 1000))
      const seen = await browser.evaluate<Seen>(pathToFileURL(file).href, 'window.framed === true', MEASURE, { width: 1000, reducedMotion: true })
      assert.deepEqual(
        seen.frames.map(f => f.running),
        [0],
      )
    })
  })
})
