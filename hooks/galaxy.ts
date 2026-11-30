// The board's core as a galaxy seen from above (T-73): the PM is the black hole at the centre, its accretion disk lit
// as far as the work is done, and every session, agent and open work item a body of its own kind, moving its own way.
// Each body, ring and motion stands for one real state: nothing in it is decoration (no starfield). Shape, size and
// motion tell the kinds apart, so it reads without color too.
//
// One generator for the pane and the web board. Pure vector, no script, CSS animation of transform and opacity only,
// drawn on a dark space of its own so it reads on the light and the dark theme alike. Every word in it is escaped
// (escapeText) and no value from the board is a color: the hues are the galaxy's own.
//
// The pane draws it as a picture whose orbits carry on where they were when it is drawn again (the delays come from
// the clock, `clock`); the web board inlines it and sets the clock itself (--gx-t), and adds hover, click, keyboard
// and the info card around it (core/src/web/app.js).

import type { AgentState, Cosmos } from '../types'
import { t } from './messages'
import type { MessageKey } from './messages'
import { isAgentId, isSameId } from './qa'
import type { OpenKind } from './qa'
import type { Status } from './sessions'

const TAU = Math.PI * 2
const n2 = (v: number) => (Math.round(v * 100) / 100).toString()
const mod = (a: number, b: number) => ((a % b) + b) % b

