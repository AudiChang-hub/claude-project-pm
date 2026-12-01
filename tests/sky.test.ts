import { expect, test } from 'claude-code/testing'

import { COSMIC_PANE_CSS, EPOCHS, cosmicAlt, cosmicOf } from '../hooks/cosmic'
import type { HistoryItem, Release } from '../hooks/cosmic'
import { SPECS, cosmosScene, galaxyAlt, galaxySvg } from '../hooks/galaxy'
import { MESSAGES, setLang } from '../hooks/messages'
import type { MessageKey } from '../hooks/messages'
import { bandSky, bandWidth, paneSky } from '../hooks/sky'

// T-88, the PM's sky as Svg leaves of their own sizes: the galaxy in the pane, the galaxy and the cosmic timeline in the
// band above the prompt. Synthetic Acme history only. How the desktop app lays them out (and the 11 px words on screen)
// is measured in a real browser in core/test/pane-sky.spec.ts.
const DAY = 86_400_000
const NOW = Date.UTC(2026, 10, 30, 12)
const born = NOW - 40 * DAY
function history(done: number, open: number, per = 0): { ledger: HistoryItem[]; releases: Release[] } {
  const ledger: HistoryItem[] = [
    ...Array.from({ length: done }, (_, i) => ({ status: 'done', createdAt: born + i * 1000, updatedAt: born + (i + 1) * DAY, closedAt: born + (i + 1) * DAY })),
    ...Array.from({ length: open }, (_, i) => ({ status: 'open', createdAt: born + i * 1000, updatedAt: born + i * 1000 })),
  ]
  const releases = per ? Array.from({ length: Math.floor(done / per) }, (_, i) => ({ tag: `v0.${i + 1}.0`, at: born + ((i + 1) * per + 0.5) * DAY })) : []

  return { ledger, releases }
}
const scene = (open: number) =>
  cosmosScene({ sessions: [{ ref: 's1', name: 'Acme s1', status: 'running' as const, isHandoff: false, background: 0, said: '', next: '', time: '', codes: [] }].slice(0, open ? 1 : 0), agents: [], items: [], done: 3, ratio: open ? 0.5 : 1 })
const STAGES = [[0, 2, 0], [4, 3, 0], [26, 7, 8], [110, 5, 7], [110, 0, 7]] as const

test('the pane draws the galaxy alone at its own 428 × 236, the history behind its bodies; said as before (T-88)', () => {
  setLang('en')
  for (const [done, open, per] of STAGES) {
    const h = history(done, open, per)
    const c = cosmicOf(h.ledger, h.releases, NOW)
    const { galaxy, leaves } = paneSky(scene(open), c, { clock: 1234.5, lastOpen: 0 })
    expect(leaves.length).toBe(1)
    const [sky] = leaves as [(typeof leaves)[0]]
    expect([sky.key, sky.width, sky.height]).toEqual(['galaxy', SPECS.pane.w, SPECS.pane.h])
    expect(sky.source).toMatch(new RegExp(`^<svg [^>]*width="${SPECS.pane.w}" height="${SPECS.pane.h}" viewBox="0 0 ${SPECS.pane.w} ${SPECS.pane.h}"`))
    expect(sky.source.indexOf('mx-back')).toBeLessThan(sky.source.indexOf('gx-scene'))
    // The timeline is the band's now.
    expect(sky.source).not.toContain(`>${MESSAGES.en['cosmic.title']}</text>`)
    expect(sky.alt).toBe(galaxyAlt(galaxy))
  }
  // No history (all projects): v1.4.1's galaxy, at its size.
  const alone = paneSky(scene(1), null, { clock: 0, lastOpen: 0 }).leaves[0]!
  expect(alone.source).toBe(galaxySvg(scene(1), 'pane', { mode: 'pane', id: 'gp', clock: 0, lastOpen: 0 }).svg)
  expect([alone.width, alone.height]).toEqual([SPECS.pane.w, SPECS.pane.h])
})

