// The PM's band above the prompt as a creature you raise (T-92, the user's "形態演化"): the project is one living
// thing. Its sessions and agents are organs on tendrils round its body, each state a form of its own; its body evolves
// with the project's history, and every project grows a different one from a genome seeded by its key.
//
// How far it has come is the cosmic timeline's experience (hooks/cosmic.ts), read on the Kardashev scale:
//
//   experience   X = D + 6·R + min(A, 365) / 14        D done items, R releases, A age in days
//   power        P = 10⁶ W · (1 + X/216)^(10 / log₁₀3)   our own analogy: the project's growth read as the power it commands
//   Kardashev    K = (log₁₀ P − 6) / 10                   Sagan's interpolation (The Cosmic Connection, 1973)
//                  = log₃(1 + X/216)                      so X = 0 is K 0 (1 MW), Type I (10¹⁶ W) is X = 432,
//                                                         Type II (10²⁶ W) X = 1,728, Type III (10³⁶ W) X = 5,616
//
// Kardashev's types (1964): I planetary, II stellar, III galactic. Below Type I the creature lives its life before a
// civilization, in the project's own grouping: spore, colony, organism, hive-mind from X = 0, 12, 48 and 144. Past
// Type III the scale goes on with K (K 4 at X = 17,280; each whole K where 1 + X/216 has tripled, so the next one
// starts at 3·X + 432: 432, 1,728, 5,616, 17,280), each a tier
// of "Type III+" that adds a structure of its own; no tier is the last.
//
// Pure vector, no script; CSS animation of transform and opacity only, every loop stepped on a 1/8 s grid, all of it
// stopped under prefers-reduced-motion. Words are laid out by bounds that hold in any font the host may draw them in
// (ASC, DESC, wideMost), and checked against each other and every mark.

import { escapeText } from './galaxy'
import type { CosmosAgent, CosmosInput, CosmosItem, CosmosSession } from './galaxy'
import { experience, releasesOf } from './cosmic'
import type { Release } from './cosmic'
import { getLang, t } from './messages'
import type { MessageKey } from './messages'
import { isHeldBack, needRank, stepWord } from './progress'
import type { Progress, ProgressStep } from './progress'
import { conditionAlt } from './condition'
import { fireworksIn, hatOn } from './party'
import type { Box, Oval } from './party'
import type { BodyCell, Condition } from './condition'
import type { AgentState } from '../types'

const TAU = Math.PI * 2
const n2 = (v: number) => (Math.round(v * 100) / 100).toString()
const DAY_MS = 86_400_000

// ── Bounds every font keeps ──
//
// A word's box is as tall as the first font in FONT the host has draws it: up to 1.08 of its size above the baseline
// and 0.3 below (Bahnschrift .79/.21, DejaVu Sans .93/.24, San Francisco .95/.24, Segoe UI 1.08/.25, Noto Sans
// 1.07/.29). As wide as Verdana or DejaVu Sans (the widest sans faces) draw it; CJK a little over a font size (wideMost).
export const ASC = 1.08
export const DESC = 0.3
/** Full-width punctuation: the CJK symbols block, the full-width forms' punctuation, the katakana middle dot. */
const FULL_PUNCT = /[\u3000-\u303f\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff65\u30fb]/
/**
 * How wide a text may be drawn, at most. T-92 found three glyphs wider than the letter width allowed them: '%' (Verdana
 * Bold 1.27 em), 'm' and 'w' (about 1.06 em), '→', which falls back to a symbol face about 1 em wide, and '+' (Verdana
 * Bold 0.84 em, in "Type III+"). And CJK: macOS draws Chinese wider than an em when another face is asked for (CI on
 * macos-latest, Verdana forced: 「平滑身體（發布穩定）」 at 11 px 2.42 px past ten em), its fallback's ideographs or its
 * full-width punctuation; so an ideograph may take 1.03 em and a full-width punctuation mark 1.25. And, since work
 * items' titles are drawn (T-116): '…', '—', '@' and the like up to an em (Verdana), an emoji about 1.4.
 */
export const wideMost = (text: string, size: number, bold = false) =>
  [...text].reduce((sum, ch) => {
    const base = ch.charCodeAt(0) > 0x2e7f ? (FULL_PUNCT.test(ch) ? 1.25 : 1.03) : ch === ' ' ? 0.36 : /[A-Z]/.test(ch) ? (bold ? 0.86 : 0.8) : /\d/.test(ch) ? (bold ? 0.72 : 0.66) : bold ? 0.7 : 0.62
    const extra = ch === '%' ? 0.62 : ch === '→' ? 0.45 : /[mwMW]/.test(ch) ? 0.4 : ch === '+' ? 0.2 : /[…—@#&<>=~^]/.test(ch) ? 0.42 : ch.length > 1 ? 0.4 : 0

    return sum + size * (base + extra)
  }, 0)
/** From a baseline of words `above` px to the next of words `below` px: 2 px between their boxes, whatever the font. */
export const lineStep = (above: number, below: number) => Math.ceil(DESC * above + 2 + ASC * below)
const FONT = `font-family="Bahnschrift,'Segoe UI','Microsoft JhengHei',system-ui,sans-serif"`

// ── The tank's hues, the same in both themes (as the galaxy's): words 4.5:1 and marks 3:1 on SPACE ──
export const SPACE = '#060a12'
const INK = '#e8f7ff'
const INK2 = '#c6d2e6'
const DIM = '#aab4c8'
const SLACK = '#6b789a'
const GLYPH = '#6fd3e3'
/** Each form's hue: running cyan, in the background blue, asking amber, a lesion red, a cocoon violet, a pod lime, dormant grey; unassigned spores gold. */
export const HUE = { run: '#3fe0ff', bg: '#8fb4ff', ask: '#f5b44a', fail: '#ff8a8a', ci: '#bba6ff', pod: '#c4f550', dorm: '#7d89a6', spore: '#e7d27a' } as const

/** Its body's figures (T-160) while all is well: stamina and heat green, food blue. One that is low, or hot, is HUE.ask. */
export const BODY_HUE: Record<BodyCell['key'], string> = { energy: '#4cc27a', food: '#6aa1ff', heat: '#4cc27a' }
/** Asleep: how much of the space covers the creature, and how bright the organs' words stay on it (4.5:1 still). */
export const SLEEP_DIM = 0.5
export const SLEEP_WORDS = 0.8

// ── Growth: the Kardashev scale ──

/** Where each life stage before Type I begins, in X: the project's own grouping (spore, colony, organism, hive-mind). */
export const BIO_STAGES = [0, 12, 48, 144] as const
/** X at which K is 1 is twice this: K = log₃(1 + X / K_X). */
export const K_X = 216
/** The Kardashev index at experience X (Sagan's K of the power the project's growth stands for). */
export const kardashevOf = (X: number) => Math.log1p(Math.max(0, X) / K_X) / Math.log(3)
/** log₁₀ of that power in watts (P itself overflows a double past K 30). */
export const log10WattsOf = (X: number) => 6 + 10 * kardashevOf(X)
/** Sagan's continuous Kardashev index of a power in watts: K = (log₁₀ P − 6) / 10. */
export const saganK = (watts: number) => (Math.log10(watts) - 6) / 10
/** Where stage `i` begins, in X: the life stages, then each whole K from Type I (stage 4) on, without end. */
export function stageStart(i: number): number {
  if (i < BIO_STAGES.length) return BIO_STAGES[Math.max(0, i)]!

  return K_X * (Math.pow(3, i - 3) - 1)
}
/** The stage at experience X: 0 to 3 the life before Type I, 4 Type I, 5 Type II, 6 Type III, 7 and on Type III+ (K 4, 5, …). */
export function stageOf(X: number): number {
  const x = Math.max(0, X)
  let i = x < stageStart(4) ? BIO_STAGES.filter(s => x >= s).length - 1 : 3 + Math.floor(kardashevOf(x))
  while (stageStart(i + 1) <= x) i++
  while (i > 0 && stageStart(i) > x) i--

  return i
}
/** A stage's name: short (the panel's heading) or full (with its kind). */
export function stageName(i: number, isFull = false): string {
  if (i <= 3) return t(`organism.stage.${i}` as MessageKey)
  if (i <= 6) return t(`organism.${isFull ? 'full' : 'stage'}.${i}` as MessageKey)

  return isFull ? t('organism.full.beyond', { k: i - 3 }) : t('organism.stage.beyond')
}
/** A stage's kind: before Type I, planetary, stellar, galactic, or past Type III (not Kardashev's own). */
export const stageKind = (i: number) => t(i <= 3 ? 'organism.kind.bio' : i <= 6 ? (`organism.kind.${i}` as MessageKey) : 'organism.kind.beyond')

// ── The history the creature grows from: only what the mod already has ──

export type GrowthItem = { id?: number; status: string; createdAt: number; updatedAt?: number; closedAt?: number; qa?: { result: string; at: number } }
export type Growth = {
  D: number
  R: number
  /** Age in whole days, from the first item created. */
  A: number
  X: number
  K: number
  stage: number
  releases: Release[]
  /** Dropped items and items whose QA failed (the latest verdict). */
  scars: number
  /** Agents the PM has run: those it marked, and those it has now. */
  agentsEver: number
  /** What changed the creature last: a release, an agent or a scar; none yet. */
  lastEvent: 'release' | 'agent' | 'scar' | 'none'
  /** The done item closed last, its code and when. */
  lastDone: { code: string; at: number } | null
}
/** How a ledger item's code reads (hooks/sessions.ts itemCode). */
const codeOf = (id: number | undefined) => (id === undefined ? '' : `T-${String(id).padStart(2, '0')}`)

/** The creature's history from the ledger, the releases, the agents the PM has run (`agents`, ids) and its marks of them, at `now`. */
export function growthOf(ledger: readonly GrowthItem[], releases: unknown, agents: readonly string[], marks: readonly { id: string; at: number }[], now: number): Growth {
  const items = ledger.filter(i => i && typeof i.createdAt === 'number')
  const closed = (i: GrowthItem) => (typeof i.closedAt === 'number' ? i.closedAt : typeof i.updatedAt === 'number' ? i.updatedAt : i.createdAt)
  const done = items.filter(i => i.status === 'done')
  const born = items.length ? Math.min(...items.map(i => i.createdAt)) : now
  const list = releasesOf(releases)
  const D = done.length
  const R = list.length
  const A = Math.max(0, Math.floor((now - born) / DAY_MS))
  const X = experience(D, R, A)
  const scarAt = [...items.filter(i => i.status === 'dropped').map(closed), ...items.filter(i => i.qa?.result === 'fail').map(i => i.qa!.at)]
  const ids = new Set([...marks.map(m => m.id), ...agents])
  const latest = (list: number[]) => (list.length ? Math.max(...list) : -Infinity)
  const events: [Growth['lastEvent'], number][] = [
    ['release', latest(list.map(r => r.at))],
    ['agent', latest(marks.map(m => m.at))],
    ['scar', latest(scarAt)],
  ]
  const [lastEvent, at] = events.reduce((a, b) => (b[1] > a[1] ? b : a))
  const last = done.reduce<GrowthItem | null>((a, b) => (!a || closed(b) > closed(a) ? b : a), null)

  return {
    D,
    R,
    A,
    X,
    K: kardashevOf(X),
    stage: stageOf(X),
    releases: list,
    scars: scarAt.length,
    agentsEver: ids.size,
    lastEvent: at === -Infinity ? 'none' : lastEvent,
    lastDone: last ? { code: codeOf(last.id), at: closed(last) } : null,
  }
}

/** The next stage and the X it begins at: always above X, whatever X is. */
export function nextOf(X: number): { stage: number; X: number } {
  const stage = stageOf(X) + 1

  return { stage, X: stageStart(stage) }
}

// ── The genome: from the project's key, fixed for life ──

export const PALETTES = [
  { name: 'teal', core: '#7df2d0', nerve: '#3fc8e6', mem: '#2fd6b4', deep: '#0f4d4a' },
  { name: 'orchid', core: '#f0b3ff', nerve: '#c99bff', mem: '#c77dff', deep: '#3d1f52' },
  { name: 'kelp', core: '#e6dc8c', nerve: '#8fd6a0', mem: '#b9c96a', deep: '#33401c' },
] as const
export type Palette = (typeof PALETTES)[number]
export type Genome = {
  seed: number
  symmetry: 'radial' | 'bilateral' | 'spiral'
  palette: Palette
  pattern: 'dots' | 'stripes' | 'reticulate'
  limbs: 'smooth' | 'segmented' | 'fronds'
  /** Eyes it is born with. */
  eyes0: number
  /** The seed of its glyphs. */
  script: number
}
/** FNV-1a. */
export function hash(text: string): number {
  let h = 2166136261
  for (const ch of text) h = Math.imul(h ^ ch.codePointAt(0)!, 16777619) >>> 0

  return h
}
/** A project's genome: each gene its own draw from the key's hash through murmur3's fmix32, so near keys differ. */
export function genomeOf(key: string): Genome {
  const h = hash(`genome:${key}`)
  const mix = (k: number) => {
    let x = (h + Math.imul(k + 1, 0x9e3779b9)) >>> 0
    x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0
    x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0

    return (x ^ (x >>> 16)) >>> 0
  }
  const pick = (k: number, n: number) => Math.floor((mix(k) / 4294967296) * n)

  return {
    seed: h,
    symmetry: (['radial', 'bilateral', 'spiral'] as const)[pick(0, 3)]!,
    palette: PALETTES[pick(1, 3)]!,
    pattern: (['dots', 'stripes', 'reticulate'] as const)[pick(2, 3)]!,
    limbs: (['smooth', 'segmented', 'fronds'] as const)[pick(3, 3)]!,
    eyes0: 1 + pick(4, 2),
    script: mix(5) >>> 20,
  }
}

// ── Traits: what its history grew on it ──

export type Traits = { plates: number; eyes: number; spines: number; armour: number; symbiotes: number; segmented: boolean; scale: number }
export function traitsOf(g: Growth, genome: Genome): Traits {
  const days = g.releases.map(r => r.at / DAY_MS)
  const gaps = days.slice(1).map((d, i) => d - days[i]!)
  const mean = gaps.reduce((a, b) => a + b, 0) / Math.max(1, gaps.length)
  const cv = gaps.length > 1 ? Math.sqrt(gaps.reduce((a, b) => a + (b - mean) ** 2, 0) / gaps.length) / Math.max(1, mean) : 0

  return {
    // Each release a molt: a plate of the carapace; every fourth a new eye.
    plates: Math.min(12, g.R),
    eyes: Math.min(5, genome.eyes0 + Math.floor(g.R / 4)),
    // Each done item a spine; armour over each scar; a symbiote for every three agents the PM has run.
    spines: Math.min(28, g.D),
    armour: Math.min(6, g.scars),
    symbiotes: Math.min(5, Math.ceil(g.agentsEver / 3)),
    // Releases in bursts grow a segmented body; a steady cadence a smooth one. Age, its size.
    segmented: cv > 0.5,
    scale: 0.86 + (0.22 * Math.min(g.A, 365)) / 365,
  }
}

// ── The organs: each session status and agent state a form of its own ──

export type FormId = 'running' | 'mitosis' | 'background' | 'distress' | 'lesion' | 'cocoon' | 'pod' | 'dormant'
export const FORMS: readonly FormId[] = ['running', 'mitosis', 'background', 'distress', 'lesion', 'cocoon', 'pod', 'dormant']
/** A session's form: running (dividing while it hands over), in the background, asking, a lesion, a cocoon on CI, a pod to release, else dormant. */
export function sessionForm(status: CosmosSession['status'], isHandoff: boolean): FormId {
  const form: Partial<Record<CosmosSession['status'], FormId>> = { running: isHandoff ? 'mitosis' : 'running', waiting: 'background', asking: 'distress', failed: 'lesion', ci: 'cocoon', unreleased: 'pod' }

  return form[status] ?? 'dormant'
}
/** Each state of an agent that is drawn: its form, and its word. In one table, so that no state has one without the other (T-309). */
const AGENT_LOOK: Partial<Record<AgentState | 'pm', { form: FormId; word: MessageKey }>> = {
  running: { form: 'running', word: 'organism.agent.running' },
  verify: { form: 'pod', word: 'organism.agent.verify' },
  pm: { form: 'pod', word: 'organism.agent.pm' },
  decide: { form: 'distress', word: 'organism.agent.decide' },
  failed: { form: 'lesion', word: 'organism.agent.failed' },
  lost: { form: 'lesion', word: 'organism.agent.lost' },
}
/** An agent's form; none for one that ended (done or dropped: its item flows back instead). */
export const agentForm = (state: AgentState | 'pm'): FormId | null => AGENT_LOOK[state]?.form ?? null
/** The forms that need the person: they are drawn nearest the body and always named. */
const ATTENTION: readonly FormId[] = ['distress', 'lesion', 'pod']

export type Vitals = { active: number; nodes: number; asking: number; lesions: number; bpm: number; beat: number; energy: number }
/** The heart: by how many organs are active, its rate (bpm) and a beat's length (s), on the 1/8 s grid. */
const BEATS = [
  [0, 40, 1.5],
  [1, 60, 1],
  [2, 80, 0.75],
  [4, 96, 0.625],
  [6, 120, 0.5],
] as const
/** The vital signs, each from one rule: active (the pieces of work that go on, else what runs, in the background or not), waiting on you, lesions (failed CI, failed agents, failed QA). */
export function vitalsOf(input: CosmosInput): Vitals {
  const forms = [...input.sessions.map(s => sessionForm(s.status, s.isHandoff)), ...input.agents.map(a => agentForm(a.state)).filter((f): f is FormId => !!f)]
  const active = input.atWork?.count ?? forms.filter(f => f === 'running' || f === 'mitosis' || f === 'background').length
  const asking = forms.filter(f => f === 'distress').length
  const lesions = forms.filter(f => f === 'lesion').length + input.items.filter(i => i.kind === 'qaFailed').length
  const [, bpm, beat] = BEATS.filter(b => active >= b[0]).pop()!

  return { active, nodes: Math.max(forms.length, active), asking, lesions, bpm, beat, energy: Math.max(0, Math.min(1, input.ratio ?? 0)) }
}

export type Mood = 'sick' | 'restless' | 'thriving' | 'sleepy' | 'awake' | 'unsure'
/** Its mood, from the states now, in this order: sick (any lesion), restless (anything waiting on you), thriving (anything active), sleepy.
 * `isAwake`: somebody is at work whom these states do not show (the PM's turn, a test run on GitHub): awake, not sleepy.
 */
export function moodOf(v: Pick<Vitals, 'lesions' | 'asking' | 'active'>, isAwake = false): [Mood, number] {
  if (v.lesions > 0) return ['sick', v.lesions]
  if (v.asking > 0) return ['restless', v.asking]
  if (v.active > 0) return ['thriving', v.active]

  return [isAwake ? 'awake' : 'sleepy', 0]
}
/** Its mood now: what its states do not show comes from who is at work. Resting for the battery it sleeps, whoever still finishes something. */
export function moodNow(input: CosmosInput, isResting: boolean): [Mood, number] {
  const is = isResting ? undefined : input.atWork
  const [mood, n] = moodOf(vitalsOf(input), !!is?.isAwake)

  return mood === 'sleepy' && is?.isUnsure ? ['unsure', 0] : [mood, n]
}

// ── Geometry ──

type Pt = [number, number]
function polyline(pts: Pt[]) {
  const len = [0]
  for (let i = 1; i < pts.length; i++) len.push(len[i - 1]! + Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]))
  const total = len[len.length - 1]!
  const at = (f: number): Pt => {
    const want = f * total
    const i = len.findIndex(l => l >= want)
    if (i <= 0) return pts[Math.max(0, i)]!
    const u = (want - len[i - 1]!) / (len[i]! - len[i - 1]! || 1)

    return [pts[i - 1]![0] + (pts[i]![0] - pts[i - 1]![0]) * u, pts[i - 1]![1] + (pts[i]![1] - pts[i - 1]![1]) * u]
  }

  return { d: pts.map((p, i) => `${i ? 'L' : 'M'}${n2(p[0])} ${n2(p[1])}`).join(''), at }
}
const blob = (r: number, lobes: number, amp: number, phase = 0) => {
  let d = ''
  for (let i = 0; i <= 72; i++) {
    const a = (i / 72) * TAU
    const rr = r + amp * Math.sin(lobes * a + phase)
    d += `${i ? 'L' : 'M'}${n2(Math.cos(a) * rr)} ${n2(Math.sin(a) * rr)}`
  }

  return `${d}Z`
}
const jagged = (r: number, seed: string) => {
  const v = hash(seed)
  let d = ''
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * TAU
    const rr = r * (i % 2 ? 0.62 + ((v >>> i) % 5) * 0.05 : 0.95 + ((v >>> (i + 3)) % 4) * 0.06)
    d += `${i ? 'L' : 'M'}${n2(Math.cos(a) * rr)} ${n2(Math.sin(a) * rr)}`
  }

  return `${d}Z`
}
/** A seeded random: the same genome draws the same picture. */
function rng(seed: number) {
  let s = seed >>> 0 || 1
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let r = Math.imul(s ^ (s >>> 15), 1 | s)
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r

    return ((r ^ (r >>> 14)) >>> 0) / 4294967296
  }
}

