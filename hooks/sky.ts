// The PM's sky (T-88): the galaxy in the pane, and the galaxy with the project's cosmic timeline in the band above the
// prompt, as the Svg leaves they draw.
//
// The desktop app draws a live Svg (isInteractive, which the motion needs) in a frame: a frame given no width and height
// is 300 × 150 px whatever its picture says, and the picture is scaled down into it. Before T-88 the pane gave none, so
// its galaxy was drawn 272 px wide (v1.4.1) and, with the timeline under it in the same picture (v1.5.0), 162 px wide, the
// timeline's words 3.6 px tall. Each picture now gives its own size: the frame takes it, narrowed to its box when the
// box is narrower (max-width 100%, its height kept, so the picture is scaled to the box's width).

import { galaxyAlt, galaxySvg, SPECS } from './galaxy'
import type { CosmosScene, Galaxy } from './galaxy'
import { COSMIC_PANE_CSS, bandReadouts, bandTimeline, cosmicAlt, cosmicBackdrop } from './cosmic'
import type { Cosmic } from './cosmic'

/** One Svg the pane or the band draws: its key, markup and words, and its box in CSS pixels. */
export type SkyLeaf = { key: string; source: string; alt: string; width: number; height: number }

export type SkyOptions = { clock: number; lastOpen: number; oneShot?: { kind: 'bang' | 'crunch'; age: number } }

/** The galaxy of `scene`, the history behind its bodies (`history`, one project's), as the pane draws it at `id`. */
function galaxyOf(scene: CosmosScene, history: Cosmic | null, o: SkyOptions, id: string): Galaxy {
  const cosmic = history ? { back: cosmicBackdrop(history, 'pane', { mode: 'pane', clock: o.clock }), css: COSMIC_PANE_CSS } : undefined

  return galaxySvg(scene, 'pane', { mode: 'pane', id, lastOpen: o.lastOpen, clock: o.clock, oneShot: o.oneShot, cosmic })
}

/** The pane's galaxy (its timeline is in the band since T-88), at its own 428 × 236. */
export function paneSky(scene: CosmosScene, history: Cosmic | null, o: SkyOptions): { galaxy: Galaxy; leaves: SkyLeaf[] } {
  const galaxy = galaxyOf(scene, history, o, 'gp')

  return { galaxy, leaves: [{ key: 'galaxy', source: galaxy.svg, alt: galaxyAlt(galaxy), width: SPECS.pane.w, height: SPECS.pane.h }] }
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
/** The side layout's galaxy is this tall; its timeline needs at least TIMELINE_MIN beside it. */
const SIDE_GALAXY_H = 180
const TIMELINE_MIN = 440
const COMPACT_GALAXY_H = 84

/**
 * The band's picture (T-88), `width` px wide: the galaxy with the history behind it, and the cosmic timeline with every
 * epoch named. Wide enough, the galaxy stands at the left, the readouts and the timeline beside it; narrower, a small
 * galaxy beside the readouts, the timeline under both across the band (without the cosmic times, to stay short). One
 * picture, so its parts share one frame; its motions in its own <style>, stilled for reduce motion.
 */
export function bandSky(scene: CosmosScene, history: Cosmic, o: SkyOptions, width: number): { leaf: SkyLeaf; layout: BandLayout; dropped: string[] } {
  const galaxy = galaxyOf(scene, history, o, 'gb')
  const gw = (h: number) => Math.round((h * SPECS.pane.w) / SPECS.pane.h)
  const sideW = width - 2 * PAD - gw(SIDE_GALAXY_H) - GAP
  const layout: BandLayout = sideW >= TIMELINE_MIN ? 'side' : 'compact'
  // The galaxy nested at (x, y), h tall: its own <svg>, its rules and ids its own (prefixed gb).
  const nest = (x: number, y: number, h: number) =>
    galaxy.svg.replace(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="\d+" height="\d+"/, `<svg xmlns="http://www.w3.org/2000/svg" x="${x}" y="${y}" width="${gw(h)}" height="${h}"`)
  let body: string
  let height: number
  let dropped: string[]
  if (layout === 'side') {
    const x = PAD + gw(SIDE_GALAXY_H) + GAP
    const ro = bandReadouts(history, sideW)
    const line = bandTimeline(history, { mode: 'pane', clock: o.clock }, sideW, true)
    height = Math.max(SIDE_GALAXY_H, ro.h + 8 + line.h) + 2 * PAD
    body = nest(PAD, Math.round((height - SIDE_GALAXY_H) / 2), SIDE_GALAXY_H) + `<g transform="translate(${x} ${PAD})">${ro.svg}</g><g transform="translate(${x} ${PAD + ro.h + 8})">${line.svg}</g>`
    dropped = line.dropped
  } else {
    const small = Math.max(110, Math.min(gw(COMPACT_GALAXY_H), width - 2 * PAD - GAP - 260))
    const smallH = Math.round((small * SPECS.pane.h) / SPECS.pane.w)
    const x = PAD + small + GAP
    const ro = bandReadouts(history, width - x - PAD)
    const top = Math.max(smallH, ro.h)
    const line = bandTimeline(history, { mode: 'pane', clock: o.clock }, width - 2 * PAD, false)
    height = PAD + top + 8 + line.h + PAD
    body = nest(PAD, PAD + Math.round((top - smallH) / 2), smallH) + `<g transform="translate(${x} ${PAD})">${ro.svg}</g><g transform="translate(${PAD} ${PAD + top + 8})">${line.svg}</g>`
    dropped = line.dropped
  }
  // The galaxy's corner plate (the share done) would be under 11 px at this size: the pane shows it, the band does not.
  const style = ['svg:root{width:100%;height:100%}', '.gx-svg>rect,.gx-svg>text{display:none}', '@media (prefers-reduced-motion: reduce){.mx-svg *{animation:none!important}}'].join('')
  const frame = `<path d="M14 .5H${width - 0.5}V${height - 14}L${width - 14} ${height - 0.5}H.5V14Z" fill="#060a12" stroke="#2c3a57"/>`
  const source = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" class="mx-svg"><style>${style}</style>${frame}${body}</svg>`

  return { leaf: { key: 'band:sky', source, alt: `${galaxyAlt(galaxy)} ${cosmicAlt(history)}`, width, height }, layout, dropped }
}