/** Words for an SVG's text: only the characters that could end it escaped (hooks/scifi.ts does the same). */
export const escapeText = (text: string) => String(text).replace(/[<>&"']/g, ch => `&#${ch.charCodeAt(0)};`)

/** The galaxy's own hues, on its dark space (the same in both themes): every shape 3:1 on the space, every word 4.5:1. */
export const GALAXY_HUES = {
  space: '#060a12',
  face: '#0b1120',
  edge: '#2c3a57',
  guide: '#243049',
  ink: '#e8f7ff',
  dim: '#9aa5bb',
  track: '#6b789a',
  lime: '#c4f550',
  run: '#3fe0ff',
  ask: '#f5b44a',
  fail: '#ff8a8a',
  ci: '#bba6ff',
  stop: '#f0a088',
  white: '#f4f8ff',
  giant: '#ff9f6b',
  dwarf: '#ff8f70',
  planet: '#9fc3ff',
} as const
const C = GALAXY_HUES

// ── The kinds of body and the five classes they fall in ──

export type BodyType =
  | 'blackhole'
  | 'singularity'
  | 'star'
  | 'redgiant'
  | 'reddwarf'
  | 'satellite'
  | 'comet'
  | 'beacon'
  | 'supernova'
  | 'cracked'
  | 'ringed'
  | 'nursery'
  | 'pulsar'
  | 'whitedwarf'
  | 'browndwarf'
  | 'planet'
  | 'belt'
  | 'cluster'

/** doing: working; ask: waiting on you; broken; pickup: to be picked up; parked: stopped (or running elsewhere). */
export type BodyClass = 'doing' | 'ask' | 'broken' | 'pickup' | 'parked' | 'core' | 'item' | 'history' | 'fold'

export const BODY_CLASS: Record<BodyType, BodyClass> = {
  blackhole: 'core',
  singularity: 'core',
  star: 'doing',
  redgiant: 'doing',
  reddwarf: 'doing',
  satellite: 'doing',
  comet: 'doing',
  beacon: 'ask',
  supernova: 'broken',
  cracked: 'broken',
  ringed: 'pickup',
  nursery: 'pickup',
  pulsar: 'parked',
  whitedwarf: 'parked',
  browndwarf: 'parked',
  planet: 'item',
  belt: 'history',
  cluster: 'fold',
}

/** Each kind's name in the language the mod speaks now. */
export const bodyName = (type: BodyType) => t(`galaxy.type.${type}` as MessageKey)
/** Each class's word (none for the core, the items, the belt and a cluster). */
export const classWord = (cls: BodyClass) => (['doing', 'ask', 'broken', 'pickup', 'parked'].includes(cls) ? t(`galaxy.cls.${cls}` as MessageKey) : '')

/** A session's body by its status: running (a red giant once at its hand-over threshold), in the background, … */
export function sessionBody(status: Status, isHandoff: boolean): BodyType {
  switch (status) {
    case 'running':
      return isHandoff ? 'redgiant' : 'star'
    case 'waiting':
      return 'reddwarf'
    case 'asking':
      return 'beacon'
    case 'failed':
      return 'supernova'
    case 'ci':
      return 'pulsar'
    case 'open':
    case 'limit':
      return 'browndwarf'
    // Delivered and still in sight (it owns open work): done, not handed in yet.
    default:
      return 'whitedwarf'
  }
}

/** An agent's body by its state; a done or dropped one is none (the comet goes once it is done). */
export function agentBody(state: AgentState): BodyType | null {
  switch (state) {
    case 'running':
      return 'comet'
    case 'decide':
      return 'beacon'
    case 'verify':
      return 'whitedwarf'
    case 'failed':
    case 'lost':
      return 'supernova'
    default:
      return null
  }
}

/** An open item's body by its kind: a planet, ringed while QA is due, cracked when QA failed; unassigned, the nursery. */
export function itemBody(kind: OpenKind): BodyType {
  return kind === 'qaAwaiting' ? 'ringed' : kind === 'qaFailed' ? 'cracked' : kind === 'unassigned' ? 'nursery' : 'planet'
}

// ── What a galaxy is drawn from ──

/** A session in sight: `said` its last report, `next` what is next, `time` how long ago, `codes` the items it owns. */
export type CosmosSession = { ref: string; name: string; status: Status; isHandoff: boolean; background: number; said: string; next: string; time: string; codes: string[] }
/** An agent the PM started, listed. */
export type CosmosAgent = { ref: string; name: string; state: AgentState; said: string; time: string }
/** An open work item: `uid` names it among every project shown, `owner` its owner's id (a session's, `agent:…`, or null), `ownerName` as people read it. */
export type CosmosItem = { uid: string; code: string; title: string; kind: OpenKind; owner: string | null; ownerName: string; said: string }
/** `ratio`: the share of work items done (null with nothing to count); `done`: how many are closed. */
export type CosmosInput = { sessions: CosmosSession[]; agents: CosmosAgent[]; items: CosmosItem[]; done: number; ratio: number | null }

/** What a body's card says: kind, title and code, owner, last report, next step and time; '' for nothing to say. */
export type CosmosCard = { what: string; title: string; code: string; owner: string; said: string; next: string; time: string }
type Ring = 'inner' | 'outer' | 'local' | 'center' | 'comet' | 'nursery'
/** A body: `key` names it in the picture (a short hash, never an id), `ref` the session or agent it is (for programs). */
export type CosmosBody = {
  key: string
  ref: string | null
  type: BodyType
  ring: Ring
  name: string
  word: string
  card: CosmosCard
  host?: string
  sats?: number
  count?: number
  more?: number
  doing?: boolean
  isAgent?: boolean
}
export type CosmosScene = { bodies: CosmosBody[]; ratio: number | null; done: number; doing: number; isEmpty: boolean }

/** A short key for a body: an FNV hash of what it is, so no id reaches the picture or the page. */
export function bodyKey(kind: string, ref: string): string {
  let h = 2166136261
  for (const ch of `${kind}:${ref}`) h = Math.imul(h ^ ch.codePointAt(0)!, 16777619) >>> 0

  return `${kind}${h.toString(36)}`
}

/** Every body a state draws, by kind and ring, each with its card. */
export function cosmosScene(input: CosmosInput): CosmosScene {
  const bodies: CosmosBody[] = []
  const blank = (text: string) => text.trim()
  for (const s of input.sessions) {
    const type = sessionBody(s.status, s.isHandoff)
    const word = s.isHandoff && s.status === 'running' ? t('galaxy.word.handoff') : t(`status.${s.status}.label` as MessageKey)
    bodies.push({
      key: bodyKey('s', s.ref),
      ref: s.ref,
      type,
      ring: BODY_CLASS[type] === 'doing' ? 'inner' : 'outer',
      name: s.name,
      word,
      sats: type === 'reddwarf' ? Math.max(1, s.background) : 0,
      card: { what: t('galaxy.what.session'), title: s.name, code: s.codes.join(t('list.joiner')), owner: '', said: blank(s.said), next: blank(s.next), time: s.time },
    })
  }
  for (const a of input.agents) {
    const type = agentBody(a.state)
    if (!type) continue
    const code = /^\s*(T-\d+)/i.exec(a.name)?.[1] ?? ''
    const title = a.name.replace(/^\s*T-\d+\s*/i, '') || a.name
    bodies.push({
      key: bodyKey('a', a.ref),
      ref: a.ref,
      type,
      ring: type === 'comet' ? 'comet' : 'outer',
      name: a.name,
      word: t(`agent.state.${a.state}` as MessageKey),
      isAgent: true,
      card: { what: t('galaxy.what.agent'), title, code: code.toUpperCase(), owner: t('galaxy.ownerPm'), said: blank(a.said), next: '', time: a.time },
    })
  }
  const live = bodies.filter(b => !b.isAgent)
  const unassigned = input.items.filter(i => i.kind === 'unassigned')
  for (const it of input.items.filter(i => i.kind !== 'unassigned')) {
    const type = itemBody(it.kind)
    const host = it.owner && !isAgentId(it.owner) ? live.find(b => isSameId(b.ref, it.owner)) : undefined
    const word = t(`galaxy.word.${it.kind}` as MessageKey)
    bodies.push({
      key: bodyKey('i', it.uid),
      ref: null,
      type,
      ring: host ? 'local' : 'center',
      host: host?.key,
      name: `${it.code} ${it.title}`,
      word,
      card: { what: t('galaxy.what.item'), title: it.title, code: it.code, owner: it.ownerName, said: blank(it.said), next: it.kind === 'normal' ? '' : t(`galaxy.next.${it.kind}` as MessageKey), time: '' },
    })
  }
  if (unassigned.length) {
    bodies.push({
      key: 'nursery',
      ref: null,
      type: 'nursery',
      ring: 'nursery',
      name: t('galaxy.word.nurseryName', { n: unassigned.length }),
      word: t('galaxy.word.unassigned'),
      count: unassigned.length,
      card: {
        what: t('galaxy.what.items', { n: unassigned.length }),
        title: unassigned.map(i => `${i.code} ${i.title}`).join(t('list.joiner')),
        code: unassigned.map(i => i.code).join(t('list.joiner')),
        owner: t('galaxy.ownerNone'),
        said: '',
        next: t('galaxy.next.unassigned'),
        time: '',
      },
    })
  }
  const doing = bodies.filter(b => BODY_CLASS[b.type] === 'doing').length

  return { bodies, ratio: input.ratio, done: input.done, doing, isEmpty: bodies.length === 0 }
}

// ── The memory of the phase (T-73): when the galaxy last became one, or went back to the singularity ──

export type { Cosmos }

/** The phase a ledger is in: a galaxy while any work item is open. */
export function phaseOf(ledger: readonly { status: string }[]): Cosmos['phase'] {
  return ledger.some(i => i.status === 'open') ? 'galaxy' : 'singularity'
}

/**
 * The cosmos after a write of the ledger: the same while its phase holds; a new one, since `now`, when the write
 * opened the first item (the big bang) or closed the last (the big crunch). `lastOpen` is how many were open on the
 * galaxy's side: after the bang, before the crunch.
 */
export function cosmosAfter(kept: Cosmos | undefined, before: readonly { status: string }[], after: readonly { status: string }[], now: number): Cosmos {
  const open = (list: readonly { status: string }[]) => list.filter(i => i.status === 'open').length
  const was: Cosmos = kept && (kept.phase === 'galaxy' || kept.phase === 'singularity') ? kept : { phase: phaseOf(before), since: 0, lastOpen: open(before) }
  const phase = phaseOf(after)
  if (phase === was.phase) return was

  return { phase, since: now, lastOpen: phase === 'galaxy' ? open(after) : open(before) }
}

/** A cosmos as read from a file: anything else is none. */
export function cosmosOf(value: unknown): Cosmos | undefined {
  const c = value as Cosmos | undefined
  if (!c || typeof c !== 'object' || (c.phase !== 'galaxy' && c.phase !== 'singularity')) return undefined

  return { phase: c.phase, since: Number.isFinite(c.since) ? Number(c.since) : 0, lastOpen: Number.isFinite(c.lastOpen) ? Math.max(0, Math.round(Number(c.lastOpen))) : 0 }
}

/** How long the big bang and the big crunch play, in seconds. */
export const ONE_SHOT_S = 4

// ── Geometry: the pane's (and the web board's at phone width), the web board's ──

type Spec = {
  w: number
  h: number
  k: number
  inner: [number, number]
  outer: [number, number]
  center: [number, number]
  belt: [number, number]
  disk: [number, number]
  comet: [number, number, number]
  shell: number
  /** How many bodies not needing you are drawn before the rest fold into a cluster. */
  maxRest: number
  labels: boolean
  hit: number
}
export const SPECS: Record<'pane' | 'web', Spec> = {
  pane: { w: 428, h: 236, k: 1, inner: [106, 47], outer: [174, 90], center: [62, 25], belt: [44, 16], disk: [27, 8.5], comet: [146, -14, 0.34], shell: 34, maxRest: 6, labels: false, hit: 15 },
  web: { w: 900, h: 470, k: 1.55, inner: [205, 90], outer: [345, 178], center: [112, 45], belt: [78, 28], disk: [48, 15], comet: [285, -14, 0.34], shell: 60, maxRest: 14, labels: true, hit: 17 },
}
const OUTER_SLOTS = [-90, -48, -8, 32, 72, 112, 152, 192, -128, -70, -28, 12, 52, 92, 132, 172]
const NURSERY_AT = -150
/** The bodies that need you never fold into a cluster. */
const ATTENTION = new Set<BodyType>(['beacon', 'supernova', 'cracked', 'ringed', 'nursery'])
const REST_ORDER: BodyType[] = ['redgiant', 'star', 'comet', 'reddwarf', 'pulsar', 'whitedwarf', 'browndwarf']
const OUTER_ORDER: BodyType[] = ['beacon', 'supernova', 'cluster', 'pulsar', 'whitedwarf', 'browndwarf']
/** The order the pane's buttons and the alt text name the bodies in: what needs you first. */
export const BODY_PRIORITY: BodyType[] = ['beacon', 'supernova', 'cracked', 'ringed', 'nursery', 'redgiant', 'comet', 'star', 'reddwarf', 'pulsar', 'whitedwarf', 'browndwarf', 'cluster', 'planet']
const SIZE: Partial<Record<BodyType, number>> = { star: 10, redgiant: 12, reddwarf: 9, beacon: 13, supernova: 12.5, pulsar: 17, whitedwarf: 8, browndwarf: 6, planet: 3, ringed: 8, cracked: 7, nursery: 16, cluster: 11, comet: 6 }
/**
 * Past this many bodies the picture is dense: every body still moves, but a star shows one planet and a red dwarf one
 * satellite (the rest counted), the stars' coronas hold still and the planets go round more slowly (the CPU); what does
 * not fit is folded into clusters.
 */
const DENSE_AFTER = 12
/**
 * Every motion steps on one grid of FPS a second, from one clock: the picture changes at most FPS times a second, all
 * its moving parts at once, so it is painted again that often and no more (the CPU), and still reads as smooth.
 */
const FPS = 12
/**
 * The web board's grid (T-73 QA): inlined in the page, each moving part is a layer of its own and every step makes the
 * page paint and lay out its layers again, which costs more there than in the pane's picture. So the web board steps
 * all its motions 8 times a second, 6 once the picture is dense, every lap, delay and step exactly on that grid (one
 * paint per step for the whole picture): measured under the board's CSP, that keeps its main thread and the browser's
 * CPU under v1.3.3's.
 */
const WEB_FPS = 8
const DENSE_WEB_FPS = 6
/** Three decimals: a delay on a grid of 6 or 8 a second stays on it (two would put some steps a few ms off). */
const n3 = (v: number) => (Math.round(v * 1000) / 1000).toString()
const onGrid = (seconds: number, fps = FPS) => Math.round(seconds * fps) / fps
/**
 * The web board's laps (T-83): a whole number of steps that is also a whole number of milliseconds, so the lap the page
 * reads is the lap exactly (an eighth of a second on the grid of 8; half a second on the grid of 6, where a lap such as
 * 1.667 s is 0.33 ms over its ten steps, and every lap carries its part further off the grid: 0.7 s an hour).
 */
const lapUnit = (fps: number) => {
  let k = 1
  while ((1000 * k) % fps) k++

  return k / fps
}
const onLap = (seconds: number, fps: number) => Math.max(lapUnit(fps), Math.round(seconds / lapUnit(fps)) * lapUnit(fps))
/** How many steps a turn of `T` seconds takes on the grid. */
const stepCount = (T: number, fps = FPS) => Math.max(1, Math.round(T * fps))

// ── The galaxy's fixed rules (T-73 QA): the same for the pane, whose picture carries them in a <style> of its own, and
// the web board, whose policy (core/src/http.ts) takes no inline style: there they are in core/src/web/app.css, word for
// word (core/test/galaxy.spec.ts checks it), and each moving part's own figures come as data-gx-* the page sets as CSS
// variables through the CSSOM (core/src/web/app.js). ──

const RING_CSS = '.gx-ring{opacity:0}.gx-body:focus{outline:none}.gx-body:focus-visible .gx-ring,.gx-body.is-held .gx-ring{opacity:1}'
// Hovering, focusing or opening a body holds its own orbit (the pane's frame does :hover too).
const HOLD_CSS = '.gx-orb:hover,.gx-orb:hover>g>.gx-orb-r,.gx-orb:focus-within,.gx-orb:focus-within>g>.gx-orb-r,.gx-orb.is-held,.gx-orb.is-held>g>.gx-orb-r{animation-play-state:paused!important}'
const KEYFRAMES_CSS = [
  // From 0 explicitly: an orbit's own transform (its phase, for a still picture) must not be where its turn starts.
  '@keyframes gx-spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}@keyframes gx-spinr{from{transform:rotate(0deg)}to{transform:rotate(-360deg)}}',
  '@keyframes gx-ping{0%{transform:scale(1);opacity:.95}100%{transform:scale(2.5);opacity:0}}',
  '@keyframes gx-blink{0%{opacity:1}50%{opacity:.25}}',
  '@keyframes gx-jit{0%,75%,86.11%,100%{transform:none}77.78%{transform:translate(1.6px,-.6px)}80.56%{transform:translate(-1.5px,.5px)}83.33%{transform:translate(.9px,0)}}',
  '@keyframes gx-swell{from{transform:scale(1)}to{transform:scale(1.16)}}',
  '@keyframes gx-breathe{from{transform:scale(1);opacity:.75}to{transform:scale(1.35);opacity:1}}',
]
// One-shot: the bang and the crunch (fill both: before its delay the start, after it the end). Off, the fx are not drawn.
const ONE_SHOT_CSS = [
  '.gx-fx{display:none}.is-bang .gx-fx-bang,.is-crunch .gx-fx-crunch{display:inline}',
  '.is-bang .gx-flare{opacity:0;animation:gx-out .6s ease-in both}@keyframes gx-out{from{transform:none;opacity:1}to{transform:scale(2.4);opacity:0}}',
  '.gx-flash{opacity:0}.is-bang .gx-flash,.is-crunch .gx-flash{animation:gx-flash .9s ease-out both}@keyframes gx-flash{0%{transform:scale(.2);opacity:1}100%{transform:scale(16);opacity:0}}',
  '.gx-shock{opacity:0}.is-bang .gx-shock{animation:gx-shock 1.6s ease-out both}@keyframes gx-shock{0%{transform:scale(1);opacity:.95}100%{transform:scale(22);opacity:0}}',
  '.gx-deb{opacity:0}.is-bang .gx-deb{animation:gx-deb 1.3s cubic-bezier(.15,.7,.3,1) both}@keyframes gx-deb{0%{transform:scale(0);opacity:1}75%{opacity:.85}100%{transform:scale(1);opacity:0}}',
  '.is-bang .gx-core{animation:gx-grow 1.1s cubic-bezier(.2,.9,.3,1.15) .65s both}.is-bang .gx-part{animation:gx-grow 1.1s cubic-bezier(.2,.9,.3,1.15) both}@keyframes gx-grow{0%{transform:scale(0) rotate(-40deg);opacity:0}100%{transform:none;opacity:1}}',
  '.gx-fall,.gx-shrink{opacity:0}.is-crunch .gx-fall{animation:gx-fall 1.8s cubic-bezier(.55,0,.9,.4) both}.is-crunch .gx-shrink{animation:gx-fall .8s ease-in both}@keyframes gx-fall{0%{transform:none;opacity:1}85%{opacity:1}100%{transform:rotate(230deg) scale(0);opacity:0}}',
]
const APPEAR_CSS = '@keyframes gx-appear{0%{transform:scale(0);opacity:0}100%{transform:none;opacity:1}}'
/** When the singularity comes back in a crunch: `s` seconds after it began. */
const appearCss = (s: number) => `.is-crunch .gx-single{animation:gx-appear .8s ease-out ${n2(s)}s both}`
const APPEAR_AT = 2.45
/** The motions a part of the picture can have, each a keyframes above; `alt`: there and back. */
const MOVES = { spin: false, spinr: false, swell: true, ping: false, jit: false, jit8: false, jit6: false, blink: false, breathe: true } as const
type MoveName = keyof typeof MOVES
/**
 * The shake of a 3 s lap on a grid of `fps` a second: still, then three poses a step each from about three quarters in
 * (gx-jit is the one of 12 a second, the pane's).
 */
const jitKeyframes = (fps: number) => {
  const pc = (s: number) => `${n2((s / 3) * 100)}%`
  const a = Math.round(2.25 * fps) / fps
  const end = a + 4 / fps

  return `@keyframes gx-jit${fps}{${[...new Set(['0%', pc(a), end >= 3 ? '100%' : pc(end), '100%'])].join(',')}{transform:none}${pc(a + 1 / fps)}{transform:translate(1.6px,-.6px)}${pc(a + 2 / fps)}{transform:translate(-1.5px,.5px)}${pc(a + 3 / fps)}{transform:translate(.9px,0)}}`
}

/** The rules both the pane's picture and the web board have. */
export const GALAXY_CSS: readonly string[] = [RING_CSS, HOLD_CSS, ...KEYFRAMES_CSS, ...ONE_SHOT_CSS, APPEAR_CSS]
/**
 * The web board's own: its bodies are buttons, its one-shots play from when the page puts the class on, and each moving
 * part takes its motion from its data-gx (which keyframes) and its figures from the variables the page sets from its
 * data-gx-d (a lap), -n (its steps), -o (where in it, the board's clock --gx-t taken off) and -at (a one-shot's delay).
 */
export const GALAXY_WEB_CSS: readonly string[] = [
  '.gx-body{cursor:pointer}',
  appearCss(APPEAR_AT),
  jitKeyframes(WEB_FPS),
  jitKeyframes(DENSE_WEB_FPS),
  ...(Object.entries(MOVES) as [MoveName, boolean][]).map(([name, alt]) => `[data-gx=${name}]{animation:gx-${name} var(--gx-d) steps(var(--gx-n)) var(--gx-o) infinite${alt ? ' alternate' : ''}}`),
  '.is-bang [data-gx-at],.is-crunch [data-gx-at]{animation-delay:var(--gx-at)}',
]
/** How long a lap takes, seconds: working bodies on the inner ring; everything else on the outer ring, slowly drifting. */
const LAP = { inner: 60, outer: 240, centre: 36, comet: 30, planet: 12, planetSlow: 30, planetDense: 24, satellite: 6, belt: 360 } as const

// The neural shell of v1.3.3's core (hooks/scifi.ts), turning round the black hole: front and back links as paths.
const SHELL = (() => {
  const count = 56
  const raw: [number, number, number][] = []
  for (let i = 0; i < count; i++) {
    const y = 1 - (i / (count - 1)) * 2
    const r = Math.sqrt(1 - y * y)
    const th = i * 2.399963
    raw.push([Math.cos(th) * r, y, Math.sin(th) * r])
  }
  const tilt = 0.42
  const pts = raw.map(([x, y, z]) => [x, y * Math.cos(tilt) - z * Math.sin(tilt), y * Math.sin(tilt) + z * Math.cos(tilt)] as [number, number, number])
  const seen = new Set<string>()
  const edges: [number, number][] = []
  raw.forEach((p, i) =>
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
      }),
  )

  return { pts, edges }
})()
const shellPath = (front: boolean, R: number) =>
  SHELL.edges
    .filter(([i, j]) => SHELL.pts[i]![2] + SHELL.pts[j]![2] > 0 === front)
    .map(([i, j]) => `M${n2(SHELL.pts[i]![0] * R)} ${n2(SHELL.pts[i]![1] * R)}L${n2(SHELL.pts[j]![0] * R)} ${n2(SHELL.pts[j]![1] * R)}`)
    .join('')