// ── Alien glyphs: each word's from a hash of its key and the genome's script; paths, hidden from assistive tech ──

const STROKES = ['M1 1.5C5 1.5 5 5.5 1.5 5.5', 'M5 1.5C1 1.5 1 5.5 4.5 5.5', 'M.5 5H5.5', 'M.5 1.5L3 4L5.5 1.5', 'M.5 9.5L3 7L5.5 9.5', 'M3 10C.2 10 .2 7.4 1.4 6.6', 'M1 8.5H5']
function alien(key: string, x: number, top: number, h: number, color: string): { svg: string; w: number } {
  let v = hash(key)
  const s = h / 11
  let out = ''
  let gx = 0
  for (let i = 0; i < 3; i++) {
    const stem = v % 3 === 0 ? 'M3 .5V10.5' : v % 3 === 1 ? 'M1.2 .5V10.5' : 'M4.8 .5V10.5'
    const a = STROKES[(v >>> 3) % STROKES.length]!
    const b = STROKES[(v >>> 7) % STROKES.length]!
    const dot = (v >>> 11) % 2 ? `<circle cx="${(v >>> 12) % 2 ? 5.2 : 0.8}" cy="${(v >>> 13) % 2 ? 1.2 : 9.8}" r="1" fill="${color}" stroke="none"/>` : ''
    out += `<g transform="translate(${gx} 0)"><path d="${stem}${a}${a === b ? '' : b}"/>${dot}</g>`
    gx += 8
    v = Math.imul(v ^ (v >>> 15), 2246822507) >>> 0
  }

  return { svg: `<g aria-hidden="true" transform="translate(${n2(x)} ${n2(top)}) scale(${n2(s)})" fill="none" stroke="${color}" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round">${out}</g>`, w: (gx - 2) * s }
}

// ── Motion: transform and opacity only; every loop's step on a 1/8 s grid ──

/** Phase k of a motion of n phases, d seconds a lap: lit k steps after phase 0. */
const phase = (k: number, n: number, d: number) => ` style="animation-delay:${n2(-(((n - k) % n) * d) / n)}s"`
/** How long the evolution moment plays, and the pulse of a finished item flowing back, seconds. */
export const EVOLVE_S = 2.2
export const PULSE_S = 2.5
const DRIFTING_Z = '@keyframes og-zz{from{transform:translate(0,0);opacity:1}to{transform:translate(3px,-6px);opacity:.3}}'
/** What plays once, and what reduce motion stops: awake and asleep alike. */
const ONCE_CSS = [
  // A finished item's energy flowing back (two laps, then gone), and the evolution moment (the old body shrinks away, a
  // burst, the new one grows in). Each from --og-age, how far in it already is.
  '@keyframes og-gone{0%,99%{opacity:1}100%{opacity:0}}',
  `.og-pulse{animation:og-gone ${PULSE_S}s step-end calc(0s - var(--og-age,0s)) both}`,
  '.og-old,.og-burst{opacity:0}',
  '@keyframes og-old{0%{transform:scale(1);opacity:1}100%{transform:scale(.4);opacity:0}}',
  '.og-evolve .og-old{animation:og-old 1.2s ease-in calc(0s - var(--og-age,0s)) both}',
  '@keyframes og-burst{0%{transform:scale(.6);opacity:1}100%{transform:scale(2.6);opacity:0}}',
  '.og-evolve .og-burst{animation:og-burst 1.4s ease-out calc(.6s - var(--og-age,0s)) both}.og-evolve .og-b2{animation-delay:calc(.8s - var(--og-age,0s))}',
  '@keyframes og-new{0%{transform:scale(.2);opacity:0}100%{transform:none;opacity:1}}',
  '.og-evolve .og-new{animation:og-new 1.4s cubic-bezier(.2,.9,.3,1.2) calc(.7s - var(--og-age,0s)) both}',
  '@media (prefers-reduced-motion: reduce){.og *{animation:none!important}.og-old,.og-burst{opacity:0!important}}',
]
/** Asleep (T-160), its loops stand still: only its z's drift, a step a second, and what plays once still does. */
const ASLEEP_CSS = [DRIFTING_Z, '.og-zz{animation:og-zz 4s steps(4) infinite}', '@keyframes og-flow{0%{opacity:1}20%,100%{opacity:.12}}', '.og-pulse .og-flow{animation:og-flow 1.25s step-end 2}', ...ONCE_CSS].join('')
function motionCss(beat: number): string {
  return [
    // The heartbeat (lub-dub), the core and every running organ on it: held values, five to a beat.
    '@keyframes og-beat{0%{transform:scale(1)}20%{transform:scale(1.09)}40%{transform:scale(1)}60%{transform:scale(1.045)}80%{transform:scale(1)}}',
    `.og-beat{animation:og-beat ${beat}s step-end infinite}`,
    '@keyframes og-glow{0%{opacity:.55}20%{opacity:1}40%{opacity:.6}60%{opacity:.85}80%{opacity:.55}}',
    `.og-glow{animation:og-glow ${beat}s step-end infinite}`,
    // Energy along a tendril: five beads lit one after another, a lap a beat; in the background a lap in 2.5 s.
    '@keyframes og-flow{0%{opacity:1}20%,100%{opacity:.12}}',
    `.og-flow{animation:og-flow ${beat}s step-end infinite}`,
    '.og-flow.og-slow{animation-duration:2.5s}',
    // The ECG slides a beat's width a beat, five steps.
    '@keyframes og-ecg{from{transform:translateX(0)}to{transform:translateX(-40px)}}',
    `.og-ecg{animation:og-ecg ${beat}s steps(5) infinite}`,
    // Distress rings: out and fading, 2 s, eight steps, two a second apart. A lesion flickers on the quarter second.
    '@keyframes og-ring{from{transform:scale(.7);opacity:1}to{transform:scale(1.55);opacity:0}}',
    '.og-ring{animation:og-ring 2s steps(8) infinite}',
    '@keyframes og-flicker{0%{opacity:1}25%{opacity:.35}37.5%{opacity:1}50%{opacity:.6}75%{opacity:1}}',
    '.og-flicker{animation:og-flicker 2s step-end infinite}',
    // Slow ones: breathing in the background, the cocoon's nucleus, a pod swelling.
    '@keyframes og-breathe{from{transform:scale(.92)}to{transform:scale(1.1)}}',
    '.og-breathe{animation:og-breathe 2s steps(4) infinite alternate}',
    '@keyframes og-dim{from{opacity:.4}to{opacity:1}}',
    '.og-dim{animation:og-dim 1.5s steps(6) infinite alternate}',
    '@keyframes og-swell{from{transform:scale(1)}to{transform:scale(1.1)}}',
    '.og-swell{animation:og-swell 2s steps(4) infinite alternate}',
    // Vesicles orbiting a background cell (8 s a turn), symbiotes the body (24 s); a dividing cell's halves part and close.
    '@keyframes og-orbit{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}',
    '.og-orbit{animation:og-orbit 8s steps(16) infinite}',
    '.og-orbit.og-slow{animation-duration:24s;animation-timing-function:steps(48)}',
    '@keyframes og-partL{from{transform:translateX(0)}to{transform:translateX(-1.8px)}}',
    '@keyframes og-partR{from{transform:translateX(0)}to{transform:translateX(1.8px)}}',
    '.og-partL{animation:og-partL 2s steps(4) infinite alternate}.og-partR{animation:og-partR 2s steps(4) infinite alternate}',
    // Spores drift; a restless creature's eyes dart; z's rise from a sleepy one.
    '@keyframes og-drift{from{transform:translate(0,0)}to{transform:translate(3px,-2px)}}',
    '.og-drift{animation:og-drift 4s steps(8) infinite alternate}',
    '@keyframes og-dart{0%{transform:translate(0,0)}25%{transform:translate(1.2px,0)}50%{transform:translate(-1.2px,.4px)}75%{transform:translate(.6px,-.4px)}}',
    '.og-dart{animation:og-dart 2s step-end infinite}',
    DRIFTING_Z,
    '.og-zz{animation:og-zz 3s steps(6) infinite}',
    ...ONCE_CSS,
  ].join('')
}

// ── The forms ──

function dendrites(r: number, color: string, n = 5): string {
  let d = ''
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU - Math.PI / 2 + 0.3
    d += `M${n2(Math.cos(a) * r)} ${n2(Math.sin(a) * r)}L${n2(Math.cos(a) * (r + 4.2))} ${n2(Math.sin(a) * (r + 4.2))}`
  }

  return `<path d="${d}" stroke="${color}" stroke-width="1.3" stroke-linecap="round"/>`
}
export type FormArt = { hue: string; half: number; wide?: number; svg: string }
/**
 * A form, centred on 0 0. Sessions are organs, smooth membranes r 9; agents ganglia, a smaller soma with spiky dendrites
 * r 6. Each form its own shape and motion, so it reads without its color (and with reduce motion, by its shape).
 */
export function formArt(form: FormId, isAgent: boolean, o: { background?: number; seed?: string; key?: string } = {}): FormArt {
  const r = isAgent ? 6 : 9
  const spikes = (c: string) => (isAgent ? dendrites(r, c) : '')
  switch (form) {
    case 'running':
      return {
        hue: HUE.run,
        half: r + 6,
        svg: `<circle r="${r + 6}" fill="url(#og-halo-run)"/><g class="og-beat">${spikes(HUE.run)}<circle r="${r}" fill="${HUE.run}" fill-opacity=".2" stroke="${HUE.run}" stroke-width="1.4"/><circle r="${n2(r * 0.48)}" fill="${HUE.run}"/><circle cx="${n2(-r * 0.18)}" cy="${n2(-r * 0.2)}" r="${n2(r * 0.14)}" fill="${SPACE}" fill-opacity=".6"/></g>`,
      }
    case 'mitosis': {
      const half = (dx: number, cls: string) => `<g class="${cls}"><circle cx="${dx}" r="6.6" fill="${HUE.run}" fill-opacity=".18" stroke="${HUE.run}" stroke-width="1.3"/><circle cx="${dx}" r="2.6" fill="${HUE.run}"/></g>`

      return { hue: HUE.run, half: 13, wide: 13, svg: `<ellipse rx="17" ry="12" fill="url(#og-halo-run)"/><g class="og-beat">${half(-5.2, 'og-partL')}${half(5.2, 'og-partR')}<path d="M0 -5.2V5.2" stroke="${SPACE}" stroke-width="1.2" stroke-dasharray="1.4 1.4"/></g>` }
    }
    case 'background': {
      const n = Math.max(1, o.background ?? 1)
      const vesicles = Array.from({ length: n }, (_, i) => {
        const a = (i / n) * TAU - 0.6

        return `<circle cx="${n2(Math.cos(a) * 12.5)}" cy="${n2(Math.sin(a) * 12.5)}" r="2.2" fill="${HUE.bg}"/>`
      }).join('')

      return { hue: HUE.bg, half: 13, svg: `<g class="og-breathe">${spikes(HUE.bg)}<circle r="${r}" fill="${HUE.bg}" fill-opacity=".12" stroke="${HUE.bg}" stroke-width="1.3"/><circle r="3" fill="${HUE.bg}"/></g><g class="og-orbit">${vesicles}</g>` }
    }
    case 'distress':
      return {
        hue: HUE.ask,
        half: 16,
        svg: `<circle class="og-ring" r="12" fill="none" stroke="${HUE.ask}" stroke-width="1.3"/><circle class="og-ring" r="12" fill="none" stroke="${HUE.ask}" stroke-width="1.3" style="animation-delay:-1s"/><circle r="15.5" fill="none" stroke="${HUE.ask}" stroke-width=".9" stroke-dasharray="2 3"/>${spikes(HUE.ask)}<circle r="${r}" fill="${HUE.ask}" fill-opacity=".22" stroke="${HUE.ask}" stroke-width="1.4"/><path d="M0 ${n2(-r * 0.5)}V${n2(r * 0.12)}" stroke="${HUE.ask}" stroke-width="2" stroke-linecap="round"/><circle cy="${n2(r * 0.48)}" r="1.15" fill="${HUE.ask}"/>`,
      }
    case 'lesion': {
      const rr = isAgent ? 8 : 11

      return {
        hue: HUE.fail,
        half: rr + (isAgent ? 3 : 0),
        svg: `<circle r="${rr + 4}" fill="url(#og-halo-fail)"/><g class="og-flicker">${isAgent ? dendrites(r, HUE.fail, 4) : ''}<path d="${jagged(rr, o.seed ?? 'lesion')}" fill="#3a0e16" stroke="${HUE.fail}" stroke-width="1.4" stroke-linejoin="round"/><path d="M${n2(-rr * 0.45)} ${n2(-rr * 0.35)}L${n2(-rr * 0.05)} 0L${n2(-rr * 0.25)} ${n2(rr * 0.2)}L${n2(rr * 0.3)} ${n2(rr * 0.4)}" fill="none" stroke="${HUE.fail}" stroke-width="1.3" stroke-linejoin="round"/></g>`,
      }
    }
    case 'cocoon': {
      const id = `og-cc-${o.key ?? 'x'}`

      return {
        hue: HUE.ci,
        half: 13,
        svg: `<defs><clipPath id="${id}"><ellipse rx="9.5" ry="12.5"/></clipPath></defs>${spikes(HUE.ci)}<ellipse rx="9.5" ry="12.5" fill="${HUE.ci}" fill-opacity=".1" stroke="${HUE.ci}" stroke-width="1.3"/><circle class="og-dim" r="3.2" fill="${HUE.ci}"/><g clip-path="url(#${id})"><path d="M-12 -6L12 -12M-12 2L12 -4M-12 10L12 4M-12 18L12 12" stroke="${HUE.ci}" stroke-width="1"/></g>`,
      }
    }
    case 'pod': {
      const s = isAgent ? 0.72 : 1
      const pod = `M0 ${n2(-13 * s)}C${n2(8.5 * s)} ${n2(-7 * s)} ${n2(8.5 * s)} ${n2(7 * s)} 0 ${n2(13 * s)}C${n2(-8.5 * s)} ${n2(7 * s)} ${n2(-8.5 * s)} ${n2(-7 * s)} 0 ${n2(-13 * s)}Z`
      const feet = isAgent ? `<path d="M0 9.4L-3 13.4M0 9.4L3 13.4" stroke="${HUE.pod}" stroke-width="1.3" stroke-linecap="round"/>` : ''

      return {
        hue: HUE.pod,
        half: isAgent ? 13.4 : 13,
        svg: `<g transform="rotate(28)"><g class="og-swell">${feet}<path d="${pod}" fill="${HUE.pod}" fill-opacity=".16" stroke="${HUE.pod}" stroke-width="1.4"/><path d="M0 ${n2(-11 * s)}V${n2(11 * s)}" stroke="${HUE.pod}" stroke-width=".8"/>${[-6, 0, 6].map(y => `<circle cx="${n2(2.4 * s)}" cy="${n2(y * s)}" r="${n2(2 * s)}" fill="${HUE.pod}"/>`).join('')}</g></g>`,
      }
    }
    default:
      // Dormant: a hollow, dashed, still cell, its nucleus an empty ring.
      return { hue: HUE.dorm, half: r + (isAgent ? 4 : 0), svg: `${isAgent ? dendrites(r, HUE.dorm, 4) : ''}<circle r="${r}" fill="none" stroke="${HUE.dorm}" stroke-width="1.3" stroke-dasharray="2.4 2.2"/><circle r="2.6" fill="none" stroke="${HUE.dorm}" stroke-width="1.1"/>` }
  }
}
/** A work item, a bud on its owner's limb: plain; ringed while QA is due; cracked and ringed red when QA failed. */
function bud(kind: CosmosItem['kind']): string {
  if (kind === 'qaAwaiting') return `<circle r="5.2" fill="none" stroke="${INK2}" stroke-width="1.1" stroke-dasharray="1.6 1.6"/><circle r="2.8" fill="${INK2}"/>`
  if (kind === 'qaFailed') return `<circle r="5.2" fill="none" stroke="${HUE.fail}" stroke-width="1.2"/><circle r="3" fill="#3a0e16" stroke="${HUE.fail}" stroke-width="1.1"/><path d="M-2.4 -2.4L2.4 2.4M2.4 -2.4L-2.4 2.4" stroke="${HUE.fail}" stroke-width="1.3"/>`

  return `<circle r="3" fill="${INK2}"/>`
}

