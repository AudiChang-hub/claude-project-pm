// The pane's sci-fi pictures (T-58), as the web board draws them on its canvases: the PM as a core of neurons around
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

/** A session's mark on its card: its status's hue and motion, 16 by 16. */
export function markSvg(hex: string, status: Status): string {
  const motion = isMoving(status) ? `<style>${NODE_STYLE}@keyframes spin{to{transform:rotate(360deg)}}${STILL}</style>` : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="-8 -8 16 16">${motion}${nodeFx(status, hueOf(hex))}</svg>`
}

/** An agent's mark: the session mark's size, as a diamond; running, it pulses. */
export function diamondSvg(hex: string, isRunning: boolean): string {
  const h = hueOf(hex)
  const pulse = isRunning
    ? `<style>.p{animation:p 1.8s ease-out infinite;transform-origin:0 0}@keyframes p{from{opacity:.9;transform:rotate(45deg) scale(1)}to{opacity:0;transform:rotate(45deg) scale(2)}}${STILL}</style><rect class="p" x="-3" y="-3" width="6" height="6" fill="none" stroke="${h}" stroke-width="1.1" transform="rotate(45)"/>`
    : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="-8 -8 16 16">${pulse}<rect x="-2.8" y="-2.8" width="5.6" height="5.6" rx="0.6" fill="${h}" transform="rotate(45)"/></svg>`
}
