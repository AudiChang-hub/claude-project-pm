// The PM's sky (T-88): the galaxy with the project's cosmic timeline, in the PM's band above the prompt; the pane draws
// neither since T-88.
//
// The desktop app draws a live Svg (isInteractive, which the motion needs) in a frame: a frame given no width and height
// is 300 × 150 px whatever its picture says, and the picture is scaled down into it. The pane gave none, so its galaxy
// was drawn 272 px wide (v1.4.1) and, with the timeline under it in the same picture (v1.5.0), 162 px wide, the
// timeline's words 3.6 px tall. The band's picture gives its own size, as wide as the band's room.

import { classWord, escapeText, galaxyAlt, galaxySvg, SPECS } from './galaxy'
import type { BodyClass, CosmosScene, Galaxy } from './galaxy'
import { COSMIC_PANE_CSS, bandKey, bandReadouts, bandTimeline, cosmicAlt, cosmicBackdrop } from './cosmic'
import { t } from './messages'
import type { Cosmic } from './cosmic'

/** One Svg the band draws: its key, markup and words, and its box in CSS pixels. */
export type SkyLeaf = { key: string; source: string; alt: string; width: number; height: number }

export type SkyOptions = { clock: number; lastOpen: number; oneShot?: { kind: 'bang' | 'crunch'; age: number } }

/** The galaxy of `scene`, the history behind its bodies (`history`, one project's), as the pane drew it, at `id`. */
function galaxyOf(scene: CosmosScene, history: Cosmic | null, o: SkyOptions, id: string): Galaxy {
  const cosmic = history ? { back: cosmicBackdrop(history, 'pane', { mode: 'pane', clock: o.clock }), css: COSMIC_PANE_CSS } : undefined

  return galaxySvg(scene, 'pane', { mode: 'pane', id, lastOpen: o.lastOpen, clock: o.clock, oneShot: o.oneShot, cosmic })
}

/**
 * How wide the band's picture may be from the band's `bodyColumns`: the desktop app counts a cell as its font's `1ch`,
 * about 7.5 to 8.5 px; 7.2 a cell keeps the picture inside the column, so it is drawn at its own size (its words at 11
 * px and more) and never scaled down.
 */
export const bandWidth = (bodyColumns: number) => Math.max(360, Math.min(1200, Math.floor(bodyColumns * 7.2)))

/** The band's layouts: the galaxy beside the readouts and the timeline (`side`), or small beside the readouts above it. */
export type BandLayout = 'side' | 'compact'
const PAD = 10
const GAP = 12
/** The side layout's galaxy is this tall, its key under it; its timeline needs at least TIMELINE_MIN beside it. */
const SIDE_GALAXY_H = 160
const TIMELINE_MIN = 440
const COMPACT_GALAXY_H = 76
/** The key's swatches: each class in a hue of its own, on the band's space. */
const CLASS_HUE: Partial<Record<BodyClass, string>> = { doing: '#3fe0ff', ask: '#f5b44a', broken: '#ff8a8a', pickup: '#c4f550', parked: '#9aa5bb' }

/**
 * The band's picture (T-88), `width` px wide: the galaxy with the history behind it, a key of its five classes, and the
 * cosmic timeline with every epoch named. Wide enough, the galaxy stands at the left with the key under it, the readouts
 * and the timeline beside it; narrower, a small galaxy beside the readouts, the timeline under both across the band
 * (without the cosmic times, to stay short) and the key on one line under it. A key that does not fit at 11 px is left
 * out (`hasKey`); the full legend is the picture's tooltip either way. One picture, so its parts share one frame; its
 * motions in its own <style>, stilled for reduce motion.
 */