// ── Each open item's progress (T-116): the steps and their percent are hooks/progress.ts's ──

/** The ring round a bud or a spore: its radius, and how far out it is drawn. */
const RING_R = 7.4
const RING_HALF = 8.6
/** A step's hue, the form's that means the same: failed a lesion's, waiting on you, on CI, to be checked, dormant. */
function stepHue(step: ProgressStep): string {
  if (step === 'qaFailed' || step === 'ciFailed') return HUE.fail
  if (step === 'stopped' || step === 'limit') return DIM
  if (step === 'asking') return HUE.ask
  if (step === 'waitingCi') return HUE.ci
  if (step === 'waitingQa') return HUE.pod

  return step === 'unassigned' ? HUE.spore : HUE.run
}
/** The ring: a thin track, filled clockwise from the top as far as the item is; broken where something holds it back. */
function ring(p: Progress): string {
  const a = (Math.min(99.9, p.percent) / 100) * TAU
  const arc = `<path data-pct="${p.percent}" d="M0 ${-RING_R}A${RING_R} ${RING_R} 0 ${p.percent > 50 ? 1 : 0} 1 ${n2(Math.sin(a) * RING_R)} ${n2(-Math.cos(a) * RING_R)}" fill="none" stroke="${stepHue(p.step)}" stroke-width="2.4"${isHeldBack(p.step) ? ' stroke-dasharray="2.6 1.6"' : ''}/>`

  return `<circle r="${RING_R}" fill="none" stroke="${SLACK}" stroke-width="1"/>${p.percent > 0 ? arc : ''}`
}
/** A title as one line (it is the person's own text), at most `max` characters. */
function lineOf(title: string, max: number): string {
  const all = [...String(title).replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim()]

  return all.length > max ? `${all.slice(0, max - 1).join('')}…` : all.join('')
}
/** The start of `words` that fits `w` px, whatever the font. */
function fitted(words: string, size: number, w: number): string {
  if (wideMost(words, size) <= w) return words
  let out = ''
  for (const ch of words) {
    if (wideMost(`${out}${ch}…`, size) > w) break
    out += ch
  }

  return `${out.trimEnd()}…`
}
/** "T-12 Fix the cart: 70% · waiting for QA". */
const progressLine = (it: CosmosItem, p: Progress, max: number) => t('progress.item', { code: it.code, title: lineOf(it.title, max), at: t('progress.at', { pct: p.percent, step: stepWord(p.step) }) })
/** What a bud's tooltip says: its progress and what the percent means, or its code alone. */
const budTip = (it: CosmosItem) => (it.progress ? t('progress.tip', { item: progressLine(it, it.progress, 120) }) : it.code)

type Listed = CosmosItem & { progress: Progress }
/** The items a band lists: those with a progress, what needs someone first, else as the ledger has them. */
const listedOf = (items: readonly CosmosItem[]): Listed[] => items.filter((i): i is Listed => !!i.progress).sort((a, b) => needRank(a.progress.step) - needRank(b.progress.step))
/**
 * How many rows the list has at most. The desktop app shows a band whole up to about 260 px (11 lines and 40 px) and
 * scrolls a taller one, which would hide the list: two rows end at 252.
 */
export const LIST_ROWS = 2
const LIST_STEP = lineStep(11, 11)
/** How tall `rows` rows make the band's picture: the creature's own height with none. */
export const bandHeight = (rows: number) => (rows ? ORGANISM_H + 18 + (rows - 1) * LIST_STEP : ORGANISM_H)
/** The list's columns for a picture `width` px wide: two where every row then keeps some of its title, else one. */
function listLayout(width: number, listed: readonly Listed[], most = LIST_ROWS) {
  const steps: ProgressStep[] = ['unassigned', 'assigned', 'started', 'committed', 'waitingQa', 'qaPassed', 'qaSkipped', 'waitingCi', 'ciPassed', 'qaFailed', 'ciFailed', 'stopped', 'limit', 'asking']
  const x0 = 16
  const between = 20
  const gap = 8
  const codeW = Math.max(...['T-88', ...listed.map(i => i.code)].map(code => wideMost(code, 11, true)))
  const pctW = wideMost('95%', 11, true)
  // The widest step there is, so the columns stay where they are when an item moves on.
  const stepW = Math.max(...steps.map(step => wideMost(stepWord(step), 11)))
  const moreW = (n: number) => wideMost(t('progress.more', { n }), 11, true) + 12
  const cell = (cols: number) => (width - 2 * x0 - (cols - 1) * between) / cols
  const fixed = codeW + 36 + pctW + stepW + 4 * gap
  const cols = cell(2) - fixed - moreW(88) >= 40 ? 2 : 1
  const shown = listed.slice(0, most * cols)
  const rest = listed.slice(shown.length)
  // Where some are folded, "+N more" ends the last row, and its column leaves the room for it in every row.
  const reserve = rest.length ? moreW(rest.length) : 0
  const spare = cell(cols) - fixed - reserve
  const barW = 36 + Math.max(0, Math.min(36, (spare - 100) / 4))

  return { x0, between, gap, codeW, pctW, stepW, barW, cols, shown, rest, reserve, cellW: cell(cols), rows: Math.ceil(shown.length / cols) }
}

// ── Its body's figures under the creature (T-160): the picture stays as tall as the list alone ever made it ──

/** The figures, the line that says why it sleeps, and the list together: three rows at most, ending at 252 px as two rows of the list do. */
export const UNDER_ROWS = 3
/** The third row's room is the creature's own margin: with figures under it, it stands this much higher. */
const LIFT = 9
/** The first row's baseline, in the creature's own measure (LIFT included). */
const UNDER_Y = 221

// ── Bodies, one per stage, centred on 0 0 ──

/** `head`: how far out the PM's own rim is, where that is not `r`; `eyes`: the middle of each. */
type Body = { r: number; rx?: number; svg: string; head?: number; eyes?: Pt[] }
/** The core: the PM, beating, its membrane fevered (a wave) while anything is sick. */
function coreOf(r: number, g: Genome, isFever: boolean, word = true): string {
  const P = g.palette

  return (
    `<g class="og-beat"><g class="og-glow"><circle r="${n2(r)}" fill="url(#og-core)"/></g><path d="${isFever ? blob(r, 8, 1.1) : blob(r, 0, 0)}" fill="none" stroke="${P.core}" stroke-width="1.5"/></g>` +
    (word ? `<text y="${n2(r * 0.36 + 0.5)}" text-anchor="middle" ${FONT} font-size="${r >= 13 ? 13 : 11}" font-weight="700" fill="${INK}" paint-order="stroke" stroke="${SPACE}" stroke-width="2.6" stroke-linejoin="round">PM</text>` : '')
  )
}
const EYE = 3.3
/** Where its eyes are, `n` along the rim at radius r. */
const eyesAt = (n: number, r: number, at = -Math.PI / 2, spread = 0.42): Pt[] =>
  Array.from({ length: n }, (_, i) => {
    const a = at + (i - (n - 1) / 2) * spread

    return [Math.cos(a) * r, Math.sin(a) * r]
  })
/** Its eyes, `n` along the rim at radius r: open with a glint (thriving), half-lidded (sick), darting (restless), shut (sleepy). */
function eyesOf(n: number, r: number, mood: Mood, g: Genome, s: number, at = -Math.PI / 2, spread = 0.42): string {
  let out = ''
  for (const [x, y] of eyesAt(n, r, at, spread)) {
    const er = EYE * Math.min(1.1, s)
    const ball = `<circle cx="${n2(x)}" cy="${n2(y)}" r="${n2(er)}" fill="#eaf8ff" stroke="${SPACE}" stroke-width="1"/>`
    if (mood === 'sleepy') out += `<path d="M${n2(x - er)} ${n2(y)}Q${n2(x)} ${n2(y + er * 0.9)} ${n2(x + er)} ${n2(y)}" fill="none" stroke="#eaf8ff" stroke-width="1.4" stroke-linecap="round"/>`
    else if (mood === 'sick') out += `${ball}<circle cx="${n2(x)}" cy="${n2(y + er * 0.35)}" r="${n2(er * 0.42)}" fill="${SPACE}"/><path d="M${n2(x - er)} ${n2(y)}A${n2(er)} ${n2(er)} 0 0 1 ${n2(x + er)} ${n2(y)}Z" fill="${g.palette.deep}" stroke="${SPACE}" stroke-width=".8"/>`
    else if (mood === 'restless') out += `${ball}<g class="og-dart"><circle cx="${n2(x)}" cy="${n2(y)}" r="${n2(er * 0.5)}" fill="${SPACE}"/></g>`
    else out += `${ball}<circle cx="${n2(x)}" cy="${n2(y)}" r="${n2(er * 0.5)}" fill="${SPACE}"/><circle cx="${n2(x - er * 0.25)}" cy="${n2(y - er * 0.3)}" r="${n2(er * 0.2)}" fill="#fff"/>`
  }

  return out
}