/** How long the shell takes to turn once: slower with nothing running, faster the more there is (T-73). */
export function shellSeconds(doing: number): number {
  return doing <= 0 ? 90 : doing === 1 ? 60 : doing <= 3 ? 45 : 30
}

// ── Drawing ──

export type GalaxyOptions = {
  /** pane: a picture of its own (reduce motion stills it); web: inlined in the board, which sets --gx-t and the motion. */
  mode: 'pane' | 'web'
  /** Prefixes every id and keyframe, so two pictures in one page do not meet. */
  id: string
  /** The pane's clock, seconds: each orbit's delay comes from it, so a redrawn picture carries on where it was. */
  clock?: number
  /** The pane only: the big bang or crunch, `age` seconds in; the web board always has both, played by a class. */
  oneShot?: { kind: 'bang' | 'crunch'; age: number }
  /** How many items were open on the galaxy's side of the last change (Cosmos.lastOpen): what the crunch pulls in. */
  lastOpen?: number
  /** The web board: bodies are buttons (tab, Enter), each with its own focus ring. */
  isInteractive?: boolean
  /**
   * The project's history (T-80, hooks/cosmic.ts): `back` drawn behind the bodies inside the frame (centred on it),
   * `below` a picture of the same width under the galaxy, `css` the rules they need (the pane's picture only).
   * `isUnder` (the web board): the history is a picture of its own under this one (hooks/cosmic.ts backdropPicture), so
   * the frame is left unfilled and the space shows from it: each step of the galaxy then paints its own picture only.
   */
  cosmic?: { back: string; below?: { h: number; svg: string }; css?: readonly string[]; isUnder?: boolean }
}

