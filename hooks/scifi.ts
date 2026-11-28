// The pane's sci-fi pictures (T-58; T-63 adds the xeno console's runes, sweep rings and honeycomb), as the web board draws them on its canvases: the PM as a core of neurons around
// the progress dial, its sessions as nodes on an orbit in their status hues, its agents as diamonds circling the dial,
// and a mark per status that moves its own way. Pure vector (the pane's Svg), nothing loaded, no text from the board
// inside (the orb says PM; the percent is the pane's own text beside it). Mid-tone hues that read on the light and
// the dark theme; the orb is dark in both, so its word reads on either.
//
// All motion is CSS inside each picture, under `@media (prefers-reduced-motion: reduce)` that stops it: the system's
// "reduce motion" leaves a still picture. Transform, opacity and dash offsets only, on small pictures.

import type { Status } from './sessions'

const TAU = Math.PI * 2
const CYAN = '#22b8d8'
const VIOLET = '#8b6cf0'
const LINE = '#6f8fd0'
const ORB = '#0b1120'
const ORB_EDGE = '#3fe0ff'

/** Stops every animation in the picture for the system's reduce motion; `still` stops it outright. */
const STILL = '@media (prefers-reduced-motion: reduce){*{animation:none!important}}'

const n2 = (v: number) => (Math.round(v * 100) / 100).toString()