/** The body at `stage`: each stage a plan of its own, each drawn from the genome and grown with the traits. */
function bodyOf(stage: number, tr: Traits, g: Genome, mood: Mood, s: number, isFever: boolean, isNamed = true): Body {
  const P = g.palette
  const coreR = (stage === 0 ? 11 : stage === 1 ? 12 : 14) * s
  const pattern = (r: number) => {
    if (g.pattern === 'dots') return Array.from({ length: 9 }, (_, i) => `<circle cx="${n2(Math.cos(i * 2.4) * r * (0.45 + (i % 3) * 0.17))}" cy="${n2(Math.sin(i * 2.4) * r * (0.45 + (i % 3) * 0.17))}" r="${n2(1.1 * s)}" fill="${P.core}" fill-opacity=".5"/>`).join('')
    if (g.pattern === 'stripes') return `<path d="${Array.from({ length: 5 }, (_, i) => `M${n2(-r)} ${n2((i - 2) * r * 0.36)}Q0 ${n2((i - 2) * r * 0.36 - r * 0.2)} ${n2(r)} ${n2((i - 2) * r * 0.36)}`).join('')}" fill="none" stroke="${P.core}" stroke-opacity=".35" stroke-width=".9"/>`

    return `<path d="${Array.from({ length: 7 }, (_, i) => `M0 0L${n2(Math.cos((i / 7) * TAU) * r)} ${n2(Math.sin((i / 7) * TAU) * r)}`).join('')}" stroke="${P.core}" stroke-opacity=".22" stroke-width=".8"/>`
  }
  const spines = (n: number, r: number) => {
    let d = ''
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + 0.2
      d += `M${n2(Math.cos(a) * r)} ${n2(Math.sin(a) * r)}L${n2(Math.cos(a) * (r + 4 * s))} ${n2(Math.sin(a) * (r + 4 * s))}`
    }

    return n ? `<path d="${d}" stroke="${P.core}" stroke-width="1" stroke-linecap="round"/>` : ''
  }
  const armour = (n: number, r: number) => {
    let out = ''
    for (let i = 0; i < n; i++) {
      const a0 = Math.PI * 0.15 + i * 0.5
      const a1 = a0 + 0.36
      out += `<path d="M${n2(Math.cos(a0) * r)} ${n2(Math.sin(a0) * r)}A${n2(r)} ${n2(r)} 0 0 1 ${n2(Math.cos(a1) * r)} ${n2(Math.sin(a1) * r)}" fill="none" stroke="#d9cdb0" stroke-width="${n2(3.4 * s)}"/><path d="M${n2(Math.cos(a0 + 0.12) * (r - 2))} ${n2(Math.sin(a0 + 0.12) * (r - 2))}L${n2(Math.cos(a1 - 0.1) * (r + 2))} ${n2(Math.sin(a1 - 0.1) * (r + 2))}" stroke="${SPACE}" stroke-width=".9"/>`
    }

    return out
  }
  const plates = (n: number, r0: number, r1: number, rx = 1) => {
    let out = ''
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU - Math.PI / 2
      const w = Math.min(0.42, (TAU / n) * 0.42)
      const p = (rr: number, aa: number) => `${n2(Math.cos(aa) * rr * rx)} ${n2(Math.sin(aa) * rr)}`
      const isNew = i === n - 1
      out += `<path d="M${p(r0, a - w * 0.7)}L${p(r1, a - w)}A${n2(r1 * rx)} ${n2(r1)} 0 0 1 ${p(r1, a + w)}L${p(r0, a + w * 0.7)}Z" fill="${P.mem}" fill-opacity="${isNew ? 0.55 : 0.18}" stroke="${P.core}" stroke-width="${isNew ? 1.3 : 0.8}"/>`
    }

    return out
  }
  const core = (r: number) => coreOf(r, g, isFever, isNamed)

  if (stage === 0) {
    // Spore: one cell, its nucleus the PM, a fringe of cilia.
    const r = 17 * s
    let hair = ''
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * TAU
      hair += `M${n2(Math.cos(a) * r)} ${n2(Math.sin(a) * r)}Q${n2(Math.cos(a + 0.2) * (r + 3))} ${n2(Math.sin(a + 0.2) * (r + 3))} ${n2(Math.cos(a + 0.1) * (r + 5))} ${n2(Math.sin(a + 0.1) * (r + 5))}`
    }

    return { r: r + 5, svg: `<path d="${hair}" fill="none" stroke="${P.core}" stroke-width=".9"/><circle r="${n2(r)}" fill="${P.mem}" fill-opacity=".12" stroke="${P.core}" stroke-width="1.3"/>${pattern(r)}${core(coreR)}` }
  }
  if (stage === 1) {
    // Colony: cells budded round the PM's in a shared envelope; each release a growth ring of the envelope.
    const k = 3 + Math.min(3, Math.floor(tr.spines / 2))
    let cells = ''
    for (let i = 0; i < k; i++) {
      const a = (i / k) * TAU - 0.4
      const [x, y] = [n2(Math.cos(a) * 17 * s), n2(Math.sin(a) * 17 * s)]
      cells += `<circle cx="${x}" cy="${y}" r="${n2(8 * s)}" fill="${P.mem}" fill-opacity=".16" stroke="${P.core}" stroke-width="1.1"/><circle cx="${x}" cy="${y}" r="${n2(2.2 * s)}" fill="${P.core}"/>`
    }
    const env = 29 * s
    const rings = Math.min(4, tr.plates)
    let ring = ''
    for (let i = 0; i < rings; i++) ring += `<path d="${blob(env + 3 + i * 2.6, 5, 1.2, i)}" fill="none" stroke="${P.core}" stroke-opacity=".55" stroke-width=".8"${i === rings - 1 ? '' : ' stroke-dasharray="2 2"'}/>`

    return { r: env + 4 + rings * 2.6, eyes: eyesAt(1, env - 3), svg: `${ring}<path d="${blob(env, 5, 2, 0.5)}" fill="${P.mem}" fill-opacity=".08" stroke="${P.core}" stroke-width="1.2"/>${cells}${core(coreR)}${eyesOf(1, env - 3, mood, g, s)}` }
  }
  if (stage === 2) {
    // Organism: a membrane round a nervous core, a carapace of release plates (the newest bright), eyes on its rim, a
    // spine for each done item, armour over its scars; the last molt's shell shed beside it.
    const isBi = g.symmetry === 'bilateral'
    const r = 31 * s
    const rx = isBi ? 1.3 : 1
    const shape = tr.segmented ? blob(r, 6, 2.4) : g.symmetry === 'spiral' ? blob(r, 3, 1.4) : blob(r, 0, 0)
    const shed = tr.plates ? `<path d="${shape}" transform="translate(${n2(5 * s)} ${n2(-4 * s)}) scale(${n2(rx * 1.13)} 1.13)" fill="none" stroke="#a99f86" stroke-width=".9" stroke-dasharray="1.6 2.4"/>` : ''
    const swirl = g.symmetry === 'spiral' ? `<path d="M0 0${Array.from({ length: 26 }, (_, i) => `L${n2(Math.cos(i * 0.42) * (2 + i * 1.05 * s))} ${n2(Math.sin(i * 0.42) * (2 + i * 1.05 * s))}`).join('')}" fill="none" stroke="${P.core}" stroke-opacity=".3" stroke-width=".9"/>` : ''

    return {
      r: r + 4 * s,
      rx,
      eyes: eyesAt(tr.eyes, r - 1, -Math.PI / 2, 0.36),
      svg: `${shed}${spines(tr.spines, r)}<path d="${shape}" transform="scale(${rx} 1)" fill="${P.mem}" fill-opacity=".1" stroke="${P.core}" stroke-width="1.5"/><g transform="scale(${rx} 1)">${pattern(r * 0.92)}</g>${swirl}${plates(tr.plates, coreR + 2, r - 3, rx)}${armour(tr.armour, r)}${core(coreR)}${eyesOf(tr.eyes, r - 1, mood, g, s, -Math.PI / 2, 0.36)}`,
    }
  }
  if (stage === 3) {
    // Hive-mind: a nexus and its sub-minds, each a small creature, all one nervous system.
    const k = 3 + Math.min(1, Math.floor(tr.plates / 8))
    const sub = 12 * s
    const dist = 31 * s
    let subs = ''
    let cables = ''
    const eyes: Pt[] = []
    for (let i = 0; i < k; i++) {
      const a = (i / k) * TAU - Math.PI / 2
      const b = ((i + 1) / k) * TAU - Math.PI / 2
      const [x, y] = [Math.cos(a) * dist, Math.sin(a) * dist]
      eyes.push([x, y])
      cables += `<path d="M0 0L${n2(x)} ${n2(y)}M${n2(x)} ${n2(y)}Q${n2(Math.cos((a + b) / 2) * dist * 0.6)} ${n2(Math.sin((a + b) / 2) * dist * 0.6)} ${n2(Math.cos(b) * dist)} ${n2(Math.sin(b) * dist)}" fill="none" stroke="${P.core}" stroke-width="2.4" stroke-opacity=".45"/>`
      subs += `<g transform="translate(${n2(x)} ${n2(y)})"><circle r="${n2(sub)}" fill="${P.mem}" fill-opacity=".14" stroke="${P.core}" stroke-width="1.3"/>${plates(Math.max(3, Math.round(tr.plates / k)), 4 * s, sub - 2)}${eyesOf(1, 0, mood, g, s, 0, 0)}</g>`
    }

    return { r: dist + sub + 3, eyes, svg: `${spines(tr.spines, dist + sub)}<circle r="${n2(dist + sub + 1)}" fill="${P.mem}" fill-opacity=".05" stroke="${P.core}" stroke-opacity=".5" stroke-dasharray="3 3"/>${cables}${subs}${core(coreR)}` }
  }
  const rand = rng(g.seed + stage)
  if (stage === 4) {
    // Type I, planetary: the nervous network has wrapped a small world. Its continents from the genome, a city light per
    // done item, a satellite per release on its orbit, its eyes on the rim.
    const r = 31 * s
    const orbitR = r + 11
    const tilt = -16
    const ell = (half: 'back' | 'front') => `<g transform="rotate(${tilt})"><path d="M${n2(-orbitR)} 0A${n2(orbitR)} ${n2(orbitR * 0.3)} 0 0 ${half === 'front' ? 0 : 1} ${n2(orbitR)} 0" fill="none" stroke="${P.nerve}" stroke-width="1"/></g>`
    let land = ''
    for (let i = 0; i < 4; i++) {
      const a = rand() * TAU
      const d = r * (0.2 + 0.45 * rand())
      land += `<path d="${blob(r * (0.22 + 0.12 * rand()), 3 + (i % 3), 2 * s, rand() * 6)}" transform="translate(${n2(Math.cos(a) * d)} ${n2(Math.sin(a) * d)})" fill="${P.mem}" fill-opacity=".42"/>`
    }
    const grid = `<ellipse rx="${n2(r * 0.4)}" ry="${n2(r)}" fill="none" stroke="${P.nerve}" stroke-opacity=".55" stroke-width=".8"/><ellipse rx="${n2(r * 0.78)}" ry="${n2(r)}" fill="none" stroke="${P.nerve}" stroke-opacity=".55" stroke-width=".8"/><path d="M${n2(-r)} 0H${n2(r)}M${n2(-r * 0.87)} ${n2(-r * 0.5)}H${n2(r * 0.87)}M${n2(-r * 0.87)} ${n2(r * 0.5)}H${n2(r * 0.87)}" stroke="${P.nerve}" stroke-opacity=".55" stroke-width=".8"/>`
    let lights = ''
    for (let i = 0; i < tr.spines; i++) {
      const a = rand() * TAU
      const d = (r - 3) * Math.sqrt(rand())
      lights += `<circle cx="${n2(Math.cos(a) * d)}" cy="${n2(Math.sin(a) * d)}" r=".9" fill="#ffe7a3"/>`
    }
    let sats = ''
    for (let i = 0; i < tr.plates; i++) {
      const u = (i + 0.5) / Math.max(1, tr.plates)
      const a = Math.PI * u
      sats += `<rect x="-1.6" y="-1.6" width="3.2" height="3.2" fill="${P.core}" transform="rotate(${tilt}) translate(${n2(-Math.cos(a) * orbitR)} ${n2(Math.sin(a) * orbitR * 0.3)}) rotate(45)"/>`
    }

    return {
      r: orbitR + 2,
      head: r + 2,
      eyes: eyesAt(tr.eyes, r - 1, -Math.PI / 2, 0.36),
      svg: `${ell('back')}<circle r="${n2(r + 2.5)}" fill="none" stroke="${P.core}" stroke-opacity=".45" stroke-dasharray="2 3"/><defs><clipPath id="og-world"><circle r="${n2(r - 0.8)}"/></clipPath></defs><circle r="${n2(r)}" fill="${P.deep}" stroke="${P.core}" stroke-width="1.5"/><g clip-path="url(#og-world)">${land}${grid}${lights}</g>${armour(tr.armour, r)}${core(12 * s)}${eyesOf(tr.eyes, r - 1, mood, g, s, -Math.PI / 2, 0.36)}${ell('front')}${sats}`,
    }
  }
  if (stage === 5) {
    // Type II, stellar: the PM a star with a corona, a Dyson swarm of collectors (more with every release) on three
    // tilted orbits, and its old world on an outer one.
    const r = 14 * s
    const rays = g.symmetry === 'radial' ? 12 : g.symmetry === 'bilateral' ? 10 : 14
    let corona = ''
    for (let i = 0; i <= rays * 2; i++) {
      const a = (i / (rays * 2)) * TAU
      const rr = i % 2 ? r + 3 : r + 7.5
      corona += `${i ? 'L' : 'M'}${n2(Math.cos(a) * rr)} ${n2(Math.sin(a) * rr)}`
    }
    const R = 38 * s
    const turn = rand() * 60
    let swarm = ''
    const per = 4 + Math.floor(tr.plates / 3)
    for (let k = 0; k < 3; k++) {
      let cs = ''
      for (let i = 0; i < per; i++) {
        const a = (i / per) * TAU + k
        cs += `<rect x="-2" y="-1.2" width="4" height="2.4" fill="${P.mem}" stroke="${P.core}" stroke-width=".6" transform="translate(${n2(Math.cos(a) * R)} ${n2(Math.sin(a) * R * 0.32)}) rotate(${n2((Math.atan2(Math.cos(a) * 0.32, -Math.sin(a)) * 180) / Math.PI)})"/>`
      }
      swarm += `<g transform="rotate(${n2(turn + k * 60)})"><ellipse rx="${n2(R)}" ry="${n2(R * 0.32)}" fill="none" stroke="${P.nerve}" stroke-width=".9" stroke-dasharray="1.5 2.5"/>${cs}</g>`
    }
    const wa = rand() * TAU
    const world = `<g transform="translate(${n2(Math.cos(wa) * (R + 6))} ${n2(Math.sin(wa) * (R * 0.5))})"><circle r="${n2(4.5 * s)}" fill="${P.deep}" stroke="${P.core}" stroke-width="1"/><path d="M${n2(-6.5 * s)} 0H${n2(6.5 * s)}" stroke="${P.nerve}" stroke-width=".9"/></g>`

    return { r: R + 4, head: r + 6, eyes: eyesAt(tr.eyes, r + 1, -Math.PI / 2, 0.5), svg: `<path d="${corona}Z" fill="${P.core}" fill-opacity=".22" stroke="${P.core}" stroke-width="1"/>${swarm}${world}${core(r)}${eyesOf(tr.eyes, r + 1, mood, g, s, -Math.PI / 2, 0.5)}` }
  }
  // Type III, galactic: spiral arms from the genome (radial 4, bilateral 2 off a bar, spiral 3), a star along them for
  // each done item, a Dyson node for each release, the PM its bulge. Past it (Type III+), each whole K one more dwarf
  // galaxy on its orbit (where from the genome), every third a halo ring: a structure for every tier, without end.
  const tier = stage - 6
  const k = tier > 0 ? 0.8 : 1
  const R = 44 * s * k
  const arms = g.symmetry === 'radial' ? 4 : g.symmetry === 'bilateral' ? 2 : 3
  const r0 = (g.symmetry === 'bilateral' ? 11 : 8) * s * k
  const b = Math.log(R / r0) / 3.3
  let armPath = ''
  const along: Pt[] = []
  for (let j = 0; j < arms; j++) {
    const a0 = (j / arms) * TAU
    let d = g.symmetry === 'bilateral' ? `M0 0` : ''
    for (let i = 0; i <= 30; i++) {
      const th = (i / 30) * 3.3
      const rr = r0 * Math.exp(b * th)
      const p: Pt = [Math.cos(a0 + th) * rr, Math.sin(a0 + th) * rr]
      d += `${d ? 'L' : 'M'}${n2(p[0])} ${n2(p[1])}`
      if (i % 3 === 1) along.push(p)
    }
    armPath += d
  }
  let stars = ''
  for (let i = 0; i < tr.spines + 8; i++) {
    const p = along[Math.floor(rand() * along.length)]!
    stars += `<circle cx="${n2(p[0] + (rand() - 0.5) * 5)}" cy="${n2(p[1] + (rand() - 0.5) * 5)}" r=".9" fill="#ffe7a3"/>`
  }
  let nodes = ''
  for (let i = 0; i < tr.plates; i++) {
    const p = along[(i * 7) % along.length]!
    nodes += `<path d="M${n2(p[0] + 2.4)} ${n2(p[1])}l-1.2 2.08h-2.4l-1.2 -2.08l1.2 -2.08h2.4z" fill="none" stroke="${P.core}" stroke-width=".9"/>`
  }
  let beyond = ''
  let reach = R + 3
  if (tier > 0) {
    const rings = Math.min(3, Math.ceil(tier / 3))
    for (let i = 0; i < rings; i++) beyond += `<circle r="${n2(R + 5 + i * 4)}" fill="none" stroke="${P.core}" stroke-opacity=".5" stroke-dasharray="1.5 3"/>`
    const drawn = Math.min(18, tier)
    for (let i = 0; i < drawn; i++) {
      const a = ((g.seed % 360) * Math.PI) / 180 + i * 2.399963
      const d = R + 9 + (i % 2) * 4
      beyond += `<g transform="translate(${n2(Math.cos(a) * d)} ${n2(Math.sin(a) * d)}) rotate(${n2((a * 180) / Math.PI)})"><circle r="1.8" fill="${P.core}"/><path d="M-4.2 -1.2A4.2 2.2 0 0 1 4.2 0M4.2 1.2A4.2 2.2 0 0 1 -4.2 0" fill="none" stroke="${P.nerve}" stroke-width=".9"/></g>`
    }
    reach = R + 15
  }

  return {
    r: reach,
    head: 13 * s + 6,
    eyes: eyesAt(tr.eyes, 13 * s + 2, -Math.PI / 2, 0.45),
    svg: `<ellipse rx="${n2(R)}" ry="${n2(R * 0.92)}" fill="${P.mem}" fill-opacity=".05" stroke="${P.core}" stroke-opacity=".3" stroke-dasharray="2 3"/>${beyond}<path d="${armPath}" fill="none" stroke="${P.nerve}" stroke-opacity=".35" stroke-width="${n2(3.2 * s * k)}" stroke-linecap="round"/><path d="${armPath}" fill="none" stroke="${P.nerve}" stroke-width="1"/>${stars}${nodes}${armour(tr.armour, 15 * s)}${core(13 * s)}${eyesOf(tr.eyes, 13 * s + 2, mood, g, s, -Math.PI / 2, 0.45)}`,
  }
}

/** A stage as a small icon (the panel's): past, now (filled) or next (dashed). Each plan its own shape. */
function stageIcon(i: number, x: number, y: number, state: 'past' | 'now' | 'next', P: Palette): string {
  const c = state === 'next' ? SLACK : state === 'past' ? DIM : P.core
  const dash = state === 'next' ? ' stroke-dasharray="1.4 1.4"' : ''
  const fa = state === 'now' ? 0.35 : 0
  const g = (inner: string) => `<g aria-hidden="true" transform="translate(${n2(x)} ${n2(y)})" fill="none" stroke="${c}" stroke-width="1.1"${dash}>${inner}</g>`
  if (i === 0) return g(`<circle r="4.2" fill="${c}" fill-opacity="${fa}"/><circle r="1.3" fill="${c}" stroke="none"/>`)
  if (i === 1) return g(`<circle cx="-2.6" cy="1.4" r="2.6" fill="${c}" fill-opacity="${fa}"/><circle cx="2.6" cy="1.4" r="2.6" fill="${c}" fill-opacity="${fa}"/><circle cy="-2.8" r="2.6" fill="${c}" fill-opacity="${fa}"/>`)
  if (i === 2) return g(`<ellipse rx="5.6" ry="4.4" fill="${c}" fill-opacity="${fa}"/><circle cx="-1.8" cy="-1.4" r=".9" fill="${c}" stroke="none"/><circle cx="1.8" cy="-1.4" r=".9" fill="${c}" stroke="none"/><path d="M-5.4 2.4l-2 2M5.4 2.4l2 2"/>`)
  if (i === 3) return g(`<circle r="1.6" fill="${c}" stroke="none"/><circle cy="-4.4" r="2" fill="${c}" fill-opacity="${fa}"/><circle cx="-3.8" cy="2.4" r="2" fill="${c}" fill-opacity="${fa}"/><circle cx="3.8" cy="2.4" r="2" fill="${c}" fill-opacity="${fa}"/><path d="M0 -2.4V0M-1.4 .8L-2.2 1.4M1.4 .8L2.2 1.4"/>`)
  if (i === 4) return g(`<circle r="3.8" fill="${c}" fill-opacity="${fa}"/><ellipse rx="6.4" ry="1.9" transform="rotate(-16)"/><path d="M-3.8 0H3.8"/>`)
  if (i === 5) return g(`<circle r="2.6" fill="${c}" fill-opacity="${fa}"/><path d="M0 -4.8V-3.6M0 4.8V3.6M-4.8 0H-3.6M4.8 0H3.6M-3.4 -3.4l.85 .85M3.4 3.4l-.85 -.85M-3.4 3.4l.85 -.85M3.4 -3.4l-.85 .85"/><ellipse rx="6.4" ry="2" transform="rotate(30)"/>`)
  const spiral = `<circle r="1.6" fill="${c}" stroke="none"/><path d="M1.6 0C1.6 -3 5 -3.4 5.6 -.6M-1.6 0C-1.6 3 -5 3.4 -5.6 .6"/>`

  return g(i === 6 ? `<ellipse rx="5.8" ry="4.6" fill="${c}" fill-opacity="${fa}" stroke="none"/>${spiral}` : `<ellipse rx="5.8" ry="4.6" fill="${c}" fill-opacity="${fa}" stroke="none"/>${spiral}<circle r="6.4" stroke-dasharray="1 1.6"/>`)
}
function moodIcon(mood: Mood, x: number, y: number): string {
  const eye = `<circle r="4.2" fill="#eaf8ff" stroke="${SPACE}" stroke-width=".8"/>`
  const at = (inner: string) => `<g aria-hidden="true" transform="translate(${n2(x)} ${n2(y)})">${inner}</g>`
  if (mood === 'sleepy') return at('<path d="M-4.2 0Q0 3.6 4.2 0" fill="none" stroke="#eaf8ff" stroke-width="1.4" stroke-linecap="round"/>')
  if (mood === 'sick') return at(`${eye}<circle cy="1.4" r="1.8" fill="${SPACE}"/><path d="M-4.2 0A4.2 4.2 0 0 1 4.2 0Z" fill="#3a2a40" stroke="${SPACE}" stroke-width=".8"/>`)
  if (mood === 'restless') return at(`${eye}<circle cx="1.6" r="2" fill="${SPACE}"/>`)

  return at(`${eye}<circle r="2" fill="${SPACE}"/><circle cx="-1" cy="-1.2" r=".8" fill="#fff"/>`)
}

// ── Numbers as people read them ──

/** K with two decimals. */
export const fmtK = (K: number) => K.toFixed(2)
/** A count, short past ten thousand: 1.2 萬 and 3.4 億 in Chinese, 12k, 3.4M and 5.6B in English. */
export function fmtCount(n: number): string {
  const v = Math.ceil(n)
  if (v < 10_000) return String(v)
  const one = (x: number) => (x >= 100 ? String(Math.round(x)) : (Math.round(x * 10) / 10).toString())
  if (getLang() === 'zh-TW') return v < 1e8 ? `${one(v / 1e4)} 萬` : v < 1e12 ? `${one(v / 1e8)} 億` : `${one(v / 1e12)} 兆`

  return v < 1e6 ? `${one(v / 1e3)}k` : v < 1e9 ? `${one(v / 1e6)}M` : v < 1e12 ? `${one(v / 1e9)}B` : `${one(v / 1e12)}T`
}

/**
 * What it takes to reach the next stage, `rem` X away: so many items or releases (a release weighs six). In Chinese a
 * count in 萬 or 億 sits against its measure word: 再 3.2 萬項, not 再 3.2 萬 項.
 */