export function bandSky(scene: CosmosScene, history: Cosmic, o: SkyOptions, width: number): { leaf: SkyLeaf; layout: BandLayout; dropped: string[]; hasKey: boolean } {
  const galaxy = galaxyOf(scene, history, o, 'gb')
  const gw = (h: number) => Math.round((h * SPECS.pane.w) / SPECS.pane.h)
  const sideW = width - 2 * PAD - gw(SIDE_GALAXY_H) - GAP
  const layout: BandLayout = sideW >= TIMELINE_MIN ? 'side' : 'compact'
  const items = (['doing', 'ask', 'broken', 'pickup', 'parked'] as const).map(cls => ({ word: classWord(cls), hue: CLASS_HUE[cls]! }))
  // The galaxy nested at (x, y), h tall: its own <svg>, its rules and ids its own (prefixed gb).
  const nest = (x: number, y: number, h: number) =>
    galaxy.svg.replace(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="\d+" height="\d+"/, `<svg xmlns="http://www.w3.org/2000/svg" x="${x}" y="${y}" width="${gw(h)}" height="${h}"`)
  let body: string
  let height: number
  let dropped: string[]
  let hasKey: boolean
  if (layout === 'side') {
    const x = PAD + gw(SIDE_GALAXY_H) + GAP
    const ro = bandReadouts(history, sideW)
    const line = bandTimeline(history, { mode: 'pane', clock: o.clock }, sideW, true)
    const key = bandKey(items, gw(SIDE_GALAXY_H), 2)
    hasKey = !!key
    height = Math.max(SIDE_GALAXY_H + (key ? 6 + key.h : 0), ro.h + 8 + line.h) + 2 * PAD
    body =
      nest(PAD, PAD, SIDE_GALAXY_H) +
      (key ? `<g transform="translate(${PAD} ${PAD + SIDE_GALAXY_H + 6})">${key.svg}</g>` : '') +
      `<g transform="translate(${x} ${PAD})">${ro.svg}</g><g transform="translate(${x} ${PAD + ro.h + 8})">${line.svg}</g>`
    dropped = line.dropped
  } else {
    const small = Math.max(110, Math.min(gw(COMPACT_GALAXY_H), width - 2 * PAD - GAP - 260))
    const smallH = Math.round((small * SPECS.pane.h) / SPECS.pane.w)
    const x = PAD + small + GAP
    const ro = bandReadouts(history, width - x - PAD)
    const top = Math.max(smallH, ro.h)
    const line = bandTimeline(history, { mode: 'pane', clock: o.clock }, width - 2 * PAD, false)
    const key = bandKey(items, width - 2 * PAD, 1)
    hasKey = !!key
    const y = PAD + top + 6
    height = y + line.h + (key ? 4 + key.h : 0) + 6
    body =
      nest(PAD, PAD + Math.round((top - smallH) / 2), smallH) +
      `<g transform="translate(${x} ${PAD})">${ro.svg}</g><g transform="translate(${PAD} ${y})">${line.svg}</g>` +
      (key ? `<g transform="translate(${PAD} ${y + line.h + 4})">${key.svg}</g>` : '')
    dropped = line.dropped
  }
  // The galaxy's corner plate (the share done) would be under 11 px at this size: the pane showed it, the band does not.
  const style = ['svg:root{width:100%;height:100%}', '.gx-svg>rect,.gx-svg>text{display:none}', '@media (prefers-reduced-motion: reduce){.mx-svg *{animation:none!important}}'].join('')
  const frame = `<path d="M14 .5H${width - 0.5}V${height - 14}L${width - 14} ${height - 0.5}H.5V14Z" fill="#060a12" stroke="#2c3a57"/>`
  // The full legend: how each class moves, as the picture's tooltip (the frame shows <title>).
  const source = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" class="mx-svg"><title>${escapeText(t('galaxy.legend'))}</title><style>${style}</style>${frame}${body}</svg>`

  return { leaf: { key: 'band:sky', source, alt: `${galaxyAlt(galaxy)} ${cosmicAlt(history)}`, width, height }, layout, dropped, hasKey }
}