/** A shell of neurons (a Fibonacci sphere, tilted), seen from the front: points and the links to each one's nearest. */
function shell(count: number): { points: [number, number, number][]; edges: [number, number][] } {
  const raw: [number, number, number][] = []
  for (let i = 0; i < count; i++) {
    const y = 1 - (i / (count - 1)) * 2
    const r = Math.sqrt(1 - y * y)
    const th = i * 2.399963
    raw.push([Math.cos(th) * r, y, Math.sin(th) * r])
  }
  const tilt = 0.42
  const points = raw.map(([x, y, z]) => [x, y * Math.cos(tilt) - z * Math.sin(tilt), y * Math.sin(tilt) + z * Math.cos(tilt)] as [number, number, number])
  const seen = new Set<string>()
  const edges: [number, number][] = []
  raw.forEach((p, i) => {
    raw
      .map((q, j) => [j, (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2] as const)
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
  return { points, edges }
}
const SHELL = shell(56)

/** A hue from the board: a #hex, else the track grey. */
const hueOf = (hex: string) => (/^#[0-9a-f]{3,8}$/i.test(hex) ? hex : '#9ca3af')

export type CoreNode = { hex: string; status: Status }
export type CoreAgent = { hex: string; isRunning: boolean }

/**
 * The core: a dark orb saying PM, the progress arc around it (none for a null ratio), a turning shell of neurons,
 * the sessions on an orbit linked to the core, and the agents circling it. 340 by 132.
 */
export function coreSvg(ratio: number | null, nodes: CoreNode[], agents: CoreAgent[]): string {
  const W = 340
  const H = 132
  const cx = W / 2
  const cy = H / 2
  const orb = 31
  const arcR = 37
  const rx = 150
  const ry = 50
  const shellR = 58
  const arcLen = TAU * arcR
  const done = ratio === null ? 0 : Math.max(0, Math.min(1, ratio)) * arcLen

  // The shell, in two layers (behind and in front), turning slowly about the core.
  const pt = (i: number) => SHELL.points[i]!
  const shellLines = (front: boolean) =>
    SHELL.edges
      .filter(([i, j]) => pt(i)[2] + pt(j)[2] > 0 === front)
      .map(([i, j]) => `M${n2(cx + pt(i)[0] * shellR)} ${n2(cy + pt(i)[1] * shellR)}L${n2(cx + pt(j)[0] * shellR)} ${n2(cy + pt(j)[1] * shellR)}`)
      .join('')
  const shellDots = SHELL.points
    .filter(p => p[2] > -0.1)
    .map(p => `<circle cx="${n2(cx + p[0] * shellR)}" cy="${n2(cy + p[1] * shellR)}" r="1.1"/>`)
    .join('')
  // Neurons firing: a few links that flash in turn.
  const fires = [3, 17, 29, 41, 52, 66]
    .filter(k => k < SHELL.edges.length)
    .map((k, n) => {
      const [i, j] = SHELL.edges[k]!
      return `<path class="fire" style="animation-delay:${n * 0.55}s" d="M${n2(cx + pt(i)[0] * shellR)} ${n2(cy + pt(i)[1] * shellR)}L${n2(cx + pt(j)[0] * shellR)} ${n2(cy + pt(j)[1] * shellR)}"/>`
    })
    .join('')

  // The tick ring hugging the arc.
  const ticks = Array.from({ length: 60 }, (_, k) => {
    const a = (k / 60) * TAU
    const r1 = arcR + 5
    const r2 = r1 + (k % 5 === 0 ? 4.5 : 2)
    return `M${n2(cx + Math.cos(a) * r1)} ${n2(cy + Math.sin(a) * r1)}L${n2(cx + Math.cos(a) * r2)} ${n2(cy + Math.sin(a) * r2)}`
  }).join('')

  // The sessions, evenly round the orbit from the top right; each linked to the core's rim.
  const shown = nodes.slice(0, 12)
  const sessionParts = shown
    .map((node, i) => {
      const hex = hueOf(node.hex)
      const a = -Math.PI / 2 + 0.55 + (i / Math.max(1, shown.length)) * TAU
      const x = cx + Math.cos(a) * rx
      const y = cy + Math.sin(a) * ry
      const phi = Math.atan2(y - cy, x - cx)
      const sx = cx + Math.cos(phi) * (arcR + 3)
      const sy = cy + Math.sin(phi) * (arcR + 3)
      const qx = (sx + x) / 2 - (y - sy) * 0.16
      const qy = (sy + y) / 2 + (x - sx) * 0.16
      const d = `M${n2(sx)} ${n2(sy)}Q${n2(qx)} ${n2(qy)} ${n2(x)} ${n2(y)}`
      const quiet = node.status === 'done' || node.status === 'stale'
      const link = `<path d="${d}" fill="none" stroke="${hex}" stroke-width="1.1" stroke-opacity="${quiet ? 0.3 : 0.6}"/>`
      // Data flowing to a running session; a pulse now and then down every live link.
      const flow = node.status === 'running' ? `<path class="flow" d="${d}" fill="none" stroke="${hex}" stroke-width="1.8" stroke-dasharray="3 9"/>` : ''
      const pulse = quiet ? '' : `<path class="pulse" style="animation-delay:${(i * 0.7) % 4}s" d="${d}" fill="none" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="5 400" stroke-dashoffset="5" pathLength="300"/>`
      return `${link}${flow}${pulse}<g transform="translate(${n2(x)} ${n2(y)})">${nodeFx(node.status, hex, phi)}</g>`
    })
    .join('')

  // The agents: diamonds on a ring just outside the ticks, turning.
  const agentParts = agents
    .slice(0, 8)
    .map((one, i) => {
      const a = (i / Math.max(1, agents.length)) * TAU + 0.4
      const r = arcR + 14
      const x = cx + Math.cos(a) * r
      const y = cy + Math.sin(a) * r
      return `<rect x="${n2(x - 2.6)}" y="${n2(y - 2.6)}" width="5.2" height="5.2" rx="0.6" fill="${hueOf(one.hex)}" transform="rotate(45 ${n2(x)} ${n2(y)})"${one.isRunning ? ' class="agent"' : ''}/>`
    })
    .join('')

  const style = [
    // Drawn on its own (the pane's frame), the picture fills the box it is given, so a pane narrower than W shows it
    // whole, scaled down (T-58 QA). Inside a page (docs/demo/board.html) it is no root and keeps its size.
    'svg:root{width:100%;height:100%}',
    `.spin{transform-origin:${cx}px ${cy}px;animation:spin 90s linear infinite}`,
    `.spin-r{transform-origin:${cx}px ${cy}px;animation:spin 40s linear infinite reverse}`,
    `.agents{transform-origin:${cx}px ${cy}px;animation:spin 26s linear infinite}`,
    '.fire{fill:none;stroke:' + CYAN + ';stroke-width:1.6;opacity:0;animation:fire 3.3s ease-in-out infinite}',
    '.flow{animation:flow 1.2s linear infinite}',
    '.pulse{animation:travel 4s ease-in infinite}',
    '.halo{transform-origin:' + cx + 'px ' + cy + 'px;animation:breathe 5s ease-in-out infinite}',
    '.agent{animation:blink 1.8s ease-in-out infinite}',
    '@keyframes spin{to{transform:rotate(360deg)}}',
    '@keyframes fire{0%,100%{opacity:0}8%{opacity:.95}22%{opacity:0}}',
    '@keyframes flow{to{stroke-dashoffset:-24}}',
    '@keyframes travel{0%{stroke-dashoffset:5;opacity:0}10%{opacity:.9}55%{stroke-dashoffset:-300;opacity:.9}56%,100%{stroke-dashoffset:-300;opacity:0}}',
    '@keyframes breathe{0%,100%{opacity:.55;transform:scale(1)}50%{opacity:.9;transform:scale(1.06)}}',
    '@keyframes blink{0%,100%{opacity:1}50%{opacity:.45}}',
    NODE_STYLE,
    STILL,
  ].join('')

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">` +
    `<defs><radialGradient id="g" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="${CYAN}" stop-opacity=".45"/><stop offset=".55" stop-color="${VIOLET}" stop-opacity=".16"/><stop offset="1" stop-color="${VIOLET}" stop-opacity="0"/></radialGradient>` +
    `<linearGradient id="a" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${ORB_EDGE}"/><stop offset="1" stop-color="${VIOLET}"/></linearGradient>` +
    `<radialGradient id="o" cx="50%" cy="38%" r="65%"><stop offset="0" stop-color="#18264a"/><stop offset="1" stop-color="${ORB}"/></radialGradient></defs>` +
    `<style>${style}</style>` +
    `<circle class="halo" cx="${cx}" cy="${cy}" r="${shellR + 8}" fill="url(#g)"/>` +
    `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="none" stroke="${LINE}" stroke-opacity=".45" stroke-dasharray="2 5"/>` +
    `<g class="spin"><path d="${shellLines(false)}" fill="none" stroke="${LINE}" stroke-opacity=".28" stroke-width=".8"/>` +
    `<path d="${shellLines(true)}" fill="none" stroke="${LINE}" stroke-opacity=".6" stroke-width=".8"/>` +
    `<g fill="${LINE}" fill-opacity=".85">${shellDots}</g>${fires}</g>` +
    `<g class="spin-r"><path d="${ticks}" stroke="${CYAN}" stroke-opacity=".6" stroke-width="1"/>` +
    `<path d="M${cx + arcR + 18} ${cy}A${arcR + 18} ${arcR + 18} 0 0 1 ${n2(cx + Math.cos(0.8) * (arcR + 18))} ${n2(cy + Math.sin(0.8) * (arcR + 18))}" fill="none" stroke="${VIOLET}" stroke-width="1.4" stroke-opacity=".8"/>` +
    `<path d="M${cx - arcR - 18} ${cy}A${arcR + 18} ${arcR + 18} 0 0 1 ${n2(cx - Math.cos(0.8) * (arcR + 18))} ${n2(cy - Math.sin(0.8) * (arcR + 18))}" fill="none" stroke="${VIOLET}" stroke-width="1.4" stroke-opacity=".8"/></g>` +
    sessionParts +
    `<g class="agents">${agentParts}</g>` +
    `<circle cx="${cx}" cy="${cy}" r="${arcR}" fill="none" stroke="#8f99ab" stroke-opacity=".5" stroke-width="2.4" stroke-dasharray="1.2 2.4"/>` +
    `<circle cx="${cx}" cy="${cy}" r="${arcR}" fill="none" stroke="url(#a)" stroke-width="3.4" stroke-linecap="round" stroke-dasharray="${n2(done)} ${n2(arcLen)}" transform="rotate(-90 ${cx} ${cy})"/>` +
    `<circle cx="${cx}" cy="${cy}" r="${orb}" fill="url(#o)" stroke="${ORB_EDGE}" stroke-opacity=".55"/>` +
    `<circle class="halo" cx="${cx}" cy="${cy}" r="${orb - 9}" fill="url(#g)"/>` +
    `<text x="${cx}" y="${cy + 6}" text-anchor="middle" font-family="Bahnschrift, 'Segoe UI', system-ui, sans-serif" font-size="17" font-weight="600" letter-spacing="1.5" fill="#e8f7ff">PM</text>` +
    `</svg>`
  )
}

/** Each status's motion, shared by the core's nodes and the cards' marks (centred on 0,0). */
const NODE_STYLE = [
  '.ring{animation:ping 1.8s ease-out infinite}',
  '.ring2{animation:ping 1.1s ease-out infinite}',
  '.ring2.b{animation-delay:.55s}',
  '.turn{animation:spin 1.6s linear infinite}',
  '.turn-slow{animation:spin 6s linear infinite}',
  '.sweep{animation:spin 1.4s linear infinite}',
  '.glitch{animation:glitch 2.8s steps(1) infinite}',
  '.drain{animation:drain 4.5s ease-in-out infinite}',
  '.out{animation:out 1.4s linear infinite}',
  '.out.b{animation-delay:.47s}',
  '.out.c{animation-delay:.93s}',
  '@keyframes ping{from{transform:scale(1);opacity:.9}to{transform:scale(2.2);opacity:0}}',
  '@keyframes glitch{0%,84%,100%{opacity:1;transform:none}86%{opacity:.3;transform:translateX(1px)}90%{opacity:1;transform:none}93%{opacity:.45;transform:translateX(-1px)}}',
  '@keyframes drain{0%,100%{stroke-dashoffset:14}50%{stroke-dashoffset:4}}',
  '@keyframes out{from{transform:translateX(0);opacity:1}to{transform:translateX(9px);opacity:0}}',
].join('')

/** A node's dot and its status's motion, centred on 0,0; `phi` points away from the core, for what streams outward. */
function nodeFx(status: Status, hex: string, phi = 0): string {
  const dot = `<circle r="3.4" fill="${hex}"/>`
  const glow = `<circle r="7" fill="${hex}" fill-opacity=".22"/>`
  const ring = (cls: string) => `<circle class="${cls}" r="3.4" fill="none" stroke="${hex}" stroke-width="1.2"/>`
  const deg = n2((phi * 180) / Math.PI)
  switch (status) {
    case 'running':
      return `${glow}${ring('ring')}<g class="turn"><circle cx="6.5" r="1.3" fill="${hex}"/><circle cx="-6.5" r="1.3" fill="${hex}"/></g>${dot}`
    case 'asking':
      return `${glow}${ring('ring2')}${ring('ring2 b')}${dot}`
    case 'failed':
      return `${glow}<g class="glitch"><path d="M3 -2l2.2 -1.6 0.8 -2.6M-3 -2l-2.2 -1.6 -0.8 -2.6M0 3.5l-1 2 1.4 1.8" fill="none" stroke="${hex}" stroke-width="1"/>${dot}</g>`
    case 'limit':
      return `${glow}<circle class="drain" r="5.6" fill="none" stroke="${hex}" stroke-width="1.6" stroke-dasharray="14 40" stroke-dashoffset="8" transform="rotate(-90)" pathLength="35"/>${dot}`
    case 'open':
      return `${glow}<g class="turn-slow"><circle r="5.8" fill="none" stroke="${hex}" stroke-width="1.1" stroke-dasharray="2.4 1.8 2.4 1.8 2.4 1.8 2.4 1.8 2.4 1.8 2.4 9"/></g>${dot}`
    case 'unreleased':
      return `${glow}<g transform="rotate(${deg})">${['', ' b', ' c'].map(c => `<path class="out${c}" d="M4 -2.6L6.4 0 4 2.6" fill="none" stroke="${hex}" stroke-width="1.2"/>`).join('')}</g>${dot}`
    case 'ci':
      return `${glow}<circle r="6.4" fill="none" stroke="${hex}" stroke-opacity=".4" stroke-width=".8"/><g class="sweep"><path d="M0 0L6.4 0A6.4 6.4 0 0 0 3.2 -5.54Z" fill="${hex}" fill-opacity=".5"/></g>${dot}`
    case 'waiting':
      return `${glow}<g class="turn-slow"><circle cx="6.2" r="1.4" fill="${hex}"/></g>${dot}`
    default:
      return `<circle r="3.4" fill="${hex}" fill-opacity=".75"/>`
  }
}

/** Whether a status's mark moves (and needs the surface's live frame). */
export const isMoving = (status: Status) => status !== 'done' && status !== 'stale'

// ── The xeno console (T-63): a rune per status, the sweep ring, the honeycomb ──
// Each picture stands on a dark face of its own (the core orb's), so its strokes and words read on the light and the
// dark theme alike: every hue holds 3:1 on it, its words far more than 4.5:1.

/** The dark face under the runes, rings and cells. */
export const FACE = '#0b1120'
/** The words on a face (the orb's). */
export const FACE_INK = '#e8f7ff'
const FACE_EDGE = '#3a4a6b'
const FACE_TRACK = '#3a4560'

export type RuneKind = Status | 'qa'

/**
 * Each status's rune (and QA's), on a 24 by 24 grid: the still strokes, the moving ones and how they move. A stroke
 * that starts with * is filled. core/src/web/app.js RUNES draws the same strokes on the web board (tests/scifi.test.ts
 * keeps the two alike). Shape, word and color each tell the status, so it reads without color too.
 */
export const RUNES: Record<RuneKind, { base: string[]; move: string[]; motion: string }> = {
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

/** Each motion, turning a rune's moving strokes about its centre. */
const MOTION: Record<string, string> = {
  spin: 'animation:spin 6s linear infinite',
  turn: 'animation:spin 9s linear infinite',
  fast: 'animation:spin 1.6s linear infinite',
  beat: 'animation:beat 1.2s ease-in-out infinite',
  glitch: 'animation:glitch 2.8s steps(1) infinite',
  flip: 'animation:flip 4s ease-in-out infinite',
  rise: 'animation:lift 1.6s ease-out infinite',
}
const RUNE_KEYS = [
  '@keyframes spin{to{transform:rotate(360deg)}}',
  '@keyframes beat{50%{transform:scale(.7);opacity:.5}}',
  '@keyframes glitch{0%,84%,100%{opacity:1;transform:none}86%{opacity:.3;transform:translateX(1px)}90%{opacity:1;transform:none}93%{opacity:.45;transform:translateX(-1px)}}',
  '@keyframes flip{0%,40%{transform:rotate(0deg)}50%,90%{transform:rotate(180deg)}100%{transform:rotate(360deg)}}',
  '@keyframes lift{0%{transform:translateY(2px);opacity:.35}50%{opacity:1}100%{transform:translateY(-2px);opacity:.35}}',
].join('')

/** A rune's strokes in `hex` (a checked #hex), on the 24 grid; `cls` names the moving group (none: still). */
function runeStrokes(kind: RuneKind, hex: string, cls: string): string {
  const shape = RUNES[kind] ?? RUNES.open
  const paths = (list: string[]) => list.map(d => (d.startsWith('*') ? `<path d="${d.slice(1)}" fill="${hex}" stroke="none"/>` : `<path d="${d}"/>`)).join('')
  const move = shape.move.length ? `<g${cls ? ` class="${cls}"` : ''}>${paths(shape.move)}</g>` : ''

  return `<g fill="none" stroke="${hex}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${paths(shape.base)}${move}</g>`
}

/** A status's rune on its dark hex cell, `size` square; `isMoving`, its moving strokes move (stilled for reduce motion). */
export function runeSvg(kind: RuneKind, hex: string, isMoving: boolean, size = 16): string {
  const h = hueOf(hex)
  const shape = RUNES[kind] ?? RUNES.open
  const moves = isMoving && !!shape.motion && shape.move.length > 0
  const style = moves ? `<style>.m{transform-box:view-box;transform-origin:12px 12px;${MOTION[shape.motion]}}${RUNE_KEYS}${STILL}</style>` : ''

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="-3 -3 30 30">${style}` +
    `<path d="M5.5 -1.5H18.5L26 12L18.5 25.5H5.5L-2 12Z" fill="${FACE}" stroke="${h}" stroke-opacity=".55" stroke-width="1.2"/>` +
    `<g transform="translate(12 12) scale(.78) translate(-12 -12)">${runeStrokes(kind, h, moves ? 'm' : '')}</g></svg>`
  )
}

export type StepState = 'completed' | 'in_progress' | 'pending'

/** Words for an SVG's text: only the characters that could end it escaped. */
const escapeText = (text: string) => text.replace(/[<>&"']/g, ch => `&#${ch.charCodeAt(0)};`)

/**
 * The sweep ring: a dark dial with one arc per step round it (done in the hue, the current one at half, the rest as
 * track) and, in it, `center`: the steps as text ("3/7"), a status's rune, or an agent's diamond. While it runs, a hand
 * sweeps round. 44 by 44.
 */
export function sweepSvg(steps: StepState[], hex: string, center: { text: string } | { rune: RuneKind } | 'agent', isRunning: boolean): string {
  const h = hueOf(hex)
  const c = 22
  const r = 16.5
  const n = steps.length
  const color = (s: StepState) => (s === 'completed' ? `stroke="${h}"` : s === 'in_progress' ? `stroke="${h}" stroke-opacity=".5"` : `stroke="${FACE_TRACK}"`)
  let arcs: string
  if (n <= 1) arcs = `<circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke-width="3.6" ${color(steps[0] ?? 'pending')}/>`
  else {
    const gap = Math.min(0.16, 1.6 / n)
    const at = (a: number) => `${n2(c + Math.cos(a) * r)} ${n2(c + Math.sin(a) * r)}`
    arcs = steps
      .map((s, i) => {
        const a0 = (i / n) * TAU - Math.PI / 2 + gap / 2
        const a1 = ((i + 1) / n) * TAU - Math.PI / 2 - gap / 2

        return `<path d="M${at(a0)}A${r} ${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${at(a1)}" fill="none" stroke-width="3.6" ${color(s)}/>`
      })
      .join('')
  }
  const hand = isRunning ? `<g class="hand"><path d="M${c} ${c}V${c - 13}" stroke="${h}" stroke-width="1.3"/><circle cx="${c}" cy="${c - 14.5}" r="1.8" fill="${h}"/></g>` : ''
  const middle =
    center === 'agent'
      ? `<rect x="${c - 3.6}" y="${c - 3.6}" width="7.2" height="7.2" rx=".6" fill="${h}" transform="rotate(45 ${c} ${c})"/>`
      : 'rune' in center
        ? `<g transform="translate(${c} ${c}) scale(.5) translate(-12 -12)">${runeStrokes(center.rune, h, '')}</g>`
        : `<text x="${c}" y="${c + 4}" text-anchor="middle" font-family="Bahnschrift, 'Segoe UI', system-ui, sans-serif" font-size="11.5" font-weight="600" fill="${FACE_INK}">${escapeText(center.text)}</text>`
  const style = isRunning ? `<style>.hand{transform-box:view-box;transform-origin:${c}px ${c}px;animation:spin 4s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}${STILL}</style>` : ''

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="44" height="44" viewBox="0 0 44 44">${style}` +
    `<circle cx="${c}" cy="${c}" r="21.5" fill="${FACE}" stroke="${FACE_EDGE}" stroke-width=".8"/>` +
    `<circle cx="${c}" cy="${c}" r="11" fill="none" stroke="#8f99ab" stroke-opacity=".55" stroke-dasharray="1 2.6"/>` +
    `${arcs}${hand}${middle}</svg>`
  )
}

export type CombCell = { kind: RuneKind; hex: string; isLit: boolean }

/**
 * The honeycomb: the three figures' cells, two up and one set down between them, each a dark hex with its rune; a cell
 * whose figure is zero is dimmed. The figures themselves are the pane's Text beside it. 134 by 72.
 */
export function combSvg(cells: CombCell[]): string {
  const R = 25
  const hexAt = (x: number, y: number, r: number) =>
    `M${n2(x - r)} ${y}L${n2(x - r / 2)} ${n2(y - r * 0.866)}H${n2(x + r / 2)}L${n2(x + r)} ${y}L${n2(x + r / 2)} ${n2(y + r * 0.866)}H${n2(x - r / 2)}Z`
  const at = [
    [27, 23],
    [67, 46],
    [107, 23],
  ] as const
  const parts = cells
    .slice(0, 3)
    .map((cell, i) => {
      const [x, y] = at[i]!
      const h = cell.isLit ? hueOf(cell.hex) : '#8f99ab'

      return (
        `<g${cell.isLit ? '' : ' opacity=".6"'}><path d="${hexAt(x, y, R)}" fill="${FACE}" stroke="${h}" stroke-width="1.3"/>` +
        `<path d="${hexAt(x, y, R - 4)}" fill="none" stroke="${h}" stroke-opacity=".4" stroke-dasharray="1.5 3"/>` +
        `<g transform="translate(${x} ${y}) scale(.62) translate(-12 -12)">${runeStrokes(cell.kind, h, '')}</g></g>`
      )
    })
    .join('')

  return `<svg xmlns="http://www.w3.org/2000/svg" width="134" height="72" viewBox="0 0 134 72">${parts}</svg>`
}

/** A session's mark: its status's rune on its cell, moving its own way (T-63; T-58 drew a node), 16 by 16. */
export function markSvg(hex: string, status: Status): string {
  return runeSvg(status, hex, isMoving(status), 16)
}

/** An agent's mark: the session mark's size, as a diamond; running, it pulses. */
export function diamondSvg(hex: string, isRunning: boolean): string {
  const h = hueOf(hex)
  const pulse = isRunning
    ? `<style>.p{animation:p 1.8s ease-out infinite;transform-origin:0 0}@keyframes p{from{opacity:.9;transform:rotate(45deg) scale(1)}to{opacity:0;transform:rotate(45deg) scale(2)}}${STILL}</style><rect class="p" x="-3" y="-3" width="6" height="6" fill="none" stroke="${h}" stroke-width="1.1" transform="rotate(45)"/>`
    : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="-8 -8 16 16">${pulse}<rect x="-2.8" y="-2.8" width="5.6" height="5.6" rx="0.6" fill="${h}" transform="rotate(45)"/></svg>`
}