export function needOf(rem: number, isShort = false): string {
  const said = t(isShort ? 'organism.needShort' : 'organism.need', { n: fmtCount(rem), r: fmtCount(rem / 6) })

  return getLang() === 'zh-TW' ? said.replace(/([萬億兆]) /g, '$1') : said
}

// ── The picture ──

/** Laid-out boxes: [x0, y0, x1, y1, what, isText]. */
export type LaidBox = [number, number, number, number, string, boolean]
/** Every pair of boxes too close: words 3 px across and 2 down from words, 1 from marks; marks may touch marks. */
export function overlapsOf(boxes: readonly LaidBox[]): string[] {
  const out: string[] = []
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      // By index, not destructured: every pair is looked at, and taking a box apart is slow on the engine of Claude Code 2.1.358.
      const a = boxes[i]!
      const b = boxes[j]!
      const ta = a[5]
      const tb = b[5]
      if (!ta && !tb) continue
      const gx = ta && tb ? 3 : 1
      const gy = ta && tb ? 2 : 1
      if (a[0] < b[2] + gx && b[0] < a[2] + gx && a[1] < b[3] + gy && b[1] < a[3] + gy) out.push(`${a[4]} × ${b[4]}`)
    }

  return out
}

export type OrganismOptions = {
  /** The evolution moment, from stage `from`, `age` s in: drawn while it plays (EVOLVE_S). */
  evolve?: { from: number; age: number }
  /** Finished items' energy flowing back to the PM, `age` s in (PULSE_S). */
  pulse?: { codes: string[]; age: number }
  /** Its body (T-160): the computer's and the quota's figures, and whether it sleeps; null, or left out, for none. */
  condition?: Condition | null
  /**
   * The creature alone (T-179), for the band that says the rest in its own words: `small` beside two lines of them, its
   * organs without words; `big` once opened. Neither has panels, figures or a list. Left out: all of it in one picture.
   */
  view?: 'small' | 'big'
  /** The two days of the New Year (T-210), on the small creature alone: a party hat on `eve`, still fireworks with it on `first`. */
  newYear?: 'eve' | 'first'
}
/** The small creature: drawn in a field twice its size, with its organs larger against its body, so that they still read. */
export const SMALL = { width: 104, height: 84, zoom: 2, organs: 1.7 } as const
/** How far out an organ is drawn, its motions included and its faint glow not, before SMALL.organs. */
const drawnTo = (n: { form: FormId; isAgent: boolean; art: FormArt }): number => {
  if (n.form === 'running') return n.isAgent ? 11.2 : 10.5
  if (n.form === 'distress') return 18.6

  return n.form === 'background' || n.form === 'mitosis' || n.form === 'pod' ? 15 : n.art.half / SMALL.organs + 0.7
}
/** More organs than these never stand clear in either picture: no more are tried, for each try lays them all out. */
const MOST_ORGANS = { small: 10, big: 24 } as const
export type OrganismLeaf = { key: string; source: string; alt: string; width: number; height: number }
export type Organism = {
  leaf: OrganismLeaf
  /** Words left out for room (calm organs' in a narrow band): their organs keep their shapes, tooltips and the alt. */
  dropped: string[]
  boxes: LaidBox[]
  overlaps: string[]
  /** How many organs had no room and are said as +N (`view`); their names are in its tooltip and the alt. */
  hidden: number
  genome: Genome
  traits: Traits
  vitals: Vitals
  mood: Mood
  growth: Growth
}
/** How tall the creature's picture is, and the band's with no open item: under the 220 px the band shows whole. */
export const ORGANISM_H = 216

type Node = {
  key: string
  ref: string
  name: string
  form: FormId
  isAgent: boolean
  word: string
  art: FormArt
  items: CosmosItem[]
  isAttention: boolean
  isNear: boolean
  x: number
  y: number
}
const sameId = (a: string | null | undefined, b: string) => !!a && a.trim().toLowerCase() === b.trim().toLowerCase()

/**
 * The band's picture, `room` px wide (hooks/sky.ts bandWidth), ORGANISM_H tall: the creature between its two panels,
 * raising at the left and the monitor at the right (from 700 px), or beside one column of both (narrower). Under them,
 * while items with a progress are open, their list (bandHeight tall in all). With `condition`, its body's figures and why
 * it sleeps come between the two, and the list gives them a row where all three do not fit. `key` and `name` are the
 * project's: its genome is drawn from the key.
 */