test('the band: one picture as wide as the room the band says, short enough to show whole, every epoch named, every word 11 or more (T-88)', () => {
  for (const lang of ['en', 'zh-TW'] as const) {
    setLang(lang)
    for (const [done, open, per] of STAGES)
      for (const cells of [56, 68, 80, 95, 118, 150]) {
        const h = history(done, open, per)
        const c = cosmicOf(h.ledger, h.releases, NOW)
        const width = bandWidth(cells)
        const { leaf, layout, dropped } = bandSky(scene(open), c, { clock: 1234.5, lastOpen: 0 }, width)
        const where = `${lang} ${done}/${open}/${per} at ${cells} cells (${width} px, ${layout})`
        expect(leaf.width).toBe(width)
        expect(width).toBeLessThanOrEqual(cells * 7.5)
        expect(leaf.height).toBeLessThanOrEqual(220)
        expect(leaf.source).toMatch(new RegExp(`^<svg [^>]*width="${width}" height="${leaf.height}" viewBox="0 0 ${width} ${leaf.height}"`))
        expect(layout).toBe(width >= 10 + 327 + 12 + 440 + 10 ? 'side' : 'compact')
        // Every epoch named, the Big Bang too (from about 450 px of room).
        if (width >= 450) {
          expect(`${where}: ${dropped.join(', ')}`).toBe(`${where}: `)
          for (const word of [MESSAGES[lang]['cosmic.bigBang'], ...EPOCHS.slice(1).map(e => MESSAGES[lang][`cosmic.epoch.${e.id}` as MessageKey])]) expect(leaf.source).toContain(`>${word}</text>`)
        }
        // Drawn at its own size: every word's own size is 11 or more (the galaxy's corner plate is not shown).
        const sizes = [...leaf.source.slice(leaf.source.indexOf('</svg>')).matchAll(/<text [^>]*font-size="([\d.]+)"/g)].map(m => Number(m[1]))
        expect(sizes.length).toBeGreaterThanOrEqual(15)
        for (const size of sizes) expect(size).toBeGreaterThanOrEqual(11)
        expect(leaf.source).toContain('.gx-svg>rect,.gx-svg>text{display:none}')
        // A picture the Svg takes: pure vector, its motions from the clock on the half-second grid, stilled for reduce motion.
        expect(leaf.source.length).toBeLessThan(131_072)
        expect(leaf.source).not.toMatch(/data:|<image|href=|<script|foreignObject/)
        for (const rule of COSMIC_PANE_CSS) expect(leaf.source).toContain(rule)
        expect(leaf.source).toContain('@media (prefers-reduced-motion: reduce){.mx-svg *{animation:none!important}}')
        const delays = [...leaf.source.matchAll(/class="mx-(?:run|lamp)" style="animation-delay:-([\d.]+)s"/g)].map(m => Number(m[1]))
        expect(delays.length).toBeGreaterThanOrEqual(1)
        for (const d of delays) expect(d * 2).toBe(Math.round(d * 2))
        expect(leaf.alt).toContain(cosmicAlt(c))
      }
  }
  setLang('en')
})

test('the band\'s words are AA on its space (4.5:1), its bands, outlines and hatch 3:1 (T-88)', () => {
  const lum = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
  }
  const SPACE = '#060a12'
  const over = (hex: string, opacity: number) =>
    `#${[1, 3, 5].map(i => Math.round(parseInt(hex.slice(i, i + 2), 16) * opacity + parseInt(SPACE.slice(i, i + 2), 16) * (1 - opacity)).toString(16).padStart(2, '0')).join('')}`
  const ratio = (a: string) => {
    const [x, y] = [lum(a), lum(SPACE)].sort((p, q) => q - p)
    return (x! + 0.05) / (y! + 0.05)
  }
  setLang('en')
  for (const [done, per] of [[2, 0], [120, 10]] as const)
    for (const width of [480, 900]) {
      const h = history(done, 1, per)
      const source = bandSky(scene(1), cosmicOf(h.ledger, h.releases, NOW), { clock: 0, lastOpen: 0 }, width).leaf.source
      // The band's own part: after the nested galaxy's picture.
      const own = source.slice(source.indexOf('</svg>'))
      const words = [...own.matchAll(/<text [^>]*fill="(#[0-9a-f]{6})"/g)].map(m => m[1]!)
      expect(words.length).toBeGreaterThanOrEqual(15)
      for (const hex of words) expect(ratio(hex)).toBeGreaterThanOrEqual(4.5)
      const marks: [string, number][] = []
      for (const m of own.matchAll(/<rect ([^>]*)\/>/g)) {
        const attr = (name: string) => new RegExp(`(?:^| )${name}="([^"]*)"`).exec(m[1]!)?.[1]
        if (attr('fill')?.startsWith('#')) marks.push([attr('fill')!, Number(attr('fill-opacity') ?? 1)])
        if (attr('stroke')?.startsWith('#')) marks.push([attr('stroke')!, Number(attr('stroke-opacity') ?? 1)])
      }
      const hatch = /<path [^>]*class="mx-hatch"[^>]*\/>/.exec(own)?.[0]
      if (hatch) marks.push([/stroke="(#[0-9a-f]{6})"/.exec(hatch)![1]!, 1])
      expect(marks.length).toBeGreaterThanOrEqual(4)
      for (const [hex, opacity] of marks) expect(ratio(over(hex, opacity))).toBeGreaterThanOrEqual(3)
    }
})