export type Galaxy = { svg: string; bodies: CosmosBody[]; isSingular: boolean }

/** A body as the picture says it: kind, word and name, for its <title> and the pane's alt. */
export const bodyTip = (b: CosmosBody) => t('galaxy.tip', { type: bodyName(b.type), word: b.word, name: b.name })

/** The galaxy of `scene` at `specName`'s size: its SVG, and the bodies it shows (folded ones as their cluster), what needs you first. */
export function galaxySvg(scene: CosmosScene, specName: 'pane' | 'web', o: GalaxyOptions): Galaxy {
  const spec = SPECS[specName]
  const { k, w, h } = spec
  const id = o.id.replace(/[^a-z0-9-]/gi, '')
  const isWeb = o.mode === 'web'
  const clock = o.clock ?? 0

  /**
   * The web board's delays all count from its clock (--gx-t, the time it was drawn, T-83), an orbit's and every other
   * motion's alike: each part then carries on where it was when the picture is drawn again, and all of them change frame
   * on the same steps whatever the clock says.
   */
  const fromClock = (s: number) => `calc(${n3(s)}s - var(--gx-t,0s))`
  /** An orbit's delay: from the pane's clock, or from the board's (--gx-t). */
  const orbitDelay = (offset: number, period: number) => (isWeb ? fromClock(-onGrid(mod(offset, period), fps)) : `${n2(-onGrid(mod(offset + clock, period)))}s`)
  /** A delay that is not an orbit's: on the web board's grid there. */
  const delayOf = (s: number) => (isWeb ? fromClock(onGrid(s, fps)) : `${n2(s)}s`)
  /**
   * A part's motion: keyframes `name`, `d` seconds a lap in `n` steps, from `o` (a delay). The pane's picture says it in
   * a style attribute; the web board's in data-gx-*, which the page turns into CSS variables (its CSP: no inline style).
   */
  const move = (name: MoveName, d: number, n: number, o?: string) => {
    if (!isWeb) return ` style="animation:gx-${name} ${n2(d)}s steps(${n}) ${o ? `${o} ` : ''}infinite${MOVES[name] ? ' alternate' : ''}"`
    // The web board's grid: a lap of whole steps said exactly (a blink's half too, where it changes), the shake of that
    // grid, and a delay from the board's clock.
    const lap = name === 'jit' ? d : name === 'blink' ? 2 * onLap(d / 2, fps) : onLap(d, fps)
    const steps = n === 1 ? 1 : stepCount(lap, fps)
    const shown: MoveName = name === 'jit' && fps !== FPS ? (`jit${fps}` as MoveName) : name

    return ` data-gx="${shown}" data-gx-d="${n3(lap)}s" data-gx-n="${steps}" data-gx-o="${o ?? fromClock(0)}"`
  }
  /** A turn about the body's own centre: `T` seconds a lap. */
  const spin = (T: number) => move('spin', T, stepCount(T, fps), isWeb ? fromClock(0) : '0s')
  /**
   * An ellipse orbit: a frame flattened to the ellipse turns, and the body turns back and unflattens, so it stays round
   * and upright. Still, it stands at its phase.
   */
  const orbit = (rx: number, ry: number, T: number, phase: number, inner: string, isStill: boolean) => {
    const at = isWeb ? phase : phase + clock
    const deg = (mod(at, T) / T) * 360
    const flat = ry / rx
    const delay = orbitDelay(phase, T)

    return `<g transform="scale(1 ${n2(flat)})"><g class="gx-orb" transform="rotate(${n2(deg)})"${isStill ? '' : move('spin', T, stepCount(T, fps), delay)}><g transform="translate(${n2(rx)} 0)"><g class="gx-orb-r" transform="rotate(${n2(-deg)})"${isStill ? '' : move('spinr', T, stepCount(T, fps), delay)}><g transform="scale(1 ${n2(1 / flat)})">${inner}</g></g></g></g></g>`
  }
  const rays = (n: number, r0: number, r1: number) =>
    Array.from({ length: n }, (_, i) => {
      const a = (i / n) * TAU
      return `M${n2(Math.cos(a) * r0)} ${n2(Math.sin(a) * r0)}L${n2(Math.cos(a) * r1)} ${n2(Math.sin(a) * r1)}`
    }).join('')
  const plate = (x: number, y: number, text: string, { size = 12, anchor = 'middle', fill = C.ink as string, weight = 400 } = {}) => {
    const wide = [...text].reduce((s, ch) => s + (ch.charCodeAt(0) > 0x2e7f ? size : size * 0.58), 0)
    const x0 = anchor === 'middle' ? x - wide / 2 : anchor === 'end' ? x - wide : x

    return `<rect x="${n2(x0 - 4)}" y="${n2(y - size)}" width="${n2(wide + 8)}" height="${n2(size + 6)}" rx="2" fill="${C.space}" fill-opacity=".92"/><text x="${n2(x)}" y="${n2(y)}" text-anchor="${anchor}" font-family="'Segoe UI','Microsoft JhengHei',system-ui,sans-serif" font-size="${size}" font-weight="${weight}" fill="${fill}">${escapeText(text)}</text>`
  }

  // Fold: what needs you never folds; past maxRest the rest go into a working or a parked cluster.
  const all = scene.bodies
  const rest = all.filter(b => !ATTENTION.has(b.type) && b.ring !== 'local' && b.ring !== 'center').sort((a, b) => REST_ORDER.indexOf(a.type) - REST_ORDER.indexOf(b.type))
  const shownRest = new Set(rest.slice(0, spec.maxRest).map(b => b.key))
  const folded = rest.filter(b => !shownRest.has(b.key))
  const bodies: CosmosBody[] = all.filter(b => ATTENTION.has(b.type) || shownRest.has(b.key) || b.ring === 'local' || b.ring === 'center').map(b => ({ ...b }))
  const cluster = (key: string, list: CosmosBody[], isDoing: boolean): CosmosBody => ({
    key,
    ref: null,
    type: 'cluster',
    ring: isDoing ? 'inner' : 'outer',
    doing: isDoing,
    count: list.length,
    name: t(isDoing ? 'galaxy.word.foldDoing' : 'galaxy.word.foldParked', { n: list.length }),
    word: bodyName('cluster'),
    card: { what: t('galaxy.what.cluster', { n: list.length }), title: list.map(b => b.name).join(t('list.joiner')), code: '', owner: '', said: t('galaxy.said.cluster'), next: '', time: '' },
  })
  const foldDoing = folded.filter(b => BODY_CLASS[b.type] === 'doing')
  const foldParked = folded.filter(b => BODY_CLASS[b.type] !== 'doing')
  if (foldDoing.length) bodies.push(cluster('cluster-doing', foldDoing, true))
  if (foldParked.length) bodies.push(cluster('cluster-parked', foldParked, false))
  const shownKeys = new Set(bodies.map(b => b.key))
  // The fast ones (working, and what goes round them) carry no name plates once there are more than a few (the web board).
  const fast = bodies.filter(b => ['inner', 'center', 'comet'].includes(b.ring) || (b.ring === 'local' && shownKeys.has(b.host ?? ''))).length
  const isDense = bodies.length > DENSE_AFTER
  /** The picture's grid: the pane's 12 a second; the web board's fewer (WEB_FPS). */
  const fps = !isWeb ? FPS : isDense ? DENSE_WEB_FPS : WEB_FPS
  const isFewMoving = fast <= 3
  const centrePlanets = bodies.filter(b => b.ring === 'center' || (b.ring === 'local' && !shownKeys.has(b.host ?? '')))
  const hidden = new Set(centrePlanets.filter(b => b.type === 'planet').slice(spec.labels ? 6 : 3).map(b => b.key))

  /** A body centred on 0,0: its shape, and how it moves. */
  const bodySvg = (b: CosmosBody, kk: number, isStill: boolean): string => {
    const r = (v: number) => n2(v * kk)
    switch (b.type) {
      case 'star':
        return `<circle r="${r(7.5)}" fill="${C.run}" fill-opacity=".16"/><g${isStill || isDense ? '' : spin(10)}><path d="${rays(8, 6 * kk, 10 * kk)}" stroke="${C.run}" stroke-width="${r(1.3)}" stroke-linecap="round"/></g><circle r="${r(4.3)}" fill="${C.run}"/>`
      case 'redgiant':
        return `<g${isStill ? '' : move('swell', 3.25, 39)}><circle r="${r(9)}" fill="${C.giant}" fill-opacity=".85"/><circle r="${r(11.5)}" fill="none" stroke="${C.giant}" stroke-width="${r(1.1)}" stroke-dasharray="${r(2)} ${r(2.5)}"/></g>`
      case 'reddwarf': {
        const sats = Array.from({ length: Math.min(isDense ? 1 : 3, b.sats ?? 1) }, (_, i) => orbit(9 * kk, 4 * kk, LAP.satellite, i * 2, `<circle r="${r(1.5)}" fill="${C.ink}"/>`, isStill)).join('')
        return `<circle r="${r(3.2)}" fill="${C.dwarf}"/><ellipse rx="${r(9)}" ry="${r(4)}" fill="none" stroke="${C.dwarf}" stroke-opacity=".5" stroke-width=".8" stroke-dasharray="1.5 2.5"/>${sats}`
      }
      case 'beacon': {
        const core = b.isAgent
          ? `<circle r="${r(3.2)}" fill="${C.ask}"/><path d="M${r(-3)} ${r(-3)}L${r(-9)} ${r(-7)}" stroke="${C.ask}" stroke-opacity=".7" stroke-width="${r(1.4)}"/>`
          : `<path d="${rays(8, 6 * kk, 8.5 * kk)}" stroke="${C.ask}" stroke-width="${r(1.2)}" stroke-linecap="round"/><circle r="${r(4.3)}" fill="${C.ask}"/>`
        const pings = [0, 1].map(i => `<circle r="${r(6)}" fill="none" stroke="${C.ask}" stroke-width="${r(1.5)}" opacity="0"${isStill ? '' : move('ping', 2.25, 27, delayOf(-i * (13 / 12)))}/>`).join('')
        return `<circle r="${r(13)}" fill="none" stroke="${C.ask}" stroke-opacity=".6" stroke-dasharray="${r(2)} ${r(3)}"/>${pings}${core}`
      }
      case 'supernova': {
        const shards = Array.from({ length: 6 }, (_, i) => {
          const a = (i / 6) * TAU + 0.3
          const rr = (8 + (i % 2) * 3) * kk
          const x = Math.cos(a) * rr
          const y = Math.sin(a) * rr
          return `<path d="M${n2(x)} ${n2(y - 1.8 * kk)}L${n2(x + 2 * kk)} ${n2(y + 1.4 * kk)}L${n2(x - 1.6 * kk)} ${n2(y + 1.2 * kk)}Z" fill="${C.fail}"/>`
        }).join('')
        return `<circle r="${r(12.5)}" fill="none" stroke="${C.fail}" stroke-opacity=".55" stroke-width="${r(1)}" stroke-dasharray="${r(1)} ${r(3)}"/><g${isStill ? '' : move('jit', 3, 1)}>${shards}<circle r="${r(3.4)}" fill="${C.face}" stroke="${C.fail}" stroke-width="${r(1.5)}"/><path d="M${r(-2)} ${r(-2.6)}L0 0L${r(-1)} ${r(1.4)}L${r(2)} ${r(2.6)}" fill="none" stroke="${C.fail}" stroke-width="${r(1.1)}"/></g>`
      }
      case 'pulsar':
        return `<g${isStill ? '' : spin(4)}><path d="M0 0L${r(17)} ${r(-2.4)}L${r(17)} ${r(2.4)}ZM0 0L${r(-17)} ${r(-2.4)}L${r(-17)} ${r(2.4)}Z" fill="${C.ci}" fill-opacity=".85"/></g><circle r="${r(3.6)}" fill="${C.face}" stroke="${C.ci}" stroke-width="${r(1.3)}"/><circle r="${r(1.6)}" fill="${C.ci}"/>`
      case 'whitedwarf':
        return `<path d="M0 ${r(-8)}V${r(8)}M${r(-8)} 0H${r(8)}" stroke="${C.white}" stroke-width="${r(0.9)}"/><circle r="${r(2.6)}" fill="${C.white}"/><circle r="${r(4.6)}" fill="none" stroke="${C.white}" stroke-width="${r(0.9)}"/>`
      case 'browndwarf':
        return `<circle r="${r(5.6)}" fill="${C.face}" stroke="${C.stop}" stroke-width="${r(1.5)}" stroke-dasharray="${r(2.2)} ${r(2)}"/><path d="M${r(-2.4)} ${r(1.2)}H${r(2.4)}" stroke="${C.stop}" stroke-width="${r(1.2)}"/>`
      case 'planet':
        return `<circle r="${r(2.8)}" fill="${C.planet}"/>`
      case 'ringed':
        return `<circle r="${r(3.4)}" fill="${C.planet}"/><g${isStill ? '' : move('blink', 1.5, 1)}><ellipse rx="${r(8)}" ry="${r(2.6)}" transform="rotate(-18)" fill="none" stroke="${C.ask}" stroke-width="${r(1.6)}"/></g>`
      case 'cracked':
        return `<g${isStill ? '' : move('jit', 3, 1)}><circle r="${r(3.6)}" fill="${C.planet}"/><path d="M${r(-1.6)} ${r(-3.4)}L${r(0.4)} ${r(-0.6)}L${r(-0.8)} ${r(0.8)}L${r(1.4)} ${r(3.4)}" fill="none" stroke="${C.space}" stroke-width="${r(1.3)}"/><path d="M${r(5)} ${r(-2)}l${r(1.6)} ${r(-1)}M${r(5.4)} ${r(2)}l${r(1.8)} ${r(0.6)}" stroke="${C.fail}" stroke-width="${r(1.3)}"/><circle r="${r(6.5)}" fill="none" stroke="${C.fail}" stroke-width="${r(1)}" stroke-dasharray="${r(1.4)} ${r(2)}"/></g>`
      case 'nursery': {
        const blobs = [
          [-6, -2, 9],
          [5, -4, 8],
          [9, 4, 6.5],
          [-2, 6, 7],
          [-11, 5, 5.5],
        ]
        const seeds = [
          [-5, 0],
          [4, -3],
          [2, 5],
        ]
        const cloud = `M${r(-16)} ${r(4)}C${r(-18)} ${r(-8)} ${r(-6)} ${r(-14)} ${r(2)} ${r(-11)}C${r(12)} ${r(-14)} ${r(18)} ${r(-2)} ${r(15)} ${r(6)}C${r(13)} ${r(14)} ${r(-2)} ${r(15)} ${r(-8)} ${r(12)}C${r(-14)} ${r(11)} ${r(-15)} ${r(8)} ${r(-16)} ${r(4)}Z`
        return `<g${isStill ? '' : move('blink', 2.5, 1)}><g fill="${C.ask}" fill-opacity=".13">${blobs.map(([x, y, rr]) => `<circle cx="${r(x!)}" cy="${r(y!)}" r="${r(rr!)}"/>`).join('')}</g><path d="${cloud}" fill="none" stroke="${C.ask}" stroke-width="${r(1.3)}" stroke-dasharray="${r(2.5)} ${r(2)}"/></g><g fill="${C.dim}">${seeds.map(([x, y]) => `<circle cx="${r(x!)}" cy="${r(y!)}" r="${r(1.2)}"/>`).join('')}</g>`
      }
      case 'cluster': {
        const hue = b.doing ? C.run : C.track
        const dots = [[0, 0], ...Array.from({ length: 6 }, (_, i) => [Math.cos((i / 6) * TAU) * 5.5, Math.sin((i / 6) * TAU) * 5.5])]
        return `<circle r="${r(10.5)}" fill="${C.face}" stroke="${hue}" stroke-width="${r(1.1)}" stroke-dasharray="${r(1.5)} ${r(2)}"/><g${b.doing && !isStill ? spin(12) : ''} fill="${hue}">${dots.map(([x, y]) => `<circle cx="${r(x!)}" cy="${r(y!)}" r="${r(1.9)}"/>`).join('')}</g>`
      }
      case 'comet':
        return `<circle r="${r(5.5)}" fill="${C.run}" fill-opacity=".2"/><circle r="${r(3)}" fill="${C.run}"/>`
      default:
        return ''
    }
  }

  /** A body as the picture holds it: its <title> (the name readers and the pane's hover give it), a hit area, a focus ring. */
  const wrap = (b: CosmosBody, inner: string, isMoving: boolean) => {
    const size = (SIZE[b.type] ?? 8) * k
    const r = Math.max(spec.hit, size + 3)
    const label =
      spec.labels && b.type !== 'planet' && (!isMoving || isFewMoving)
        ? plate(0, size + 15, b.type === 'cluster' || b.type === 'nursery' || [...b.name].length <= 10 ? b.name : `${[...b.name].slice(0, 10).join('')}…`, { size: 12 })
        : ''
    const count =
      !spec.labels && (b.type === 'cluster' || b.type === 'nursery') ? plate(size + 6, 4, b.type === 'nursery' ? String(b.count) : `×${b.count}`, { size: 11, anchor: 'start', fill: b.type === 'nursery' ? C.ask : C.ink, weight: 600 }) : ''
    const more = b.more ? plate(11 * k, -8 * k, `+${b.more}`, { size: 10, anchor: 'start', fill: C.planet, weight: 600 }) : ''
    const button = o.isInteractive ? ` tabindex="0" role="button" data-key="${escapeText(b.key)}"` : ` data-key="${escapeText(b.key)}"`

    // The web board's bodies are buttons: a hit area and a focus ring. The pane's picture takes no clicks or focus, so it
    // draws neither (each would widen what is painted again on every frame of a moving body: the CPU).
    const hit = o.isInteractive ? `<circle class="gx-hit" r="${n2(r)}" fill="#000" fill-opacity="0"/><circle class="gx-ring" r="${n2(r + 2)}" fill="none" stroke="${C.ink}" stroke-width="1.6" stroke-dasharray="3 2.5"/>` : ''

    return `<g class="gx-body"${button}><title>${escapeText(bodyTip(b))}</title>${hit}${inner}${label}${count}${more}</g>`
  }

  const parts: { z: number; svg: string }[] = []
  // A star's planets: up to two (one once the picture is dense), always going round it: slower round one that is not
  // working, and once the picture is dense; the rest as "+n".
  const planetsOf = (host: string) => bodies.filter(b => b.ring === 'local' && b.host === host)
  const withPlanets = (b: CosmosBody, isMoving: boolean) => {
    const list = planetsOf(b.key)
    const room = isDense ? 1 : 2
    if (list.length > room) b.more = list.length - room
    const local = list
      .slice(0, room)
      .map((p, i) => {
        const inner = wrap(p, bodySvg(p, k, false), isMoving)
        const sx = 15 * k
        const sy = 6 * k

        const T = !isMoving ? LAP.planetSlow : isDense ? LAP.planetDense : LAP.planet

        return orbit(sx, sy, T, (i * T) / 2, inner, false)
      })
      .join('')

    return wrap(b, bodySvg(b, k, false), isMoving) + local
  }
  // The inner ring: what is working, orbiting (60 s a lap), with its planets and satellites.
  const inner = bodies.filter(b => b.ring === 'inner')
  inner.forEach((b, i) => parts.push({ z: 2, svg: orbit(spec.inner[0], spec.inner[1], LAP.inner, (i / Math.max(1, inner.length)) * LAP.inner + 7, withPlanets(b, true), false) }))
  // The outer ring: everything not working, drifting slowly round (a lap in four minutes) from its slot, so the slots keep
  // their spacing; the nursery from its own. How each moves besides tells the class: rings spreading, shaking, blinking or
  // nothing more (parked).
  const outer = bodies.filter(b => b.ring === 'outer' || b.ring === 'nursery').sort((a, c) => OUTER_ORDER.indexOf(a.type) - OUTER_ORDER.indexOf(c.type))
  let slot = 0
  for (const b of outer) {
    const isNursery = b.ring === 'nursery'
    const deg = isNursery ? NURSERY_AT : OUTER_SLOTS[slot++ % OUTER_SLOTS.length]!
    parts.push({ z: 3, svg: orbit(spec.outer[0], spec.outer[1], LAP.outer, (mod(deg, 360) / 360) * LAP.outer, withPlanets(b, false), false) })
  }
  // The centre orbit: the planets of agents, and of sessions no longer in sight.
  const centre = centrePlanets.filter(b => !hidden.has(b.key))
  const centreCount = centre.length + (hidden.size ? 1 : 0)
  centre.forEach((b, i) => parts.push({ z: 1, svg: orbit(spec.center[0], spec.center[1], LAP.centre, (i / Math.max(1, centreCount)) * LAP.centre, wrap(b, bodySvg(b, k, false), true), false) }))
  const shown = bodies.filter(b => !hidden.has(b.key))
  if (hidden.size) {
    const list = centrePlanets.filter(b => hidden.has(b.key))
    const more: CosmosBody = {
      key: 'planets-more',
      ref: null,
      type: 'cluster',
      ring: 'center',
      doing: false,
      count: list.length,
      name: t('galaxy.word.planetsMore', { n: list.length }),
      word: bodyName('cluster'),
      card: { what: t('galaxy.what.items', { n: list.length }), title: list.map(p => p.name).join(t('list.joiner')), code: '', owner: '', said: t('galaxy.said.planetsMore'), next: '', time: '' },
    }
    parts.push({ z: 1, svg: orbit(spec.center[0], spec.center[1], LAP.centre, (centre.length / centreCount) * LAP.centre, wrap(more, bodySvg(more, k * 0.8, false), false), false) })
    shown.push(more)
  }
  // Comets: a turning frame inside a tilted, flattened one; the nucleus turns back and unflattens, so it stays round.
  const comets = bodies.filter(b => b.ring === 'comet')
  const [cR, tilt, flat] = spec.comet
  comets.forEach((b, i) => {
    const T = LAP.comet
    const ph = (i / Math.max(1, comets.length)) * T + 3
    const deg = (((isWeb ? ph : ph + clock) % T) / T) * 360
    const delay = orbitDelay(ph, T)
    const tail = `<path d="M${n2(cR - 2.4 * k)} 0L${n2(cR)} ${n2(-34 * k)}L${n2(cR + 2.4 * k)} 0Z" fill="url(#${id}-tail)"/>`
    const nucleus = `<g transform="translate(${n2(cR)} 0)"><g class="gx-orb-r" transform="rotate(${n2(-deg)})"${move('spinr', T, stepCount(T, fps), delay)}><g transform="scale(1 ${n2(1 / flat)}) rotate(${-tilt})">${wrap(b, bodySvg(b, k, false), true)}</g></g></g>`
    parts.push({ z: 4, svg: `<g transform="rotate(${tilt}) scale(1 ${flat})"><g class="gx-orb" transform="rotate(${n2(deg)})"${move('spin', T, stepCount(T, fps), delay)}>${tail}${nucleus}</g></g>` })
  })

  // The black hole: the shell turning about it, faster the more is working; the disk lit as far as the work is done.
  const ratio = scene.ratio ?? 0
  const pct = Math.round(Math.max(0, Math.min(1, ratio)) * 1000) / 10
  const [drx, dry] = spec.disk
  const ellipse = (rx: number, ry: number) => `M${n2(-rx)} 0A${n2(rx)} ${n2(ry)} 0 1 1 ${n2(rx)} 0A${n2(rx)} ${n2(ry)} 0 1 1 ${n2(-rx)} 0`
  const half = (rx: number, ry: number) => `M${n2(rx)} 0A${n2(rx)} ${n2(ry)} 0 0 1 ${n2(-rx)} 0`
  const shellR = spec.shell
  /** The glow round the core: three flat rings, faint, cheaper to paint again than a gradient. */
  const halo = (r: number) => `<g fill="#8b6cf0"><circle r="${n2(r)}" fill-opacity=".05"/><circle r="${n2(r * 0.72)}" fill="${C.run}" fill-opacity=".06"/><circle r="${n2(r * 0.45)}" fill="${C.run}" fill-opacity=".09"/></g>`
  const holeR = 9.5 * k
  const shell = `<g class="gx-shell"${spin(shellSeconds(scene.doing))}><path d="${shellPath(false, shellR)}" fill="none" stroke="#6f8fd0" stroke-opacity=".22" stroke-width=".8"/><path d="${shellPath(true, shellR)}" fill="none" stroke="#6f8fd0" stroke-opacity=".5" stroke-width=".8"/></g>`
  // A spark rides the disk only while something is working.
  const spark = scene.doing ? orbit(drx, dry, 7.5, 0, `<circle class="gx-spark" r="${n2(1.6 * k)}" fill="${C.ink}"/>`, false) : ''
  const blackhole =
    `${halo(shellR + 10 * k)}${shell}` +
    `<path d="${ellipse(drx, dry)}" fill="none" stroke="${C.track}" stroke-width="${n2(1.2 * k)}" stroke-dasharray="1.5 3"/>` +
    `<path class="gx-disk" d="${ellipse(drx, dry)}" pathLength="100" fill="none" stroke="${C.lime}" stroke-width="${n2(3.6 * k)}" stroke-linecap="round" stroke-dasharray="${pct} 100"/>` +
    `<circle r="${n2(holeR + 3 * k)}" fill="none" stroke="${C.run}" stroke-width="${n2(2.2 * k)}"/><circle r="${n2(holeR + 3 * k)}" fill="none" stroke="#8b6cf0" stroke-opacity=".7" stroke-width="${n2(1.1 * k)}" stroke-dasharray="${n2(4 * k)} ${n2(6 * k)}"/><circle r="${n2(holeR)}" fill="#000"/>` +
    `<path d="${half(drx, dry)}" pathLength="50" fill="none" stroke="${C.lime}" stroke-width="${n2(3.6 * k)}" stroke-linecap="round" stroke-dasharray="${n2(Math.max(0, pct - 50))} 50"/>` +
    spark
  // The belt: a dot per finished item's order of magnitude (6·log2), up to 64, turning very slowly (a lap in six minutes).
  const beltN = Math.min(64, Math.round(6 * Math.log2(scene.done + 1)))
  const [brx, bry] = spec.belt
  const belt = Array.from({ length: beltN }, (_, i) => {
    const a = (i / beltN) * TAU + Math.sin(i * 7.3) * 0.08
    const j = 1 + Math.sin(i * 3.7) * 0.12
    return `<circle cx="${n2(Math.cos(a) * brx * j)}" cy="${n2(Math.sin(a) * brx * j)}" r="${n2((0.7 + (i % 3) * 0.25) * k)}"/>`
  }).join('')
  const guides = `<g fill="none" stroke="${C.guide}" stroke-width="1" stroke-dasharray="2 5"><path d="${ellipse(...spec.inner)}"/><path d="${ellipse(...spec.outer)}"/><path d="${ellipse(...spec.center)}"/></g>`
  const core = `${guides}<g transform="scale(1 ${n2(bry / brx)})"><g class="gx-belt" fill="${C.dim}" fill-opacity=".75"${belt ? spin(LAP.belt) : ''}>${belt}</g></g>${blackhole}`
  // The singularity: nothing in progress. A point breathing; its glow holds still (the CPU).
  const singular = `${halo(16 * k)}<g class="gx-breathe"${move('breathe', 5, 60)}><circle r="${n2(9 * k)}" fill="none" stroke="${C.lime}" stroke-opacity=".7" stroke-dasharray="1.5 3"/><circle r="${n2(3 * k)}" fill="${C.white}"/></g>`

  // ── The big bang and the big crunch: one-shot wrappers (fill both); reduce motion lands on the end ──
  const isSingular = scene.isEmpty
  const sorted = parts.sort((a, b) => a.z - b.z)
  const age = o.oneShot?.age ?? 0
  /** A one-shot step's delay: the pane's from how far it is in, the web board's from when the class goes on. */
  const at = (s: number) => (isWeb ? ` data-gx-at="${n2(s)}s"` : ` style="animation-delay:${n2(s - age)}s"`)
  const bangFx = () => {
    const debris = Array.from(
      { length: 22 },
      (_, i) =>
        `<g transform="rotate(${n2((i / 22) * 360 + (i % 3) * 7)})"><g class="gx-deb"${at(0.22 + (i % 4) * 0.05)}><circle cx="${n2((120 + (i % 5) * 26) * k * (specName === 'pane' ? 1 : 1.25))}" r="${n2((0.9 + (i % 3) * 0.5) * k)}" fill="${[C.ink, C.lime, C.run, C.ask][i % 4]}"/></g></g>`,
    ).join('')

    return `<g class="gx-fx gx-fx-bang"><g class="gx-flare"${at(0)}>${singular}</g><circle class="gx-flash" r="${n2(8 * k)}" fill="${C.white}"${at(0.1)}/><circle class="gx-shock" r="${n2(10 * k)}" fill="none" stroke="${C.lime}" stroke-width="${n2(2 * k)}"${at(0.2)}/>${debris}</g>`
  }
  const crunchFx = () => {
    // What fell in: one planet per item that was open, spiralling in from the centre orbit.
    const n = Math.max(1, Math.min(12, o.lastOpen ?? 1))
    const falling = Array.from({ length: n }, (_, i) => {
      const a = (i / n) * TAU
      return `<g class="gx-fall"${at(0.1 + i * 0.1)}><circle cx="${n2(Math.cos(a) * spec.center[0])}" cy="${n2(Math.sin(a) * spec.center[1])}" r="${n2(2.8 * k)}" fill="${C.planet}"/></g>`
    }).join('')
    const hole = isSingular ? `<g class="gx-shrink"${at(1.7)}>${core}</g>` : ''

    return `<g class="gx-fx gx-fx-crunch">${falling}${hole}<circle class="gx-flash" r="${n2(6 * k)}" fill="${C.white}"${at(2.3)}/></g>`
  }
  const steady = isSingular ? `<g class="gx-scene gx-single">${singular}</g>` : `<g class="gx-scene"><g class="gx-core">${core}</g>${sorted.map((p, i) => `<g class="gx-part"${at(1 + i * 0.14)}>${p.svg}</g>`).join('')}</g>`
  const kind = o.oneShot?.kind
  const fx = isWeb ? `${isSingular ? '' : bangFx()}${crunchFx()}` : kind === 'bang' && !isSingular ? bangFx() : kind === 'crunch' ? crunchFx() : ''
  const rootClass = ['gx-svg', !isWeb && kind && (kind === 'crunch' || !isSingular) ? `is-${kind}` : ''].filter(Boolean).join(' ')

  // The pane's picture carries its rules; the web board's has none (its CSP: no inline style), app.css has them.
  const style = isWeb
    ? ''
    : [
        'svg:root{width:100%;height:100%}',
        RING_CSS,
        o.isInteractive ? '.gx-body{cursor:pointer}' : '',
        HOLD_CSS,
        ...KEYFRAMES_CSS,
        ...ONE_SHOT_CSS,
        appearCss(APPEAR_AT - age),
        APPEAR_CSS,
        ...(o.cosmic?.css ?? []),
        // The pane stills it for the system's reduce motion; the web board's own switch (html[data-motion]) does it there.
        '@media (prefers-reduced-motion: reduce){.gx-svg *{animation:none!important}}',
      ].join('')
  const defs =
    `<linearGradient id="${id}-tail" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="${C.run}" stop-opacity=".85"/><stop offset="1" stop-color="${C.run}" stop-opacity="0"/></linearGradient>`
  const cut = 14
  const frame = `<path d="M${cut} .5H${w - 0.5}V${h - cut}L${w - cut} ${h - 0.5}H.5V${cut}Z" fill="${o.cosmic?.isUnder ? 'none' : C.space}" stroke="${C.edge}"/>`
  // The pane's corner: the share done, or the singularity's name (the picture may stay drawn long after a crunch).
  const hud = spec.labels ? '' : plate(10, h - 10, isSingular ? bodyName('singularity') : scene.ratio === null ? '—' : `${Math.round(ratio * 100)}%`, { size: 11, anchor: 'start', fill: C.lime, weight: 600 })
  // The history (T-80): behind the bodies, and the timeline under the galaxy (a gap of 6 between them).
  const back = o.cosmic?.back ? `<g transform="translate(${w / 2} ${h / 2})">${o.cosmic.back}</g>` : ''
  const below = o.cosmic?.below
  const fullH = below ? h + 6 + below.h : h
  const under = below ? `<g transform="translate(0 ${h + 6})">${below.svg}</g>` : ''
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${fullH}" viewBox="0 0 ${w} ${fullH}" class="${rootClass}">` +
    `${style ? `<style>${style}</style>` : ''}<defs>${defs}</defs>${frame}${back}<g transform="translate(${w / 2} ${h / 2})">${steady}${fx}</g>${hud}${under}</svg>`
  const order = (b: CosmosBody) => BODY_PRIORITY.indexOf(b.type)

  return { svg, bodies: [...shown].sort((a, b) => order(a) - order(b)), isSingular }
}

/** The picture said in words, for readers and the pane's alt: each body by kind, word and name; the singularity alone. */
export function galaxyAlt(galaxy: Galaxy): string {
  return galaxy.isSingular ? t('galaxy.altSingular') : t('galaxy.alt', { list: galaxy.bodies.map(bodyTip).join(t('list.joiner')) })
}