export function organismBand(input: CosmosInput, growth: Growth, key: string, name: string, room: number, o: OrganismOptions = {}): Organism {
  const { view } = o
  const isSmall = view === 'small'
  const width = isSmall ? SMALL.width * SMALL.zoom : room
  const g = genomeOf(key)
  const v = vitalsOf(input)
  const tr = traitsOf(growth, g)
  const [mood, moodN] = moodNow(input, !!o.condition?.sleep)
  const isFever = v.lesions > 0
  const P = g.palette
  const PAD = 10
  const height = isSmall ? SMALL.height * SMALL.zoom : ORGANISM_H
  const isWide = !view && width >= 700
  const listed = view ? [] : listedOf(input.items)
  const cells = view ? [] : (o.condition?.cells ?? [])
  const sleep = o.condition?.sleep ?? null
  const isLifted = !view && (cells.length > 0 || !!sleep)
  const sleepRows = sleep && !view ? 1 : 0
  const list = listed.length ? listLayout(width, listed, isLifted ? Math.min(LIST_ROWS, UNDER_ROWS - sleepRows - (cells.length ? 1 : 0)) : LIST_ROWS) : null
  // The figures take a second row, for their words, where one is left.
  const cellRows = cells.length ? Math.min(2, UNDER_ROWS - sleepRows - (list?.rows ?? 0)) : 0
  const lift = isLifted ? LIFT : 0
  /** The list's first baseline. */
  const listY = isLifted ? UNDER_Y + (cellRows + sleepRows) * LIST_STEP : ORGANISM_H + 8
  const total = view ? height : isLifted ? ORGANISM_H + (cellRows + sleepRows + (list?.rows ?? 0) - 1) * LIST_STEP : bandHeight(list?.rows ?? 0)
  const boxes: LaidBox[] = []
  const dropped: string[] = []
  const text = (x: number, y: number, words: string, size: number, fill: string, op: { anchor?: 'middle' | 'end'; bold?: boolean } = {}) => {
    const tw = wideMost(words, size, !!op.bold)
    const x0 = op.anchor === 'middle' ? x - tw / 2 : op.anchor === 'end' ? x - tw : x
    boxes.push([x0 - 1, y - ASC * size, x0 + tw + 1, y + DESC * size, words, true])

    return `<text x="${n2(x)}" y="${n2(y)}" ${FONT} font-size="${size}" fill="${fill}"${op.bold ? ' font-weight="700"' : ''}${op.anchor ? ` text-anchor="${op.anchor}"` : ''} paint-order="stroke" stroke="${SPACE}" stroke-width="3" stroke-linejoin="round">${escapeText(words)}</text>`
  }
  const mark = (x0: number, y0: number, x1: number, y1: number, what: string) => boxes.push([x0, y0, x1, y1, what, false])
  function hit(b: readonly number[]): boolean {
    for (let i = 0; i < boxes.length; i++) {
      const a = boxes[i]!
      const gx = a[5] ? 3 : 1
      const gy = a[5] ? 2 : 1
      if (b[0]! < a[2] + gx && a[0] < b[2]! + gx && b[1]! < a[3] + gy && a[1] < b[3]! + gy) return true
    }

    return false
  }

  // ── Where things go ──
  const panelA = isWide ? 188 : 0
  const panelB = view ? 0 : isWide ? 172 : 188
  const fx0 = isWide ? PAD + panelB + 14 : PAD
  const fx1 = view ? width - PAD : isWide ? width - PAD - panelA - 14 : width - PAD - panelB - 12
  const fy0 = PAD
  const fy1 = height - PAD
  const fw = fx1 - fx0
  const fh = fy1 - fy0
  const s = (isWide ? 1 : 0.9) * tr.scale
  // Asleep, its eyes are shut whatever its mood.
  const eyes = sleep ? 'sleepy' : mood
  const body0 = bodyOf(growth.stage, tr, g, eyes, s, isFever, !isSmall)
  const cx = fx0 + fw / 2
  const cy = fy0 + fh / 2
  const bodyRx = body0.r * (body0.rx ?? 1)

  // ── The organs: every session and agent, laid out by the genome's symmetry, those that need you nearest ──
  const owned = (ref: string, isAgent: boolean) => input.items.filter(i => i.kind !== 'unassigned' && (isAgent ? sameId(i.owner, `agent:${ref}`) || sameId(i.owner, ref) : sameId(i.owner, ref)))
  const agentCode = (a: CosmosAgent) => /^\s*(T-\d+)/i.exec(a.name)?.[1]?.toUpperCase() ?? ''
  const everyNode: Node[] = []
  input.sessions.forEach((one, i) => {
    const form = sessionForm(one.status, one.isHandoff)
    // The band's own short words for each state (the monitor's and the organs' share the room with the creature).
    const word = t(one.isHandoff && one.status === 'running' ? 'organism.word.handoff' : (`organism.word.${one.status}` as MessageKey))
    everyNode.push({ key: `s${i}`, ref: one.ref, name: one.name, form, isAgent: false, word, art: formArt(form, false, { background: one.background, seed: one.name, key: `s${i}` }), items: owned(one.ref, false), isAttention: false, isNear: false, x: 0, y: 0 })
  })
  input.agents.forEach((one, i) => {
    const look = AGENT_LOOK[one.state]
    if (!look) return
    const { form } = look
    const state = t(look.word)
    const code = agentCode(one)
    everyNode.push({ key: `a${i}`, ref: one.ref, name: one.name, form, isAgent: true, word: code ? `${code} ${state}` : state, art: formArt(form, true, { seed: one.name, key: `a${i}` }), items: owned(one.ref, true), isAttention: false, isNear: false, x: 0, y: 0 })
  })
  for (const n of everyNode) {
    if (isSmall) n.art = { ...n.art, half: n.art.half * SMALL.organs, wide: n.art.wide && n.art.wide * SMALL.organs, svg: `<g transform="scale(${SMALL.organs})">${n.art.svg}</g>` }
    n.isAttention = ATTENTION.includes(n.form)
    n.isNear = n.isAttention || n.form === 'running' || n.form === 'mitosis'
  }
  const rank = (n: Node) => (n.isAttention ? 0 : n.isNear ? 1 : n.form === 'background' ? 2 : n.form === 'cocoon' ? 3 : 4)
  const ranked = [...everyNode].sort((a, b) => rank(a) - rank(b))
  const reachX = fw / 2 - 18
  const reachY = fh / 2 - 34
  const clampX = (n: Node, x: number) => Math.max(fx0 + n.art.half + 2, Math.min(fx1 - n.art.half - 2, x))
  const clampY = (n: Node, y: number) => Math.max(fy0 + n.art.half + 2, Math.min(fy1 - n.art.half - 2, y))
  const layOut = (nodes: Node[]) => {
    const N = nodes.length
    nodes.forEach((n, k) => {
      let a: number
      let f: number
      if (g.symmetry === 'spiral') {
        a = -Math.PI + ((k * 0.618034 + 0.13) % 1) * TAU
        f = 0.5 + 0.5 * Math.sqrt((k + 1) / N)
      } else if (g.symmetry === 'bilateral') {
        const side = k % 2 ? 1 : -1
        const j = Math.floor(k / 2)
        const rows = Math.ceil(N / 2)
        const along = rows > 1 ? (j / (rows - 1)) * 2 - 1 : 0
        a = (side < 0 ? Math.PI : 0) + side * along * 0.95
        f = n.isNear ? 0.72 : 1
      } else {
        a = -Math.PI + ((k + 0.5) / N) * TAU - Math.PI / 2 + 0.2
        f = n.isNear ? 0.66 : 1
      }
      const rx = Math.max(bodyRx + 34, reachX * f)
      const ry = Math.max(body0.r + 24, reachY * (0.75 + 0.25 * f))
      n.x = clampX(n, cx + Math.cos(a) * rx)
      n.y = clampY(n, cy + Math.sin(a) * ry)
    })
    const each = everyNode.filter(n => nodes.includes(n))
    // Organs pushed apart where two would touch, and off the body.
    for (let pass = 0; pass < 40; pass++)
      for (let i = 0; i < each.length; i++) {
        // By index: for…of is slow on the engine of Claude Code 2.1.358, and this is looked at 40 times over.
        const p = each[i]!
        for (let j = 0; j < each.length; j++) {
          const q = each[j]!
          if (p === q) continue
          const need = (p.art.wide ?? p.art.half) + (q.art.wide ?? q.art.half) + 10 + (p.items.length + q.items.length) * 6
          const dx = q.x - p.x
          const dy = q.y - p.y
          const d = Math.hypot(dx, dy) || 1
          if (d < need) {
            const push = (need - d) / 2
            q.x = clampX(q, q.x + (dx / d) * push)
            q.y = clampY(q, q.y + (dy / d) * push)
          }
        }
        const dx = (p.x - cx) / (bodyRx || 1)
        const dy = (p.y - cy) / (body0.r || 1)
        const e = Math.hypot(dx, dy)
        const room = 1 + (p.art.half + 4) / body0.r
        if (e < room) {
          const k = room / (e || 1)
          p.x = clampX(p, cx + (p.x - cx) * k + (e ? 0 : bodyRx + p.art.half + 4))
          p.y = clampY(p, cy + (p.y - cy) * k)
        }
      }
  }
  /** Whether the organs stand apart from each other and off the body, as laid out. */
  const isClear = (nodes: Node[]) =>
    nodes.every((p, i) => Math.hypot((p.x - cx) / bodyRx, (p.y - cy) / body0.r) > 1 + (p.art.half * 0.6) / body0.r && nodes.slice(i + 1).every(q => Math.hypot(p.x - q.x, p.y - q.y) >= p.art.half + q.art.half + 1))
  /** Where +N may stand: the corner of the picture no organ is in, the lower right first. */
  const moreSize = 11 * (isSmall ? SMALL.zoom : 1)
  const cornerFor = (nodes: Node[], words: string): [number, number] | null => {
    const w = wideMost(words, moreSize, true)
    const at: [number, number][] = [[fx1 - w, fy1 - DESC * moreSize], [fx0, fy1 - DESC * moreSize], [fx1 - w, fy0 + ASC * moreSize], [fx0, fy0 + ASC * moreSize]]

    return at.find(([x, y]) => nodes.every(n => n.x + n.art.half < x - 2 || n.x - n.art.half > x + w + 2 || n.y + n.art.half < y - ASC * moreSize - 2 || n.y - n.art.half > y + DESC * moreSize + 2)) ?? null
  }
  // The creature alone has as many organs as stand clear; the rest, those that need the person least, are counted (+N).
  let order = view ? ranked.slice(0, MOST_ORGANS[view]) : ranked
  layOut(order)
  while (view && order.length > 1 && !(isClear(order) && (order.length === ranked.length || cornerFor(order, `+${ranked.length - order.length}`)))) layOut((order = order.slice(0, -1)))
  const nodes = everyNode.filter(n => order.includes(n))
  const left = ranked.slice(order.length)

  let organs = ''
  for (const n of nodes) {
    organs += `<g transform="translate(${n2(n.x)} ${n2(n.y)})" data-form="${n.form}"><title>${escapeText(`${n.name} · ${n.word}`)}</title>${n.art.svg}</g>`
    mark(n.x - (n.art.wide ?? n.art.half), n.y - n.art.half, n.x + (n.art.wide ?? n.art.half), n.y + n.art.half, n.word)
  }
  mark(cx - bodyRx, cy - body0.r, cx + bodyRx, cy + body0.r, 'body')
  let more = ''
  if (left.length) {
    const said = `+${left.length}`
    const [x, y] = cornerFor(order, said) ?? [fx0, fy1 - DESC * moreSize]
    more = `<g data-part="more-organs"><title>${escapeText(left.map(n => `${n.name} · ${n.word}`).join('; '))}</title>${text(x, y, said, moreSize, INK, { bold: true })}</g>`
  }

  // ── Asleep: its z's, over the body's shoulder or the free place nearest to it, before any word takes that ──
  let zzz = ''
  if (sleep) {
    const [w, h] = [38, 30]
    const want: Pt = [cx + bodyRx * 0.6, cy - body0.r - 3]
    let at: Pt = [Math.max(fx0 + 2, Math.min(fx1 - w, want[0])), Math.max(fy0 + h, want[1])]
    let near = Infinity
    for (let y = fy0 + h; y <= fy1 - 2; y += 4)
      for (let x = fx0 + 2; x <= fx1 - w; x += 4) {
        const d = Math.hypot(x - want[0], y - want[1])
        if (d < near && !hit([x - 1, y - h, x + w, y + 2])) [near, at] = [d, [x, y]]
      }
    zzz = `<g data-part="asleep" transform="translate(${n2(at[0])} ${n2(at[1])})"><g class="og-zz" fill="none" stroke="#9fc4ff" stroke-linejoin="round" stroke-linecap="round"><path d="M0 -6h6l-6 6h6" stroke-width="1.5"/><path d="M9 -13h8l-8 9h8" stroke-width="1.9"/><path d="M20 -22h11l-11 13h11" stroke-width="2.4"/></g></g>`
    mark(at[0] - 1, at[1] - h, at[0] + w, at[1] + 2, 'zzZ')
  }

  // ── The organs' words, before the buds: those that need you first; then (below) the unassigned spores', then the calm organs' ──
  let words = ''
  const labelOf = (x: number, y: number, half: number, word: string, fill: string, bold: boolean, out: number): string | null => {
    const tw = wideMost(word, 11, bold)
    const up = y - half - 3 - DESC * 11
    const dn = y + half + 3 + ASC * 11
    const sideY = y + 0.36 * 11
    const cand: [number, number, 'middle' | 'start' | 'end'][] = [
      [x, up, 'middle'],
      [x, dn, 'middle'],
      [x + half + 5, sideY, 'start'],
      [x - half - 5, sideY, 'end'],
      [x - 4, up, 'start'],
      [x + 4, up, 'end'],
      [x - 4, dn, 'start'],
      [x + 4, dn, 'end'],
    ]
    const ox = Math.cos(out)
    const oy = Math.sin(out)
    const score = (c: (typeof cand)[number]) => (c[2] === 'middle' ? (c[1] < y ? -oy : oy) * 1.2 : c[1] === sideY ? (c[2] === 'start' ? ox : -ox) : (c[1] < y ? -oy : oy) * 0.8)
    cand.sort((p, q) => score(q) - score(p))
    // Where none of those is free: over or under it, slid along as far as the word still overhangs the organ, then
    // beside it a little higher or lower; nearest first.
    const slide = Math.max(8, Math.floor((tw / 2 + half - 6) / 8) * 8)
    const more: (typeof cand)[number][] = []
    for (let dx = 8; dx <= slide; dx += 8) for (const sx of [-dx, dx]) more.push([x + sx, up, 'middle'], [x + sx, dn, 'middle'])
    for (const dy of [-6, 6, -12, 12]) more.push([x + half + 5, sideY + dy, 'start'], [x - half - 5, sideY + dy, 'end'])
    more.push([x, up - 8, 'middle'], [x, dn + 8, 'middle'])
    more.sort((p, q) => Math.abs(p[0] - x) + Math.abs(p[1] - y) - (Math.abs(q[0] - x) + Math.abs(q[1] - y)))
    const tries = cand.concat(more)
    for (let i = 0; i < tries.length; i++) {
      const one = tries[i]!
      const lx = one[0]
      const ly = one[1]
      const anchor = one[2]
      const x0 = anchor === 'middle' ? lx - tw / 2 : anchor === 'end' ? lx - tw : lx
      const bx = [x0 - 1, ly - ASC * 11, x0 + tw + 1, ly + DESC * 11]
      if (bx[0]! < fx0 || bx[2]! > fx1 || bx[1]! < fy0 || bx[3]! > fy1 || hit(bx)) continue

      return text(lx, ly, word, 11, fill, { anchor: anchor === 'start' ? undefined : anchor, bold })
    }

    return null
  }
  /**
   * Last, for a word that needs the person: the nearest free place within reach of its organ, tied to it by a line in
   * its hue that crosses no word and no other organ. The line is kept clear of the words placed after it.
   */
  let leaders = ''
  const leadered = (n: Node, word: string, fill: string): string | null => {
    const tw = wideMost(word, 11, true)
    const inBox = (px: number, py: number, b: readonly [number, number, number, number, ...unknown[]]) => px > b[0]! - 3 && px < b[2]! + 3 && py > b[1]! - 3 && py < b[3]! + 3
    for (let r = n.art.half + 10; r <= n.art.half + 96; r += 5)
      for (let k = 0; k < 32; k++) {
        const a = (k / 32) * TAU
        const lx = n.x + Math.cos(a) * r
        const ly = n.y + Math.sin(a) * r + 0.36 * 11
        const bx = [lx - tw / 2 - 1, ly - ASC * 11, lx + tw / 2 + 1, ly + DESC * 11]
        if (bx[0]! < fx0 || bx[2]! > fx1 || bx[1]! < fy0 || bx[3]! > fy1 || hit(bx)) continue
        // From the organ's edge to the word's box edge.
        const from: Pt = [n.x + Math.cos(a) * (n.art.half + 1), n.y + Math.sin(a) * (n.art.half + 1)]
        const tx = Math.max(bx[0]!, Math.min(bx[2]!, from[0]))
        const ty = Math.max(bx[1]!, Math.min(bx[3]!, from[1]))
        const pts = Array.from({ length: 13 }, (_, i): Pt => [from[0] + ((tx - from[0]) * i) / 12, from[1] + ((ty - from[1]) * i) / 12])
        const own = [n.x - (n.art.wide ?? n.art.half), n.y - n.art.half, n.x + (n.art.wide ?? n.art.half), n.y + n.art.half]
        if (pts.slice(1, -1).some(p => boxes.some(b => b[4] !== n.word && !(b[0] === own[0] && b[1] === own[1]) && inBox(p[0], p[1], b)))) continue
        const clear = (p: Pt) => p[0] < bx[0]! - 3 || p[0] > bx[2]! + 3 || p[1] < bx[1]! - 3 || p[1] > bx[3]! + 3
        for (const p of pts.slice(1, -1).filter(clear)) mark(p[0] - 1, p[1] - 1, p[0] + 1, p[1] + 1, `line to ${word}`)
        leaders += `<path d="M${n2(from[0])} ${n2(from[1])}L${n2(tx)} ${n2(ty)}" stroke="${fill}" stroke-width="1" stroke-dasharray="2 1.5"/>`

        return text(lx, ly, word, 11, fill, { anchor: 'middle', bold: true })
      }

    return null
  }
  const labelNode = (n: Node) => {
    if (isSmall) return
    const fill = n.isAttention ? n.art.hue : n.form === 'dormant' ? DIM : INK2
    const out = Math.atan2(n.y - cy, n.x - cx)
    const got = labelOf(n.x, n.y, n.art.half, n.word, fill, n.isAttention, out) ?? (n.isAttention ? leadered(n, n.word, fill) : null)
    if (got) words += got
    else if (n.isAgent && n.word.includes(' ')) {
      // An agent's word without its code, where the whole does not fit.
      const short = t(AGENT_LOOK[input.agents[Number(n.key.slice(1))]!.state]!.word)
      const again = labelOf(n.x, n.y, n.art.half, short, fill, n.isAttention, out) ?? (n.isAttention ? leadered(n, short, fill) : null)
      if (again) words += again
      dropped.push(again ? n.word.split(' ')[0]! : n.word)
    } else dropped.push(n.word)
  }
  const labelled = [...nodes].sort((a, b) => rank(a) - rank(b))
  for (const n of labelled.filter(n => n.isAttention)) labelNode(n)

  // ── Limbs from the body to each organ, in the genome's limb style; energy along the live ones ──
  let limbs = ''
  /** Where the limbs run. */
  const limbDots: Pt[] = []
  let beads = ''
  let buds = ''
  /** Where each ringed bud is, for its words once every other word has its place. */
  const ringed: { it: Listed; x: number; y: number; out: number; owner: Node }[] = []
  const swirl = g.symmetry === 'spiral' ? 0.42 : g.symmetry === 'radial' ? 0.22 : 0.12
  const limbTo = (tx: number, ty: number): Pt[] => {
    const a = Math.atan2(ty - cy, tx - cx)
    const st: Pt = [cx + Math.cos(a) * bodyRx * 0.92, cy + Math.sin(a) * body0.r * 0.92]
    const mid: Pt = [(st[0] + tx) / 2, (st[1] + ty) / 2]
    const len = Math.hypot(tx - st[0], ty - st[1])
    const ctrl: Pt = [mid[0] - Math.sin(a) * len * swirl, mid[1] + Math.cos(a) * len * swirl]
    const pts: Pt[] = []
    for (let i = 0; i <= 28; i++) {
      const u = i / 28
      pts.push([(1 - u) ** 2 * st[0] + 2 * (1 - u) * u * ctrl[0] + u * u * tx, (1 - u) ** 2 * st[1] + 2 * (1 - u) * u * ctrl[1] + u * u * ty])
    }

    return pts
  }
  const taper = (pts: Pt[], w0: number, w1: number) => {
    const L: Pt[] = []
    const R: Pt[] = []
    pts.forEach((p, i) => {
      const q = pts[Math.min(pts.length - 1, i + 1)]!
      const r = pts[Math.max(0, i - 1)]!
      const dx = q[0] - r[0]
      const dy = q[1] - r[1]
      const d = Math.hypot(dx, dy) || 1
      const w = (w0 + (w1 - w0) * (i / (pts.length - 1))) / 2
      L.push([p[0] - (dy / d) * w, p[1] + (dx / d) * w])
      R.push([p[0] + (dy / d) * w, p[1] - (dx / d) * w])
    })

    return `M${L.map(p => `${n2(p[0])} ${n2(p[1])}`).join('L')}L${R.reverse().map(p => `${n2(p[0])} ${n2(p[1])}`).join('L')}Z`
  }
  for (const n of nodes) {
    const a = Math.atan2(n.y - cy, n.x - cx)
    const end: Pt = [n.x - Math.cos(a) * (n.art.half - 1), n.y - Math.sin(a) * (n.art.half - 1)]
    const pts = limbTo(end[0], end[1])
    limbDots.push(...pts.filter((_, i) => i % 4 === 0))
    const c = polyline(pts)
    const isSlack = n.form === 'dormant'
    const col = isSlack ? SLACK : n.form === 'lesion' ? HUE.fail : P.nerve
    const w0 = n.isAgent ? 5 : 8
    limbs += `<path d="${taper(pts, w0 * s, 2)}" fill="${col}" fill-opacity="${isSlack ? 0.08 : 0.17}"/><path d="${c.d}" fill="none" stroke="${col}" stroke-width="${n.isAgent ? 0.9 : 1.2}"${isSlack ? ' stroke-dasharray="3 3"' : ''}/>`
    if (g.limbs === 'segmented' && !isSlack) {
      let d = ''
      for (let f = 0.18; f < 0.9; f += 0.14) {
        const p = c.at(f)
        const q = c.at(f + 0.01)
        const dd = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1
        const w = (w0 * s * (1 - f) + 2 * f) / 2 + 0.8
        d += `M${n2(p[0] - ((q[1] - p[1]) / dd) * w)} ${n2(p[1] + ((q[0] - p[0]) / dd) * w)}L${n2(p[0] + ((q[1] - p[1]) / dd) * w)} ${n2(p[1] - ((q[0] - p[0]) / dd) * w)}`
      }
      limbs += `<path d="${d}" stroke="${col}" stroke-width=".9" stroke-opacity=".8"/>`
    } else if (g.limbs === 'fronds' && !isSlack) {
      let d = ''
      for (const f of [0.3, 0.55]) {
        const p = c.at(f)
        const q = c.at(f + 0.02)
        const ang = Math.atan2(q[1] - p[1], q[0] - p[0])
        for (const side of [-1, 1]) d += `M${n2(p[0])} ${n2(p[1])}Q${n2(p[0] + Math.cos(ang + side * 0.9) * 4)} ${n2(p[1] + Math.sin(ang + side * 0.9) * 4)} ${n2(p[0] + Math.cos(ang + side * 0.5) * 8)} ${n2(p[1] + Math.sin(ang + side * 0.5) * 8)}`
      }
      limbs += `<path d="${d}" fill="none" stroke="${col}" stroke-width=".9"/>`
    }
    if (n.form === 'running' || n.form === 'mitosis' || n.form === 'background') {
      const slow = n.form === 'background'
      for (let k = 0; k < 5; k++) {
        const p = c.at(0.12 + k * 0.17)
        beads += `<circle class="og-flow${slow ? ' og-slow' : ''}" cx="${n2(p[0])}" cy="${n2(p[1])}" r="2.1" fill="#effcff" opacity=".5"${phase(k, 5, slow ? 2.5 : v.beat)}/>`
      }
    }
    if (n.form === 'lesion')
      for (const f of [0.74, 0.82, 0.9]) {
        const p = c.at(f)
        beads += `<circle cx="${n2(p[0])}" cy="${n2(p[1])}" r="1.4" fill="${HUE.fail}"/>`
      }
    // Work items: buds beside the organ, on a twig off its limb.
    if (!isSmall) n.items.forEach((it, i) => {
      const from = c.at(0.9)
      let tip: Pt | null = null
      const pref = Math.sin(a) >= 0 ? 1 : -1
      // How far out a bud is drawn: its progress ring, else its own.
      const half = it.progress ? RING_HALF : 5.5
      const tryAt = (px: number, py: number, d: number) => {
        const at: Pt = [Math.max(fx0 + half + 0.5, Math.min(fx1 - half - 0.5, n.x + px * d)), Math.max(fy0 + half + 0.5, Math.min(fy1 - half - 0.5, n.y + py * d))]
        const bx = [at[0] - half, at[1] - half, at[0] + half, at[1] + half]
        const isFree = !boxes.some(b => bx[0]! < b[2] + 1 && b[0] < bx[2]! + 1 && bx[1]! < b[3] + 1 && b[1] < bx[3]! + 1) && !nodes.some(q => q !== n && Math.abs(q.x - at[0]) < q.art.half + half + 1.5 && Math.abs(q.y - at[1]) < q.art.half + half + 1.5)
        if (isFree) tip = at
      }
      for (const side of [pref, -pref])
        for (const [back, far] of [[0, 1], [0.5, 1], [1, 1], [0, 1.5], [0.5, 1.5], [-0.5, 1], [-0.5, 1.5]] as const) {
          if (tip) break
          const px = -Math.sin(a) * side - Math.cos(a) * back
          const py = Math.cos(a) * side - Math.sin(a) * back
          const pl = Math.hypot(px, py)
          tryAt(px / pl, py / pl, (n.art.half * 1.42 + half + 2.5 + i * (2 * half + 1)) * far)
        }
      // A ringed bud is wider: where none of those is free, anywhere round its organ, nearest first.
      if (it.progress) for (let d = n.art.half + half + 3; !tip && d <= n.art.half + 60; d += 6) for (let k = 0; !tip && k < 24; k++) tryAt(Math.cos(a + (k / 24) * TAU), Math.sin(a + (k / 24) * TAU), d)
      if (!tip) {
        // No room for it beside its organ: the item stays in the organ's tooltip, not drawn over another.
        dropped.push(it.code)
        return
      }
      buds += `<path d="M${n2(from[0])} ${n2(from[1])}Q${n2((from[0] + tip[0]) / 2)} ${n2((from[1] + tip[1]) / 2 + 2)} ${n2(tip[0])} ${n2(tip[1])}" fill="none" stroke="${col}" stroke-width="1"/><g transform="translate(${n2(tip[0])} ${n2(tip[1])})" data-bud="${it.kind}"><title>${escapeText(budTip(it))}</title>${bud(it.kind)}${it.progress ? ring(it.progress) : ''}</g>`
      mark(tip[0] - half, tip[1] - half, tip[0] + half, tip[1] + half, `bud ${it.code}`)
      if (it.progress) ringed.push({ it: it as Listed, x: tip[0], y: tip[1], out: Math.atan2(tip[1] - n.y, tip[0] - n.x), owner: n })
    })
  }

  // ── Symbiotes: one for every three agents the PM has run, orbiting slowly ──
  let symb = ''
  for (let i = 0; i < tr.symbiotes; i++) {
    const a = (i / tr.symbiotes) * TAU + 0.5
    const rr = body0.r + 7
    symb += `<g transform="translate(${n2(Math.cos(a) * rr * (body0.rx ?? 1))} ${n2(Math.sin(a) * rr)}) rotate(${n2((a * 180) / Math.PI + 90)})"><path d="M0 -3.2C2.6 -3.2 2.6 1.6 0 1.6C-1.8 1.6 -2.2 3.6 -1 5.4" fill="${P.core}" fill-opacity=".25" stroke="${P.core}" stroke-width="1"/><circle cy="-1" r=".9" fill="${P.core}"/></g>`
  }
  const symbiotes = symb ? `<g transform="translate(${n2(cx)} ${n2(cy)})"><g class="og-orbit og-slow">${symb}</g></g>` : ''

  // ── Sleepy: z's rising from the body ──
  let zz = ''
  if (mood === 'sleepy' && !sleep) {
    const zx = Math.min(fx1 - 14, cx + bodyRx * 0.6)
    const zy = Math.max(fy0 + 10, cy - body0.r - 8)
    zz = `<g transform="translate(${n2(zx)} ${n2(zy)})"><g class="og-zz"><path d="M0 0h5l-5 5h5M7 -8h4l-4 4h4" fill="none" stroke="${INK2}" stroke-width="1.2" stroke-linejoin="round"/></g></g>`
    mark(zx - 1, zy - 9, zx + 15, zy + 6, 'zz')
  }

  // ── The widest gaps between organs: where the unassigned spores and a finished item's pulse go ──
  const gaps = () => {
    const as = nodes.map(n => Math.atan2(n.y - cy, n.x - cx)).sort((a, b) => a - b)
    const out: [number, number][] = []
    for (let i = 0; i < as.length; i++) {
      const a = as[i]!
      const b = i + 1 < as.length ? as[i + 1]! : as[0]! + TAU
      out.push([b - a, (a + b) / 2])
    }

    return out.sort((p, q) => q[0] - p[0]).map(p => p[1])
  }
  const free = nodes.length ? gaps() : [-2.4, 0.6]
  let returning = ''
  if (o.pulse && o.pulse.age < PULSE_S) {
    const a = free[1] ?? free[0] ?? -2.4
    const tip: Pt = [cx + Math.cos(a) * (bodyRx + 26), cy + Math.sin(a) * (body0.r + 22)]
    const c = polyline(limbTo(Math.max(fx0 + 4, Math.min(fx1 - 4, tip[0])), Math.max(fy0 + 4, Math.min(fy1 - 4, tip[1]))))
    let beadsBack = ''
    for (let k = 0; k < 5; k++) {
      const p = c.at(1 - (k + 0.5) / 5)
      const delay = -(((5 - k) % 5) * 1.25) / 5
      beadsBack += `<circle class="og-flow" cx="${n2(p[0])}" cy="${n2(p[1])}" r="2.5" fill="${P.core}" opacity=".45" style="animation-duration:1.25s;animation-iteration-count:2;animation-delay:calc(${n2(delay)}s - var(--og-age,0s))"/>`
    }
    returning = `<g class="og-pulse"><title>${escapeText(t('organism.returned', { codes: o.pulse.codes.join(', ') }))}</title><path d="${c.d}" fill="none" stroke="${P.core}" stroke-opacity=".6" stroke-dasharray="1.5 2.5"/>${beadsBack}</g>`
  }

  // ── The body (and at the evolution moment, the old one giving way to it) ──
  const body = `<g data-part="body" transform="translate(${n2(cx)} ${n2(cy)})"><title>${escapeText(`PM · ${stageName(growth.stage, true)}`)}</title><g class="og-new">${body0.svg}</g></g>`
  let evolve = ''
  if (o.evolve && o.evolve.age < EVOLVE_S && o.evolve.from < growth.stage) {
    const old = bodyOf(o.evolve.from, tr, g, eyes, s, isFever, !isSmall)
    evolve = `<g transform="translate(${n2(cx)} ${n2(cy)})"><g class="og-old">${old.svg.replace(/id="og-world"/g, 'id="og-world-old"').replace(/url\(#og-world\)/g, 'url(#og-world-old)')}</g><circle class="og-burst" r="${n2(body0.r)}" fill="none" stroke="${P.core}" stroke-width="2"/><circle class="og-burst og-b2" r="${n2(body0.r)}" fill="none" stroke="${INK}" stroke-width="1"/></g>`
  }

  let spores = ''
  const unassigned = input.items.filter(i => i.kind === 'unassigned')
  if (unassigned.length && !isSmall) {
    const isRinged = unassigned.every(u => u.progress)
    const said = t('organism.unassigned', { n: unassigned.length })
    const one = (px: number, py: number, isRung: boolean) => {
      let d = ''
      for (let i = 0; i < 8; i++) {
        const aa = (i / 8) * TAU
        d += `M${n2(px + Math.cos(aa) * 3.4)} ${n2(py + Math.sin(aa) * 3.4)}L${n2(px + Math.cos(aa) * 5.4)} ${n2(py + Math.sin(aa) * 5.4)}`
      }

      return `<circle cx="${n2(px)}" cy="${n2(py)}" r="3.4" fill="${HUE.spore}" fill-opacity=".2" stroke="${HUE.spore}" stroke-width="1.2"/><path d="${d}" stroke="${HUE.spore}" stroke-width="1"/>${isRung ? `<g transform="translate(${n2(px)} ${n2(py)})">${ring(unassigned[0]!.progress!)}</g>` : ''}`
    }
    /** Their words: with rings, their codes and percent too, as much of it as finds room. */
    const sayings = isRinged ? [...(unassigned.length <= 3 ? [`${said} · ${unassigned.map(u => u.code).join(', ')} · 0%`] : []), `${said} · 0%`, said] : [said]
    let isPlaced = false
    const angles = [...free, ...Array.from({ length: 12 }, (_, i) => (i / 12) * TAU - Math.PI)]
    const most = Math.min(5, unassigned.length)
    // How many are drawn, how far out each is, and from one to the next. Ringed ones take more room: where all do not
    // fit, fewer (their words count them all), and at last the spores without their rings.
    const plans = [...(isRinged ? Array.from({ length: most }, (_, i) => ({ k: most - i, half: RING_HALF, apart: 19, isRung: true })) : []), { k: most, half: 6, apart: 12, isRung: false }]
    search: for (const { k, half, apart, isRung } of plans) for (const a of angles)
      for (const rr of [body0.r + 24, body0.r + 38, body0.r + 52, body0.r + 68]) {
        const x = Math.max(fx0 + half + 6, Math.min(fx1 - apart * (k - 1) - half - 14, cx + Math.cos(a) * rr * 1.3))
        const y = Math.max(fy0 + half + 6, Math.min(fy1 - half - 6, cy + Math.sin(a) * rr))
        // Their box, with the room they drift (og-drift: 3 px right, 2 up).
        const sb = [x - half - 1, y - half - 6, x + apart * (k - 1) + half + 4, y + half + 3]
        if (sb[2]! > fx1 || hit(sb)) continue
        mark(sb[0]!, sb[1]!, sb[2]!, sb[3]!, 'spores')
        const got = sayings.reduce<string | null>((found, words) => found ?? labelOf(x + (apart / 2) * (k - 1), y, half + 4, words, HUE.spore, false, a), null)
        if (!got) {
          boxes.pop()
          continue
        }
        words += got
        spores = `<g class="og-drift" data-form="spores"><title>${escapeText(`${said}: ${unassigned.map(u => u.code).join(', ')}`)}</title>${unassigned.slice(0, k).map((_, i) => one(x + i * apart, y + (i % 2 ? -4 : 3), isRung)).join('')}</g>`
        isPlaced = true
        break search
      }
    if (!isPlaced) dropped.push(said)
  }
  for (const n of labelled.filter(n => !n.isAttention)) labelNode(n)
  // Last, each ring's code and percent, where there is room: the list, the tooltip and the alt have them all.
  for (const { it, x, y, out, owner } of ringed) {
    // An agent's own word already says the code.
    const isNamed = owner.isAgent && owner.word.startsWith(`${it.code} `) && !dropped.includes(it.code) && !dropped.includes(owner.word)
    const pct = `${it.progress.percent}%`
    const hue = stepHue(it.progress.step)
    const fill = hue === HUE.run ? INK2 : hue
    words += (isNamed ? null : labelOf(x, y, RING_HALF, `${it.code} ${pct}`, fill, false, out)) ?? labelOf(x, y, RING_HALF, pct, fill, false, out) ?? ''
  }

  // ── The New Year's two days: a hat on the PM, and fireworks where there is room (party.ts) ──
  let hat = ''
  let fireworks = ''
  if (isSmall && o.newYear) {
    const at = (r: number, rx = 1): Oval => ({ x: cx, y: cy, rx: r * rx, ry: r })
    const round = (x: number, y: number, r: number): Oval => ({ x, y, rx: r, ry: r })
    const organsAt = nodes.map(n => round(n.x, n.y, drawnTo(n) * SMALL.organs))
    const face = [round(cx, cy, 14 * s), ...(body0.eyes ?? []).map(([x, y]) => round(cx + x, cy + y, EYE * Math.min(1.1, s) + 0.5))]
    // The z's as far as they drift, every word, and the frame's own marks.
    const inTheWay: Box[] = [...boxes.filter(b => b[5] || b[4] === 'zzZ' || b[4] === 'zz').map((b): Box => [b[0], b[1] - (b[5] ? 0 : 6), b[2] + (b[5] ? 0 : 3), b[3]]), [width - 13, 5, width - 5, 13], [5, height - 13, 13, height - 5], [width - 40, 4, width - 16, 5]]
    const field = { width, height, boxes: inTheWay }
    const forHat = { ...field, ovals: [...organsAt, ...face] }
    const put = hatOn(at(body0.head ?? body0.r, body0.rx), forHat) ?? (body0.head ? hatOn(at(body0.r, body0.rx), forHat) : null)
    hat = put?.svg ?? ''
    if (o.newYear === 'first') {
      // Off the body with what grows on it and circles it, and off the limbs.
      const around = at(body0.r + (tr.symbiotes ? 14 : 8), (bodyRx + 14) / (body0.r + 14))
      fireworks = fireworksIn({ ...field, ovals: [around, ...organsAt, ...limbDots.map(([x, y]) => round(x, y, 3)), ...(put?.dots ?? []).map(([x, y, r]) => round(x, y, Math.max(r, 1)))] })
    }
  }

  // ── The panels, and the list under them ──
  const panels = view ? '' : panelsOf()
  const under = underRows()
  const progress = progressList()
  /** Its body's figures, side by side, each with as much of its words as it has room for; then why it sleeps. */
  function underRows(): string {
    if (!isLifted) return ''
    const x0 = 16
    const line = (y: number) => `<path d="M${PAD} ${n2(y)}H${width - PAD}" stroke="#1f2c44"/>`
    let svg = line(UNDER_Y - 14.2)
    if (cells.length) {
      const gap = isWide ? 28 : 14
      const BIG = 18
      const said = (words: string) => wideMost(words, 11)
      const sum = (list: number[]) => list.reduce((n, one) => n + one, 0)
      const room = width - 2 * x0 - (cells.length - 1) * gap
      const equal = room / cells.length
      const headAt = (one: BodyCell, size: number) => wideMost(one.name, size) + 6 + wideMost(one.value, size, true)
      // The narrowest band in English, all three at 100%, has no room for 12 px.
      const VAL = sum(cells.map(one => headAt(one, 12))) <= room ? 12 : 11
      const headW = (one: BodyCell) => headAt(one, VAL)
      const shortest = (one: BodyCell) => said(one.details.at(-1)!)
      // Each as wide as the next; where one could then not say that it is low, each by what it needs.
      const needs = cells.map(one => (cellRows === 2 ? Math.max(headW(one), shortest(one)) : headW(one) + (one.isLow ? 8 + shortest(one) : 0)))
      const base = needs.every(one => one <= equal) ? cells.map(() => 0) : sum(needs) <= room ? needs : cells.map(headW)
      const spare = (room - sum(base)) / cells.length
      const widths = base.map(one => Math.min(380, one + spare))
      const isBig = cellRows === 2 && cells.every((one, i) => Math.max(wideMost(one.name, VAL) + 38, said(one.details[0]!)) + 12 + wideMost(one.value, BIG, true) <= widths[i]!)
      let x = x0
      cells.forEach((one, i) => {
        const w = widths[i]!
        const hue = one.isLow ? HUE.ask : BODY_HUE[one.key]
        const nameW = wideMost(one.name, VAL)
        const bigW = isBig ? wideMost(one.value, BIG, true) : 0
        const valueW = isBig ? 0 : wideMost(one.value, VAL, true)
        const barAt = x + nameW + 8
        let row = text(x, UNDER_Y, one.name, VAL, INK)
        let words: string | undefined
        let barW: number
        if (cellRows === 2) {
          words = isBig ? one.details[0] : one.details.find(d => said(d) <= w)
          barW = isBig ? w - nameW - 8 - 12 - bigW : w - nameW - 8 - 6 - valueW
          row += isBig ? text(x + w, UNDER_Y + 11.5, one.value, BIG, hue, { anchor: 'end', bold: true }) : text(x + w, UNDER_Y, one.value, VAL, hue, { anchor: 'end', bold: true })
          if (words) row += text(x, UNDER_Y + LIST_STEP, words, 11, INK2)
        } else {
          const left = w - nameW - 6 - valueW
          // A bar beside the words where both fit; what is low says so first.
          words = one.details.find(d => said(d) + 8 + 32 <= left) ?? (one.isLow ? one.details.find(d => said(d) + 8 <= left) : undefined)
          barW = Math.min(140, left - 8 - (words ? said(words) + 8 : 0))
          const valueAt = barW >= 24 ? barAt + barW + 6 : x + nameW + 6
          row += text(valueAt, UNDER_Y, one.value, VAL, hue, { bold: true })
          if (words) row += text(valueAt + valueW + 8, UNDER_Y, words, 11, INK2)
        }
        if (barW >= 24) {
          const lit = ((barW - 3) * Math.max(0, Math.min(100, one.fill))) / 100
          row += `<rect x="${n2(barAt)}" y="${n2(UNDER_Y - 7.5)}" width="${n2(barW)}" height="7" rx="3.5" fill="none" stroke="${SLACK}"/>${lit > 0 ? `<rect x="${n2(barAt + 1.5)}" y="${n2(UNDER_Y - 6)}" width="${n2(Math.max(3, lit))}" height="4" rx="2" fill="${hue}"/>` : ''}`
          mark(barAt, UNDER_Y - 7.5, barAt + barW, UNDER_Y - 0.5, `bar ${one.key}`)
        }
        if (i) svg += `<path d="M${n2(x - gap / 2)} ${n2(UNDER_Y - 10)}V${n2(UNDER_Y + (cellRows - 1) * LIST_STEP + 1)}" stroke="#1f2c44"/>`
        svg += `<g data-cell="${one.key}"><title>${escapeText(t('body.said', { name: one.name, value: one.value, detail: one.details[0]! }))}</title>${row}</g>`
        x += w + gap
      })
    }
    if (sleep) {
      const y = UNDER_Y + cellRows * LIST_STEP
      const words = wideMost(sleep.text, 11) <= width - 2 * x0 ? sleep.text : sleep.short
      if (cellRows) svg += line(y - 13)
      svg += `<g data-part="sleep"><title>${escapeText(sleep.text)}</title>${text(x0, y, words, 11, HUE.ask)}</g>`
    }

    return `<g data-part="body-figures">${svg}</g>`
  }
  function progressList(): string {
    if (!list) return ''
    const { x0, between, gap, codeW, pctW, stepW, barW, cols, shown, rest, reserve, cellW } = list
    let svg = `<title>${escapeText(t('progress.meaning'))}</title><path d="M${PAD} ${isLifted ? listY - 13 : height - 5.5}H${width - PAD}" stroke="#1f2c44"/>`
    shown.forEach((it, i) => {
      const col = i % cols
      const x = x0 + col * (cellW + between)
      const y = listY + Math.floor(i / cols) * LIST_STEP
      const right = x + cellW - (col === cols - 1 ? reserve : 0)
      const { percent, step } = it.progress
      const hue = stepHue(step)
      const stepX = right - stepW
      const barX = stepX - gap - pctW - gap - barW
      let row = `<rect x="${n2(x)}" y="${n2(y - 12)}" width="${n2(right - x)}" height="16" fill="#000" fill-opacity="0"/>${text(x, y, it.code, 11, INK, { bold: true })}`
      // The person's own words: cut to the room there is, and clipped to it whatever glyphs they hold.
      const titleX = x + codeW + gap
      const titleW = barX - gap - titleX
      if (titleW >= 28) {
        const words = fitted(lineOf(it.title, 200), 11, titleW - 2)
        if (words) row += `<clipPath id="og-li-${i}"><rect x="${n2(titleX - 1)}" y="${n2(y - 13)}" width="${n2(titleW + 1)}" height="18"/></clipPath><g clip-path="url(#og-li-${i})">${text(titleX, y, words, 11, INK2)}</g>`
      }
      const lit = ((barW - 3) * percent) / 100
      row += `<rect x="${n2(barX)}" y="${n2(y - 7.5)}" width="${n2(barW)}" height="7" rx="3.5" fill="none" stroke="${SLACK}"/>`
      if (lit > 0) row += `<path data-pct="${percent}" d="M${n2(barX + 1.5)} ${n2(y - 4)}h${n2(lit)}" stroke="${hue}" stroke-width="4"${isHeldBack(step) ? ' stroke-dasharray="3 2"' : ''}/>`
      mark(barX, y - 7.5, barX + barW, y - 0.5, `bar ${it.code}`)
      row += text(stepX - gap, y, `${percent}%`, 11, INK, { anchor: 'end', bold: true }) + text(stepX, y, stepWord(step), 11, hue === HUE.run ? INK2 : hue)
      svg += `<g data-item="${escapeText(it.code)}"><title>${escapeText(budTip(it))}</title>${row}</g>`
    })
    if (rest.length) {
      const said = rest.slice(0, 30).map(it => progressLine(it, it.progress, 60))
      const y = listY + (list.rows - 1) * LIST_STEP
      svg += `<g data-part="more"><title>${escapeText(said.join('; ') + (rest.length > said.length ? '; …' : ''))}</title>${text(width - x0, y, t('progress.more', { n: rest.length }), 11, INK, { anchor: 'end', bold: true })}</g>`
    }

    return `<g data-part="progress">${svg}</g>`
  }
  function panelsOf(): string {
    const VAL = isWide ? 14 : 13
    let svg = ''
    const glyph = (k: string, x: number, y: number) => {
      const a = alien(`${k}:${g.script}`, x, y - 9, 9, GLYPH)
      mark(x, y - 9, x + a.w, y + 1, 'glyph')

      return a
    }
    const row = (x: number, w: number, y: number, k: string, word: string, value: string) => {
      const a = glyph(k, x, y)
      let out = a.svg + text(x + a.w + 5, y, word, 11, DIM)
      if (value) out += text(x + w, y, value, VAL, INK, { anchor: 'end', bold: true })

      return out
    }
    const cellPair = (x: number, w: number, y: number, pairs: [string, string, ((x: number, y: number) => string)?][]) => {
      let out = ''
      pairs.forEach(([value, word, icon], i) => {
        const vx = i ? x + w / 2 + 4 : x
        out += text(vx, y, value, VAL, INK, { bold: true })
        let lx = vx + wideMost(value, VAL, true) + 6
        if (icon) {
          out += icon(lx + 5, y - 4.5)
          mark(lx, y - 10, lx + 10, y + 1, 'icon')
          lx += 13
        }
        out += text(lx, y, word, 11, DIM)
      })

      return out
    }
    const miniDistress = (x: number, y: number) => `<g aria-hidden="true" transform="translate(${n2(x)} ${n2(y)})"><circle r="2.4" fill="${HUE.ask}"/><circle r="4.6" fill="none" stroke="${HUE.ask}" stroke-width="1"/></g>`
    const miniLesion = (x: number, y: number) => `<g aria-hidden="true" transform="translate(${n2(x)} ${n2(y)})"><path d="${jagged(5.2, 'mini')}" fill="#3a0e16" stroke="${HUE.fail}" stroke-width="1.1"/></g>`

    // The monitor (wide: at the right; narrow: the top of the one column).
    const ax = isWide ? width - PAD - panelA : width - PAD - panelB
    const aw = isWide ? panelA : panelB
    let y = PAD + Math.ceil(ASC * VAL)
    svg += row(ax, aw, y, 'heart', t('organism.heart'), t('organism.bpm', { n: v.bpm }))
    const ecgTop = y + Math.ceil(DESC * VAL) + 3
    const ecgH = isWide ? 26 : 20
    svg += ecg(ax, ecgTop, aw, ecgH)
    mark(ax, ecgTop, ax + aw, ecgTop + ecgH, 'ecg')
    y = ecgTop + ecgH + 2 + Math.ceil(ASC * VAL)
    svg += cellPair(ax, aw, y, [
      [`${Math.round(v.energy * 100)}%`, t('organism.energy')],
      [`${v.active}/${v.nodes}`, t('organism.active')],
    ])
    y += lineStep(VAL, VAL)
    svg += cellPair(ax, aw, y, [
      [String(v.asking), t('organism.waiting'), miniDistress],
      [String(v.lesions), t(v.lesions === 1 ? 'organism.lesion' : 'organism.lesions'), miniLesion],
    ])
    let aBottom = y + DESC * VAL
    if (isWide) {
      // What it has grown so far.
      y += lineStep(VAL, 11) + 10
      svg += `<path d="M${n2(ax)} ${n2(y - 16)}H${n2(ax + aw)}" stroke="#1f2c44"/>`
      svg += row(ax, aw, y, 'traits', t('organism.grown'), '')
      for (const line of [t('organism.traits1', { plates: tr.plates, eyes: tr.eyes, spines: tr.spines }), t('organism.traits2', { armour: tr.armour, symbiotes: tr.symbiotes }), t(tr.segmented ? 'organism.segmented' : 'organism.smooth')]) {
        y += lineStep(11, 11)
        if (wideMost(line, 11) <= aw) svg += text(ax, y, line, 11, INK2)
      }
      aBottom = y + DESC * 11
    }

    // Raising: the stage, the way to the next and K, the last mutation, the mood, its age; wide, its genome.
    const bx = isWide ? PAD : ax
    const bw = panelB
    // In one column, English fills it to its foot: the two parts stand 4 px closer where the body's figures come under it.
    const apart = isLifted ? 4 : 8
    y = isWide ? PAD + Math.ceil(ASC * VAL) : aBottom + apart + Math.ceil(ASC * VAL)
    if (!isWide) svg += `<path d="M${n2(bx)} ${n2(aBottom + (isLifted ? 2.5 : 5))}H${n2(bx + bw)}" stroke="#2c3a57"/>`
    const st = growth.stage
    const icons = [st - 1, st, st + 1].filter(i => i >= 0)
    icons.forEach((i, k) => (svg += stageIcon(i, bx + 7 + k * 15, y - 5, i < st ? 'past' : i === st ? 'now' : 'next', P)))
    mark(bx, y - 12, bx + icons.length * 15 + 2, y + 2, 'stage icons')
    const nameX = bx + icons.length * 15 + 6
    const nm = stageName(st)
    svg += text(nameX, y, nm, VAL, P.core, { bold: true })
    const kind = stageKind(st)
    if (nameX + wideMost(nm, VAL, true) + 8 + wideMost(kind, 11) <= bx + bw) svg += text(bx + bw, y, kind, 11, DIM, { anchor: 'end' })
    // The way to the next stage, and K (two decimals) beside it.
    const next = nextOf(growth.X)
    const from = stageStart(st)
    const kWord = t('organism.k', { k: fmtK(growth.K) })
    const kw = wideMost(kWord, 11, true)
    const barY = y + Math.ceil(DESC * VAL) + 7
    const barW = bw - kw - 8
    const toNext = Math.max(0, Math.min(1, (growth.X - from) / (next.X - from)))
    svg += `<rect x="${n2(bx)}" y="${n2(barY)}" width="${n2(barW)}" height="7" rx="3.5" fill="none" stroke="${SLACK}"/><rect x="${n2(bx + 1.5)}" y="${n2(barY + 1.5)}" width="${n2(Math.max(4, (barW - 3) * toNext))}" height="4" rx="2" fill="${P.core}"/>`
    // A notch for each release's worth (6) of the way, where they stand 3 px apart.
    const per = (barW - 3) / (next.X - from)
    if (6 * per >= 3) {
      let d = ''
      for (let k = 1; 6 * k * per < barW - 4; k++) d += `M${n2(bx + 1.5 + 6 * k * per)} ${n2(barY + 1)}v5`
      svg += `<path d="${d}" stroke="${SPACE}" stroke-width=".8"/>`
    }
    mark(bx, barY, bx + barW, barY + 7, 'bar')
    svg += text(bx + bw, barY + 7.5, kWord, 11, INK, { anchor: 'end', bold: true })
    y = barY + 7.5 + lineStep(11, 11)
    const rem = next.X - growth.X
    const to = t('organism.to', { name: stageName(next.stage, true) })
    const need = needOf(rem)
    if (wideMost(to, 11, true) + 8 + wideMost(need, 11) <= bw) svg += text(bx, y, to, 11, INK, { bold: true }) + text(bx + bw, y, need, 11, DIM, { anchor: 'end' })
    else {
      svg += text(bx, y, to, 11, INK, { bold: true })
      y += lineStep(11, 11)
      svg += text(bx, y, wideMost(need, 11) <= bw ? need : needOf(rem, true), 11, DIM)
    }
    // The last mutation, and what earned it.
    y += lineStep(11, 11)
    svg += `<path aria-hidden="true" d="M${n2(bx + 4)} ${n2(y - 8)}l3.5 3.5l-3.5 3.5l-3.5 -3.5z" fill="${P.core}"/>`
    mark(bx, y - 9, bx + 8, y, 'mutation')
    const mutation = mutationOf(growth, tr)
    svg += text(bx + 11, y, wideMost(mutation, 11) <= bw - 11 ? mutation : mutation.split(' → ')[1] ?? mutation, 11, INK2)
    // The mood, and the state behind it.
    y += lineStep(11, 11)
    svg += moodIcon(mood, bx + 5, y - 4)
    mark(bx, y - 10, bx + 10, y + 1, 'mood')
    const moodWord = `${t(`organism.mood.${mood}` as MessageKey)} · ${t(`organism.why.${mood}` as MessageKey, { n: moodN })}`
    svg += text(bx + 13, y, moodWord, 11, mood === 'sick' ? HUE.fail : mood === 'restless' ? HUE.ask : mood === 'thriving' ? P.core : DIM)
    // Its age and releases, then (wide) its genome, where there is room.
    const ageY = y + lineStep(11, 11)
    if (ageY + DESC * 11 <= height - PAD) svg += text(bx, ageY, t('organism.age', { d: growth.A, r: growth.R }), 11, DIM)
    const geneY = ageY + lineStep(11, 11)
    if (isWide && geneY + DESC * 11 <= height - PAD) {
      const gl = genomeWords(g)
      if (wideMost(gl, 11) <= bw) svg += text(bx, geneY, gl, 11, DIM)
    }
    if (isWide) svg += `<path d="M${n2(PAD + panelB + 7)} ${PAD + 4}V${n2(height - PAD - 4)}M${n2(width - PAD - panelA - 7)} ${PAD + 4}V${n2(height - PAD - 4)}" stroke="#1f2c44"/>`
    else svg += `<path d="M${n2(ax - 6)} ${PAD + 4}V${n2(height - PAD - 4)}" stroke="#1f2c44"/>`

    return svg
  }
  function ecg(x: number, top: number, w: number, h: number): string {
    const base = top + h * 0.68
    let d = 'M0 0'
    for (let b = 0; b < Math.ceil(w / 40) + 2; b++) {
      const q = b * 40
      d += `L${q + 6} 0Q${q + 8.5} -3 ${q + 11} 0L${q + 15} 0L${q + 16.5} 2L${q + 19} ${n2(-h * 0.6)}L${q + 21.5} 3.5L${q + 23} 0L${q + 27} 0Q${q + 31} -4 ${q + 35} 0L${q + 40} 0`
    }

    return `<defs><clipPath id="og-ecg-clip"><rect x="${n2(x)}" y="${n2(top)}" width="${n2(w)}" height="${h}"/></clipPath></defs><rect x="${n2(x)}" y="${n2(top)}" width="${n2(w)}" height="${h}" fill="url(#og-hex)" stroke="#1f3350" stroke-width=".8"/><g clip-path="url(#og-ecg-clip)"><g transform="translate(${n2(x)} ${n2(base)})"><g class="og-ecg"><path d="${d}" fill="none" stroke="${P.core}" stroke-width="1.4" stroke-linejoin="round"/></g></g></g>`
  }

  const defs =
    '<defs>' +
    `<radialGradient id="og-halo-run"><stop offset="0" stop-color="${HUE.run}" stop-opacity=".35"/><stop offset="1" stop-color="${HUE.run}" stop-opacity="0"/></radialGradient>` +
    `<radialGradient id="og-halo-fail"><stop offset="0" stop-color="${HUE.fail}" stop-opacity=".4"/><stop offset="1" stop-color="${HUE.fail}" stop-opacity="0"/></radialGradient>` +
    `<radialGradient id="og-core"><stop offset="0" stop-color="${SPACE}"/><stop offset=".55" stop-color="${P.deep}"/><stop offset=".86" stop-color="${P.mem}" stop-opacity=".6"/><stop offset="1" stop-color="${P.core}" stop-opacity=".85"/></radialGradient>` +
    `<radialGradient id="og-aura"><stop offset="0" stop-color="${P.mem}" stop-opacity="${n2(0.12 + 0.3 * v.energy * (mood === 'sick' ? 0.6 : 1))}"/><stop offset="1" stop-color="${P.mem}" stop-opacity="0"/></radialGradient>` +
    '<pattern id="og-hex" width="12" height="20.78" patternUnits="userSpaceOnUse"><path d="M3 0L9 0L12 5.2L9 10.39L3 10.39L0 5.2ZM0 15.59L3 10.39M12 15.59L9 10.39M0 15.59L3 20.78L9 20.78L12 15.59" fill="none" stroke="#14233a" stroke-width=".8"/></pattern>' +
    '</defs>'
  const aura = `<ellipse cx="${n2(cx)}" cy="${n2(cy)}" rx="${n2(Math.min(fw / 2, bodyRx * 2.1))}" ry="${n2(Math.min(fh / 2, body0.r * 2.1))}" fill="url(#og-aura)"/>`
  const hex = (x: number, y: number) => `${Array.from({ length: 6 }, (_, i) => `${i ? 'L' : 'M'}${n2(x + Math.cos((i / 6) * TAU) * 3.2)} ${n2(y + Math.sin((i / 6) * TAU) * 3.2)}`).join('')}Z`
  const frame = `<path d="M14 .5H${width - 0.5}V${total - 14}L${width - 14} ${total - 0.5}H.5V14Z" fill="${SPACE}" stroke="#2c3a57"/>${isLifted ? '' : `<path d="${hex(width - 9, 9)}${hex(9, total - 9)}" fill="none" stroke="#3b5274"/><path d="M${width - 40} 4.5H${width - 16}" stroke="#3b5274"/>`}`
  // Asleep, the space dims the creature and its organs; the z's and the words lie over that.
  // In a narrow band that reaches the frame's cut corner, and leaves it out.
  const dimFrom = isWide ? `M${n2(PAD + panelB + 7.5)} ${height - PAD}V${PAD}H${n2(width - PAD - panelA - 7.5)}` : `M1 ${height - PAD}V${PAD + 14}L15 ${PAD}H${n2(width - PAD - panelB - 6.5)}`
  const dimArea = view ? `M1 ${height - 1}V15L15 1H${width - 1}V${height - 15}L${width - 15} ${height - 1}Z` : `${dimFrom}V${height - PAD}Z`
  const dim = sleep ? `<path data-part="dim" d="${dimArea}" fill="${SPACE}" fill-opacity="${SLEEP_DIM}"/>` : ''
  const isEvolving = !!evolve
  const age = isEvolving ? o.evolve!.age : o.pulse?.age ?? 0
  const title = t('organism.title', { project: name, stage: stageName(growth.stage, true), k: fmtK(growth.K) })
  const [shownW, shownH] = isSmall ? [SMALL.width, SMALL.height] : [width, total]
  const source =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${shownW}" height="${shownH}" viewBox="0 0 ${width} ${total}" class="og${isEvolving ? ' og-evolve' : ''}${sleep ? ' og-asleep' : ''}"${age ? ` style="--og-age:${n2(age)}s"` : ''}>` +
    `<title>${escapeText(title)}</title><style>svg:root{width:100%;height:100%}${sleep ? ASLEEP_CSS : motionCss(v.beat)}</style>${defs}${frame}${lift ? `<g transform="translate(0 ${-lift})">` : ''}${aura}${fireworks}<g data-part="tendrils">${limbs}</g>${beads}${returning}${spores}${buds}${evolve}${body}${symbiotes}${zz}<g data-part="organs">${organs}</g>${hat}${dim}${zzz}${leaders}${panels}${under}${progress}${sleep ? `<g opacity="${SLEEP_WORDS}">${words}</g>` : words}${more}${lift ? '</g>' : ''}</svg>`
  const alt = altOf(input, growth, v, mood, moodN, name, everyNode) + (o.condition ? conditionAlt(o.condition) : '')
  if (lift) for (const box of boxes) [box[1], box[3]] = [box[1] - lift, box[3] - lift]

  return { leaf: { key: 'band:organism', source, alt, width: shownW, height: shownH }, dropped, boxes, overlaps: overlapsOf(boxes), hidden: left.length, genome: g, traits: tr, vitals: v, mood, growth }
}

/** The genome in words. */
const genomeWords = (g: Genome) =>
  t('organism.genome', { symmetry: t(`organism.symmetry.${g.symmetry}` as MessageKey), pattern: t(`organism.pattern.${g.pattern}` as MessageKey), limbs: t(`organism.limbs.${g.limbs}` as MessageKey) })

/** The last mutation and what earned it: a release (a plate, or every fourth an eye), an agent (a symbiote) or a scar (armour). */
export function mutationOf(g: Growth, tr: Traits): string {
  if (g.lastEvent === 'agent') return t('organism.mutation', { cause: t('organism.cause.agent', { n: g.agentsEver }), trait: t('organism.trait.symbiote', { n: tr.symbiotes }) })
  if (g.lastEvent === 'scar') return t('organism.mutation', { cause: t('organism.cause.scar', { n: g.scars }), trait: t('organism.trait.armour', { n: tr.armour }) })
  if (g.lastEvent === 'none' || !g.R) return t('organism.newborn')
  const tag = g.releases[g.R - 1]!.tag
  if (g.R % 4 === 0 && tr.eyes < 5) return t('organism.mutation', { cause: tag, trait: t('organism.trait.eye', { n: tr.eyes }) })

  return t('organism.mutation', { cause: tag, trait: t('organism.trait.plate', { n: tr.plates }) })
}

function altOf(input: CosmosInput, growth: Growth, v: Vitals, mood: Mood, moodN: number, name: string, nodes: readonly Node[]): string {
  const zh = getLang() === 'zh-TW'
  // What needs the person first (waiting on you, then lesions, then pods), then the rest as the band ranks them.
  const order: FormId[] = ['distress', 'lesion', 'pod', 'running', 'mitosis', 'background', 'cocoon', 'dormant']
  const list = [...nodes]
    .sort((a, b) => order.indexOf(a.form) - order.indexOf(b.form))
    .map(n => (zh ? `${n.name}（${n.word}）` : `${n.name} (${n.word})`))
    .join(zh ? '、' : '; ')
  const next = nextOf(growth.X)
  const rem = next.X - growth.X
  // It opens with what waits on the person, if anything does.
  const waiting = nodes.filter(n => n.form === 'distress').map(n => (zh ? `${n.name}（${n.word}）` : `${n.name} (${n.word})`))
  const opening = waiting.length ? t('organism.altWaiting', { list: waiting.join(zh ? '、' : '; ') }) : ''

  return opening + t('organism.alt', {
    project: name,
    stage: stageName(growth.stage, true),
    k: fmtK(growth.K),
    kind: stageKind(growth.stage),
    d: growth.A,
    r: growth.R,
    next: stageName(next.stage, true),
    need: needOf(rem),
    mood: t(`organism.mood.${mood}` as MessageKey),
    why: t(`organism.why.${mood}` as MessageKey, { n: moodN }),
    bpm: v.bpm,
    energy: Math.round(v.energy * 100),
    active: v.active,
    count: v.nodes,
    asking: v.asking,
    lesions: v.lesions,
    list: list || t('organism.altNone'),
  }) + (input.items.some(i => i.kind === 'unassigned') ? ` ${t('organism.unassigned', { n: input.items.filter(i => i.kind === 'unassigned').length })}.` : '') + progressAlt(input.items)
}
/** Every open item with its percent and step, in the list's order. */
function progressAlt(items: readonly CosmosItem[]): string {
  const said = listedOf(items).map(it => progressLine(it, it.progress, 40))

  return said.length ? ` ${t('progress.alt', { list: said.join(getLang() === 'zh-TW' ? '；' : '; ') })}` : ''
}

// ── Once, and only once: what the band last showed of a project, kept on disk ──

/** What the band last showed: the stage, and the finished item's close time it last flowed back. */
export type Seen = { stage: number; pulsed: number }
/** A seen record as read from a file: anything else is none. */
export function seenOf(value: unknown): Seen | null {
  const v = value as Seen | null
  if (!v || typeof v !== 'object' || !Number.isFinite(v.stage)) return null

  return { stage: Math.max(0, Math.floor(v.stage)), pulsed: Number.isFinite(v.pulsed) ? v.pulsed : 0 }
}
/**
 * What the band plays now, given what it showed last (`seen`, null when it never showed this project), the stage now
 * and when the last done item closed: the evolution moment when the stage rose (once: the record moves with it), a
 * pulse when an item finished since. The first sight plays nothing: a project met at its stage did not just reach it.
 * A stage lower than the one seen (an item reopened) is not played back, and the record keeps the higher one.
 */
export function evolutionAfter(seen: Seen | null, stage: number, lastDoneAt: number): { seen: Seen; evolve: { from: number } | null; pulse: boolean } {
  if (!seen) return { seen: { stage, pulsed: lastDoneAt }, evolve: null, pulse: false }
  const evolve = stage > seen.stage ? { from: seen.stage } : null
  const pulse = lastDoneAt > seen.pulsed

  return { seen: { stage: Math.max(stage, seen.stage), pulsed: Math.max(lastDoneAt, seen.pulsed) }, evolve, pulse }
}
