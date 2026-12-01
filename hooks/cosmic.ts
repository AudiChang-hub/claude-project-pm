// The project's history as the universe's (T-80): how far it has come, read as redshift on a cosmic timeline, and the
// cumulative layers behind the galaxy (hooks/galaxy.ts): the cosmic microwave background cooling, the cosmic web
// growing, and every done work item a star of the population it was born in. The galaxy's bodies show the work now;
// this shows everything before it, so it only ever grows ("history never goes backwards").
//
// Every number comes from the project's own data through one stated formula (docs/how-it-works.md, "The cosmic
// timeline"); the physics is the standard flat ΛCDM picture with Planck 2018 parameters:
//
//   D  work items done (dropped ones do not count)            the ledger, status done
//   R  releases: git tags vX.Y.Z reachable from HEAD           the core (core/src/releases.ts), kept in the project file
//   A  project age in whole days, from the first item created  the ledger's earliest createdAt
//   S  done items closed at or before the latest release       closedAt (else updatedAt) against that tag's date
//
//   experience      X = D + 6·R + min(A, 365) / 14            a release weighs six items; age a point a fortnight, capped
//   redshift        ln(1+z) = ln(1090) / (1 + (X/26)^1.5)     z = 1089 at X = 0 (recombination), falls toward 0, never 0
//   scale factor    a = 1 / (1+z)
//   CMB temperature T = 2.7255 K · (1+z)                       exact for a blackbody in an expanding universe (T ∝ 1/a)
//   metallicity     [Fe/H] = −∞ with no release (Population III, metal-free);
//                   else −4 · exp(−(G − 1)/3), G = R + S/30    −4 at the first release, toward 0 (the Sun's)
//   population      III with no release; II while [Fe/H] ≤ −1; I above
//   cosmic time     t(z) = (1/H0) ∫₀^{1/(1+z)} da / (a·H(a)/H0), H² ∝ Ωr a⁻⁴ + Ωm a⁻³ + ΩΛ (13.79 Gyr today)
//
// Each done item is a star with the [Fe/H] of the gas it was born in: the releases before it closed, as galactic
// archaeology reads real stars. The epochs are bands of redshift (EPOCHS), their bounds cited in the docs.
//
// Pure vector, no script; CSS animation of transform and opacity only, every step on the half-second
// grid the galaxy's own steps share (the web board's 8 and 6 a second, the pane's 12), so it adds no step of its own:
// the pane's picture carries the rules in its <style>, the web board has them in core/src/web/app.css word for word.

import { escapeText } from './galaxy'
import { getLang, t } from './messages'
import type { MessageKey } from './messages'

const TAU = Math.PI * 2
const n2 = (v: number) => (Math.round(v * 100) / 100).toString()
const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v))
const lerp = (a: number, b: number, u: number) => a + (b - a) * u
const DAY_MS = 86_400_000

// ── The physics ──

/** Today's CMB temperature, K (Fixsen 2009, ApJ 707, 916). */
export const T0 = 2.7255
/** Redshift of recombination, the CMB's last scattering (Planck 2018 VI: z* ≈ 1089.9): where the timeline begins. */
export const Z_FIRST = 1089
const LN_FIRST = Math.log(1 + Z_FIRST)
/** Planck 2018 VI (TT,TE,EE+lowE+lensing+BAO): H0, matter and radiation densities; flat, so Λ is the rest. */
export const PLANCK = { H0: 67.66, Om: 0.3111, Or: 9.1e-5 } as const
const OL = 1 - PLANCK.Om - PLANCK.Or
/** Where the expansion starts to accelerate (q = 0: Ωm(1+z)³ = 2ΩΛ), z ≈ 0.64. */
export const Z_ACCEL = Math.cbrt((2 * OL) / PLANCK.Om) - 1
/** Where dark energy's density passes matter's (Ωm(1+z)³ = ΩΛ), z ≈ 0.30. */
export const Z_LAMBDA = Math.cbrt(OL / PLANCK.Om) - 1

/** How far the project has come: done items, plus six per release, plus a point a fortnight of age (a year at most). */
export const experience = (D: number, R: number, A: number) => Math.max(0, D) + 6 * Math.max(0, R) + Math.min(Math.max(0, A), 365) / 14
/** Redshift from experience: 1089 at none, falling monotonically toward 0 (never reached). */
export const redshiftOf = (X: number) => Math.exp(LN_FIRST / (1 + Math.pow(Math.max(0, X) / 26, 1.5))) - 1
/** The CMB's temperature at redshift z, K. */
export const cmbTemperature = (z: number) => T0 * (1 + z)
/** [Fe/H] after R releases with S items shipped by the latest: null (−∞, metal-free) before the first. */
export const metallicityOf = (R: number, S: number): number | null => (R <= 0 ? null : -4 * Math.exp(-(R + S / 30 - 1) / 3))
export type Population = 'III' | 'II' | 'I'
export const populationOf = (feh: number | null): Population => (feh === null ? 'III' : feh <= -1 ? 'II' : 'I')
/** Where z sits on the log(1+z) timeline: 0 at first light, 1 today. */
export const progressOf = (z: number) => clamp(1 - Math.log(1 + z) / LN_FIRST)

/** Cosmic time at redshift z, billions of years (flat ΛCDM with radiation, Planck 2018; Simpson's rule in ln a). */
export function cosmicTime(z: number): number {
  const hubbleGyr = 977.792 / PLANCK.H0
  const x1 = -Math.log(1 + Math.max(0, z))
  const x0 = Math.log(1e-9)
  const n = 2000
  const h = (x1 - x0) / n
  const f = (x: number) => {
    const a = Math.exp(x)
    return (a * a) / Math.sqrt(PLANCK.Or + PLANCK.Om * a + OL * a ** 4)
  }
  let s = f(x0) + f(x1)
  for (let i = 1; i < n; i++) s += f(x0 + i * h) * (i % 2 ? 4 : 2)

  return (hubbleGyr * s * h) / 3
}

/**
 * The epochs, each a band of redshift holding lo ≤ z < hi (first light: z ≥ 1089). Bounds: recombination (Planck 2018);
 * first stars z ≈ 30–15 (Bromm & Larson 2004); reionization ends z ≈ 6 (Fan et al. 2006; Bosman et al. 2022); the
 * star-formation peak, cosmic noon, z ≈ 3–1 (Madau & Dickinson 2014); then the late universe: still decelerating to
 * Z_ACCEL, accelerating from it, dark energy the larger density from Z_LAMBDA (both from Planck 2018's Ωm).
 */
// Each epoch's hue, a band lived through filled with it and one ahead outlined in it: every one 3:1 or more on the
// timeline's space (#060a12, the same in both themes; non-text contrast, WCAG AA: T-80 QA), and the lime marker 3:1 on each.
export const EPOCHS = [
  { id: 'first', hi: Infinity, lo: Z_FIRST, hue: '#c8641f' },
  { id: 'dark', hi: Z_FIRST, lo: 30, hue: '#56648f' },
  { id: 'dawn', hi: 30, lo: 15, hue: '#7d5fc0' },
  { id: 'reion', hi: 15, lo: 6, hue: '#2f80a4' },
  { id: 'assembly', hi: 6, lo: 3, hue: '#2e8b74' },
  { id: 'noon', hi: 3, lo: 1, hue: '#97741b' },
  { id: 'late', hi: 1, lo: Z_ACCEL, hue: '#7e69a3' },
  { id: 'accel', hi: Z_ACCEL, lo: Z_LAMBDA, hue: '#5b70ab' },
  { id: 'lambda', hi: Z_LAMBDA, lo: 0, hue: '#3f7f9a' },
] as const
export type EpochId = (typeof EPOCHS)[number]['id']
export const epochOf = (z: number): EpochId => EPOCHS.find(e => z >= e.lo && z < e.hi)?.id ?? (z >= Z_FIRST ? 'first' : 'lambda')

// ── The project's history ──

/** A release: its tag (vX.Y.Z) and when it was made, ms (a tag's own date, else its commit's). */
export type Release = { tag: string; at: number }
/** The releases a project file holds, as read from it: anything else is left out, oldest first. */
export function releasesOf(value: unknown): Release[] {
  if (!Array.isArray(value)) return []

  return value
    .filter((r): r is Release => !!r && typeof r === 'object' && typeof (r as Release).tag === 'string' && /^v\d{1,9}\.\d{1,9}\.\d{1,9}$/.test((r as Release).tag) && Number.isFinite((r as Release).at))
    .map(r => ({ tag: r.tag, at: Number(r.at) }))
    .sort((a, b) => a.at - b.at || semver(a.tag) - semver(b.tag))
}
const semver = (tag: string) => tag.slice(1).split('.').reduce((v, part) => v * 1e6 + Number(part), 0)

/** A work item as the history reads it. */
export type HistoryItem = { status: string; createdAt: number; updatedAt?: number; closedAt?: number }

/** The project's history, as the timeline and the layers draw it. `feh` null: −∞ (no release yet). */
export type Cosmic = {
  D: number
  R: number
  A: number
  S: number
  X: number
  z: number
  a: number
  T: number
  /** Where on the timeline: 0 first light, 1 today. */
  m: number
  epoch: EpochId
  feh: number | null
  pop: Population
  /** Cosmic time at z, billions of years. */
  gyr: number
  /** Each release where it shipped: the redshift the project had then. */
  releases: { tag: string; at: number; z: number }[]
  /** Each done item, oldest first: the population it was born in. */
  stars: Population[]
  /** Work items, none of them open: the galaxy is a singularity, its history kept. */
  isAllDone: boolean
}

/** The history of a ledger and its releases at `now`. */
export function cosmicOf(ledger: readonly HistoryItem[], releases: readonly Release[], now: number): Cosmic {
  const items = ledger.filter(i => i && typeof i.createdAt === 'number')
  const closed = (i: HistoryItem) => (typeof i.closedAt === 'number' ? i.closedAt : typeof i.updatedAt === 'number' ? i.updatedAt : i.createdAt)
  const done = items.filter(i => i.status === 'done').map(closed).sort((a, b) => a - b)
  const born = items.length ? Math.min(...items.map(i => i.createdAt)) : now
  const days = (at: number) => Math.max(0, Math.floor((at - born) / DAY_MS))
  const list = releasesOf(releases)
  const shippedBy = (at: number) => done.filter(c => c <= at).length
  const D = done.length
  const R = list.length
  const A = days(now)
  const S = R ? shippedBy(list[R - 1]!.at) : 0
  const X = experience(D, R, A)
  const z = redshiftOf(X)
  const feh = metallicityOf(R, S)
  const stars = done.map(at => {
    const before = list.filter(r => r.at < at)
    return populationOf(metallicityOf(before.length, before.length ? shippedBy(before[before.length - 1]!.at) : 0))
  })

  return {
    D,
    R,
    A,
    S,
    X,
    z,
    a: 1 / (1 + z),
    T: cmbTemperature(z),
    m: progressOf(z),
    epoch: epochOf(z),
    feh,
    pop: populationOf(feh),
    gyr: cosmicTime(z),
    releases: list.map((r, i) => ({ tag: r.tag, at: r.at, z: redshiftOf(experience(shippedBy(r.at), i + 1, days(r.at))) })),
    stars,
    // A ledger with no work item yet is first light, not "all work done" (T-80 QA).
    isAllDone: items.length > 0 && !items.some(i => i.status === 'open'),
  }
}

// ── Numbers as people read them ──

export const fmtZ = (z: number) => (z >= 100 ? String(Math.round(z)) : z >= 10 ? (Math.round(z * 10) / 10).toFixed(1) : z.toFixed(2))
export const fmtT = (T: number) => (T >= 100 ? Math.round(T).toLocaleString('en-US') : T >= 10 ? (Math.round(T * 10) / 10).toFixed(1) : T.toFixed(2))
export const fmtFeh = (f: number | null) => (f === null ? '−∞' : `${f < -0.005 ? '−' : '+'}${Math.abs(f).toFixed(2)}`)
export const fmtA = (a: number) => (a < 0.01 ? a.toExponential(2).replace(/e-(\d+)/, (_, d: string) => `×10⁻${[...d].map(c => '⁰¹²³⁴⁵⁶⁷⁸⁹'[Number(c)]).join('')}`) : a.toFixed(3))
/**
 * Years since the Big Bang in the language's own units: 萬 and 億 in Chinese, thousand, million and billion in English.
 * Each unit holds until its rounded figure reaches the next one (9,999 萬年, then 1 億年), so what is said is never 0 and
 * never goes back as the project grows (T-80 QA: 億年 from 0.01 billion years read "0 億年" for 10 to 50 million).
 */
export function fmtYears(gyr: number, isShort = false): string {
  const k = (key: string) => (isShort ? `cosmic.yrShort.${key}` : `cosmic.yr.${key}`) as MessageKey
  if (getLang() === 'zh-TW') {
    const wan = Math.round(gyr * 1e5)

    return wan < 10_000 ? t(k('small'), { n: wan }) : t(k('mid'), { n: Math.round(gyr * 10) })
  }
  if (Math.round(gyr * 1e6) < 1000) return t(k('small'), { n: Math.round(gyr * 1e6) })
  if (Math.round(gyr * 1000) < 1000) return t(k('mid'), { n: Math.round(gyr * 1000) })

  return t(k('big'), { n: (Math.round(gyr * 10) / 10).toFixed(1) })
}

/** Each figure with its label and what it is made of, for the readouts (the web board's, and the words of the pane's). */
export type Readout = { key: 'z' | 'T' | 'epoch' | 'feh'; label: string; sym: string; value: string; unit: string; sub: string }
export function readoutsOf(c: Cosmic): Readout[] {
  return [
    { key: 'z', label: t('cosmic.label.z'), sym: 'z', value: fmtZ(c.z), unit: '', sub: `a = ${fmtA(c.a)}` },
    { key: 'T', label: t('cosmic.label.T'), sym: '', value: fmtT(c.T), unit: 'K', sub: 'T = 2.7255 K × (1+z)' },
    { key: 'epoch', label: t('cosmic.label.epoch'), sym: '', value: t(`cosmic.epoch.${c.epoch}` as MessageKey), unit: '', sub: t('cosmic.since', { time: fmtYears(c.gyr) }) },
    { key: 'feh', label: t('cosmic.label.feh'), sym: '[Fe/H]', value: fmtFeh(c.feh), unit: '', sub: t(`cosmic.pop.${c.pop}` as MessageKey) },
  ]
}
/** What a release count says: none yet, or how many and the latest. */
export const releaseLine = (c: Cosmic) => (c.R ? t('cosmic.releases', { n: c.R, tag: c.releases[c.R - 1]!.tag }) : t('cosmic.noRelease'))
/** The short line for the epoch, and the singularity's when everything is done. */
export const plainLine = (c: Cosmic) => {
  const line = t(`cosmic.line.${c.epoch}` as MessageKey)

  return c.isAllDone ? `${line}${getLang() === 'zh-TW' ? '' : ' '}${t('cosmic.collapsed')}` : line
}
/** The history said in words, for readers and the pane's alt. */
export const cosmicAlt = (c: Cosmic) =>
  t('cosmic.alt', { epoch: t(`cosmic.epoch.${c.epoch}` as MessageKey), z: fmtZ(c.z), T: fmtT(c.T), feh: fmtFeh(c.feh), pop: t(`cosmic.pop.${c.pop}` as MessageKey), releases: releaseLine(c) })

// ── Alien numerals: (1+z), the factor hydrogen's 21 cm line is stretched by, in base 12, each digit a dial ──

/** The base-12 digits of v, and its twelfths when v < 100 (null otherwise). */
export function alienDigits(v: number): { digits: number[]; frac: number | null } {
  let whole = Math.floor(v)
  let frac = Math.round((v - whole) * 12)
  if (frac === 12) {
    whole += 1
    frac = 0
  }
  const digits: number[] = []
  do {
    digits.unshift(whole % 12)
    whole = Math.floor(whole / 12)
  } while (whole > 0)

  return { digits, frac: v < 100 ? frac : null }
}
/** The numeral as SVG paths at (x, y) top-left, `h` high: each digit a ring with one hand at its hour (0: a dot), a diamond as the point. */
function alienGlyph(v: number, x: number, y: number, h: number, color: string): { svg: string; w: number } {
  const { digits, frac } = alienDigits(v)
  const s = h / 21
  const cell = 20
  const glyph = (d: number, gx: number) => {
    const cx = gx + 9.5
    const a = (d / 12) * TAU - Math.PI / 2
    const ring = `<circle cx="${n2(cx)}" cy="10.5" r="8" fill="none" stroke="${color}" stroke-width="1.3"${d === 0 ? ' stroke-dasharray="2 2.2"' : ''}/><path d="M${n2(cx)} 1.2V3.6" stroke="${color}" stroke-width="1.3"/>`
    const hand = d === 0 ? `<circle cx="${n2(cx)}" cy="10.5" r="1.6" fill="${color}"/>` : `<path d="M${n2(cx)} 10.5L${n2(cx + Math.cos(a) * 6.4)} ${n2(10.5 + Math.sin(a) * 6.4)}" stroke="${color}" stroke-width="1.8" stroke-linecap="round"/><circle cx="${n2(cx)}" cy="10.5" r="1.3" fill="${color}"/>`
    return ring + hand
  }
  let gx = 0
  let out = ''
  for (const d of digits) {
    out += glyph(d, gx)
    gx += cell
  }
  if (frac !== null) {
    out += `<path d="M${gx + 2.5} 16.5l2 2-2 2-2-2z" fill="${color}"/>`
    gx += 6
    out += glyph(frac, gx)
    gx += cell
  }

  return { svg: `<g transform="translate(${n2(x)} ${n2(y)}) scale(${n2(s)})">${out}</g>`, w: gx * s }
}

// ── Motion: the rules both pictures share, and each one's own ──

/**
 * The keyframes: the CMB drifting, the disk turning, the lamp breathing (transform and opacity only), and two motions
 * made of phases: matter flowing along the filaments (four copies of the dashes, each a quarter of a dash period on, lit
 * one after another; a phase is an opacity step), and the photon running to the marker (a translation by its own width).
 * Measured (T-80): an animated stroke-dashoffset is serviced on every frame whatever its steps, which doubled the
 * board's main thread; opacity and transform step only on their steps.
 */
const COSMIC_KEYFRAMES = [
  '@keyframes mx-drift{from{transform:translate(0,0)}to{transform:translate(-12px,6px)}}',
  '@keyframes mx-turn{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}',
  '@keyframes mx-lamp{from{opacity:.45}to{opacity:1}}',
  '@keyframes mx-flow{0%{opacity:1}25%,100%{opacity:0}}',
  '@keyframes mx-run{from{transform:translateX(0)}to{transform:translateX(100%)}}',
  '.mx-run{transform-box:fill-box}',
]
/**
 * Each motion: name, seconds a lap, steps, there and back, and its phases. The layers behind the galaxy cover all of it,
 * so they step every two seconds, all on the same steps (each step records the whole picture's paint once: measured,
 * once a second cost the board's main thread a sixth more); the timeline's small parts once a second. Every step on
 * the half-second grid of the galaxy's own steps.
 */
const COSMIC_MOVES = [
  ['drift', 'mx-drift', 30, 15, true, 1],
  ['turn', 'mx-turn', 600, 300, false, 1],
  ['lamp', 'mx-lamp', 2, 2, true, 1],
  ['flow', 'mx-flow', 8, 4, false, 4],
  ['run', 'mx-run', 8, 8, false, 1],
] as const
type CosmicMove = (typeof COSMIC_MOVES)[number][0]
const moveOf = (cls: CosmicMove) => COSMIC_MOVES.find(m => m[0] === cls)!
/** Phase k of a motion of n phases is lit k steps after phase 0: its delay, seconds (before the clock). */
const phaseDelay = (cls: CosmicMove, k: number) => {
  const [, , d, , , n] = moveOf(cls)

  return -(((n - k) % n) * d) / n
}
const moveRule = ([cls, name, d, n, alt]: (typeof COSMIC_MOVES)[number], delay: (s: number) => string) => `.mx-${cls}{animation:${name} ${d}s steps(${n})${delay(0)} infinite${alt ? ' alternate' : ''}}`
const phaseRules = (delay: (s: number) => string) =>
  COSMIC_MOVES.flatMap(([cls, , , , , n]) => Array.from({ length: n - 1 }, (_, i) => `.mx-${cls}.mx-k${i + 1}{animation-delay:${delay(phaseDelay(cls, i + 1)).trim()}}`))
const webDelay = (s: number) => ` calc(${n2(s)}s - var(--gx-t,0s))`
/** The pane's picture: in its own <style>; each part's delay from the pane's clock, in a style attribute of its own. */
export const COSMIC_PANE_CSS: readonly string[] = [...COSMIC_KEYFRAMES, ...COSMIC_MOVES.map(m => moveRule(m, () => ''))]
/**
 * The web board's (its CSP takes no inline style): in core/src/web/app.css word for word (core/test/cosmic.spec.ts),
 * every delay from the board's clock (--gx-t, to the millisecond), so a picture drawn again carries on where it was.
 */
export const COSMIC_WEB_CSS: readonly string[] = [...COSMIC_KEYFRAMES, ...COSMIC_MOVES.map(m => moveRule(m, webDelay)), ...phaseRules(webDelay)]

export type CosmicOptions = { mode: 'pane' | 'web'; clock?: number }
/**
 * A part's motion: its class (and phase k's), and on the pane its delay from the clock (on the grid), so it carries on
 * where it was. A phase other than the first stands unlit in a still frame (opacity 0, which the motion overrides).
 */
function moving(cls: CosmicMove, o: CosmicOptions, k = 0): string {
  const still = k ? ' opacity="0"' : ''
  const names = k ? `mx-${cls} mx-k${k}` : `mx-${cls}`
  if (o.mode === 'web') return ` class="${names}"${still}`
  const [, , d, , alt] = moveOf(cls)
  const lap = alt ? 2 * d : d
  const at = (o.clock ?? 0) - phaseDelay(cls, k)
  const delay = Math.round((((at % lap) + lap) % lap) * 2) / 2

  return ` class="${names}"${still} style="animation-delay:-${n2(delay)}s"`
}

// ── The layers behind the galaxy ──

/** A seeded random: the same history draws the same picture. */
function rng(seed: number) {
  let s = seed >>> 0 || 1
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let r = Math.imul(s ^ (s >>> 15), 1 | s)
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296
  }
}
function mix(stops: readonly string[], u: number): string {
  const seg = clamp(u) * (stops.length - 1)
  const i = Math.min(stops.length - 2, Math.floor(seg))
  const f = seg - i
  const p = (h: string) => [1, 3, 5].map(k => parseInt(h.slice(k, k + 2), 16))
  const a = p(stops[i]!)
  const b = p(stops[i + 1]!)

  return `#${a.map((v, k) => Math.round(lerp(v, b[k]!, f)).toString(16).padStart(2, '0')).join('')}`
}

/** The galaxy's sizes (hooks/galaxy.ts SPECS): the frame, its cut corners, the disk the stars sit in. */
const FRAMES = { pane: { w: 428, h: 236, k: 1, cut: 14, disk: [46, 196, 0.5] }, web: { w: 900, h: 470, k: 1.55, cut: 14, disk: [76, 380, 0.48] } } as const
/** How many done items are drawn as stars at most; past it, one in n. */
const MAX_STARS = 110
const POP_HUE: Record<Population, string> = { III: '#a9d2ff', II: '#ffb979', I: '#ffe7a3' }

/**
 * What the galaxy draws behind its bodies (centred on 0,0, inside its frame): the CMB, a field of warm and cool spots
 * whose color cools and whose spots grow with the scale factor (structure stretched by expansion), fading as it cools;
 * the cosmic web, filaments revealed shortest first (structure forms bottom-up) as far as the history has come, a faint
 * scaffold of dark matter always there, halos lit at the well-joined nodes; and a star per done item.
 */
export function cosmicBackdrop(c: Cosmic, specName: 'pane' | 'web', o: CosmicOptions): string {
  const { w, h, k, cut } = FRAMES[specName]
  const r = rng(7)
  const f = 1 - c.m
  // ── The CMB: amber at first light, deep red by reionization, a faint violet today. ──
  const hot = mix(['#c8641f', '#b0443a', '#7462e6'], c.m)
  const mid = mix(['#2c1208', '#1f0f28', '#0c1328'], c.m)
  const cold = mix(['#0a0402', '#070510', '#05080f'], c.m)
  const op = 0.16 + 0.46 * f
  // The spots stay clear of the frame's edge and its cut corners, as far as they drift (mx-drift: 12, 6).
  // Many small, faint spots overlapping read as a mottled field; fewer and larger as the scale factor grows.
  const spot = lerp(4.5, 13, c.m) * k
  const count = Math.round(clamp((0.55 * w * h) / (Math.PI * spot * spot), 36, 64))
  const spots = (fill: string, opacity: number) => {
    const list = Array.from({ length: count }, () => {
      const rr = spot * (0.4 + r() * 1.2)
      const mx = Math.max(0, w / 2 - rr - cut - 14)
      const my = Math.max(0, h / 2 - rr - cut - 8)
      return `<circle cx="${n2((r() * 2 - 1) * mx)}" cy="${n2((r() * 2 - 1) * my)}" r="${n2(rr)}"/>`
    })

    return `<g fill="${fill}" fill-opacity="${n2(opacity)}">${list.join('')}</g>`
  }
  const inset = 2
  const base = `<path d="M${n2(-w / 2 + cut + inset)} ${n2(-h / 2 + inset)}H${n2(w / 2 - inset)}V${n2(h / 2 - cut - inset)}L${n2(w / 2 - cut - inset)} ${n2(h / 2 - inset)}H${n2(-w / 2 + inset)}V${n2(-h / 2 + cut + inset)}Z" fill="${mid}" fill-opacity="${n2(op)}"/>`
  const cmb = `<g class="mx-cmb">${base}<g${moving('drift', o)}>${spots(hot, op * 0.26)}${spots(hot, op * 0.18)}${spots(cold, 0.3)}</g></g>`

  // ── The cosmic web: 64 nodes in nine clumps; each joined to its three nearest; shortest filaments first. ──
  const rw = rng(11)
  const iw = w / 2 - 18
  const ih = h / 2 - 12
  const centres = Array.from({ length: 9 }, () => [(rw() * 2 - 1) * iw, (rw() * 2 - 1) * ih] as const)
  const nodes = Array.from({ length: 64 }, (_, i) => {
    if (i < 9) return centres[i]!
    const cc = centres[Math.floor(rw() * 9)]!
    const a = rw() * TAU
    const d = Math.pow(rw(), 0.7) * Math.min(w, h) * 0.42
    return [clamp(cc[0] + Math.cos(a) * d, -iw, iw), clamp(cc[1] + Math.sin(a) * d * 0.8, -ih, ih)] as const
  })
  const seen = new Set<string>()
  const edges: [number, number, number][] = []
  nodes.forEach((p, i) =>
    nodes
      .map((q, j) => [j, (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2] as const)
      .filter(([j]) => j !== i)
      .sort((a, b) => a[1] - b[1])
      .slice(0, 3)
      .forEach(([j, d]) => {
        const key = i < j ? `${i}-${j}` : `${j}-${i}`
        if (!seen.has(key)) {
          seen.add(key)
          edges.push([i, j, d])
        }
      }),
  )
  edges.sort((a, b) => a[2] - b[2])
  const grown = clamp((c.m - 0.04) / 0.86)
  const shown = edges.slice(0, Math.round(edges.length * Math.pow(grown, 0.8)))
  const line = ([i, j]: [number, number, number]) => `M${n2(nodes[i]![0])} ${n2(nodes[i]![1])}L${n2(nodes[j]![0])} ${n2(nodes[j]![1])}`
  const degree = new Map<number, number>()
  for (const [i, j] of shown) {
    degree.set(i, (degree.get(i) ?? 0) + 1)
    degree.set(j, (degree.get(j) ?? 0) + 1)
  }
  const halos = c.m > 0.3 ? [...degree].filter(([, d]) => d >= 3).map(([i, d]) => `<circle cx="${n2(nodes[i]![0])}" cy="${n2(nodes[i]![1])}" r="${n2((0.6 + d * 0.25) * k)}"/>`).join('') : ''
  const lit = shown.map(line).join('')
  const web =
    `<g class="mx-web" fill="none"><path d="${edges.map(line).join('')}" stroke="#3a4a72" stroke-opacity=".3" stroke-width=".6" stroke-dasharray="1 4"/>` +
    (lit ? `<path d="${lit}" stroke="#7d9cff" stroke-opacity=".34" stroke-width="${n2(0.8 * Math.sqrt(k))}"/>${[0, 1, 2, 3].map(q => `<path d="${lit}" stroke="#c9d8ff" stroke-opacity=".55" stroke-width="${n2(Math.sqrt(k))}" stroke-dasharray="2 14"${q ? ` stroke-dashoffset="${-4 * q}"` : ''}${moving('flow', o, q)}/>`).join('')}` : '') +
    (halos ? `<g fill="#c9d8ff" fill-opacity=".8">${halos}</g>` : '') +
    '</g>'

  // ── The stars: one per done item (one in n past MAX_STARS), shaped by the population it was born in. ──
  const [R0, R1, flat] = FRAMES[specName].disk
  const per = Math.max(1, Math.ceil(c.stars.length / MAX_STARS))
  const order = clamp(c.m * 1.1)
  const shapes = c.stars
    .map((pop, i) => [pop, i] as const)
    .filter(([, i]) => i % per === 0)
    .map(([pop, i]) => {
      const rs = rng(1000 + i)
      const rad = R0 + Math.pow(rs(), 0.8) * (R1 - R0)
      const arm = Math.floor(rs() * 2)
      // Two logarithmic arms, sharper the further the history has come.
      const th = arm * Math.PI + Math.log(rad / R0) / Math.tan(0.38) + (rs() - 0.5) * lerp(TAU, 0.7, order)
      const x = Math.cos(th) * rad
      const y = Math.sin(th) * rad
      const hue = POP_HUE[pop]
      if (pop === 'III') {
        const a = 3.2 * k
        const b = 0.8 * k
        return `<path d="M${n2(x)} ${n2(y - a)}L${n2(x + b)} ${n2(y - b)}L${n2(x + a)} ${n2(y)}L${n2(x + b)} ${n2(y + b)}L${n2(x)} ${n2(y + a)}L${n2(x - b)} ${n2(y + b)}L${n2(x - a)} ${n2(y)}L${n2(x - b)} ${n2(y - b)}Z" fill="${hue}"/>`
      }
      if (pop === 'II') return `<circle cx="${n2(x)}" cy="${n2(y)}" r="${n2(1.2 * k)}" fill="${hue}"/>`
      return `<circle cx="${n2(x)}" cy="${n2(y)}" r="${n2(1.9 * k)}" fill="none" stroke="${hue}" stroke-width=".7"/><circle cx="${n2(x)}" cy="${n2(y)}" r="${n2(0.6 * k)}" fill="${hue}"/>`
    })
    .join('')
  const stars = shapes ? `<g class="mx-stars" opacity=".85"><g transform="scale(1 ${n2(flat)})"><g${moving('turn', o)}>${shapes}</g></g></g>` : ''

  return `<g class="mx-back">${cmb}${web}${stars}</g>`
}

// ── The timeline ──

/** The timeline's sizes: the pane's (and the web board's on a phone), the web board's wide. `isFull`: with the readouts in it (the pane). */
const LINES = { pane: { w: 428, s: 1 }, narrow: { w: 360, s: 1 }, wide: { w: 900, s: 1.45 } } as const
export type TimelineSize = keyof typeof LINES
/** How tall the timeline is at `size`: the pane's at most 154 (its galaxy grows by that and a gap of 6). */
export const timelineHeight = (size: TimelineSize, isFull: boolean) => Math.round((isFull ? 154 : 130) * LINES[size].s)

const INK = '#e8f7ff'
const INK2 = '#c6d2e6'
const DIM = '#aab4c8'
const FAINT = '#8e9ab3'
const LIME = '#c4f550'
const SPACE = '#060a12'
const FONT = `font-family="Bahnschrift,'Segoe UI','Microsoft JhengHei',system-ui,sans-serif"`
/** How wide a text is drawn, roughly: a CJK character a font size, others about 0.56 of one. */
const wide = (text: string, size: number) => [...text].reduce((sum, ch) => sum + (ch.charCodeAt(0) > 0x2e7f ? size : size * 0.56), 0)

/** Text split into at most `lines` lines of `width`: by word in English, by character in Chinese. */
function wrap(text: string, size: number, width: number, lines: number): string[] {
  const parts = getLang() === 'zh-TW' ? [...text] : text.split(/(?<= )/)
  const out: string[] = ['']
  for (const part of parts) {
    const last = out[out.length - 1]!
    if (wide(last + part, size) > width && last.trim()) out.push(part.trimStart())
    else out[out.length - 1] = last + part
  }
  if (out.length > lines) {
    out.length = lines
    out[lines - 1] = `${out[lines - 1]!.replace(/.$/u, '')}…`
  }

  return out.map(l => l.trimEnd())
}

/**
 * The cosmic timeline: from the Big Bang (a cap: the plasma before first light) and first light (z = 1089) to today on
 * a log(1+z) scale, each epoch a band (lived through: solid; ahead: outlined and hatched), the z ticks with cosmic time
 * under them, a diamond per release where it shipped, the project's marker (a lime needle and lamp) and a photon running
 * from first light to it; above, the redshift and the CMB temperature, and (1+z) in alien numerals. `isFull` (the pane):
 * with the epoch, [Fe/H] and its line in words, which the web board shows as text beside it.
 */
export function timelineSvg(c: Cosmic, size: TimelineSize, o: CosmicOptions & { isFull: boolean }): { svg: string; h: number; w: number } {
  const { w: W, s } = LINES[size]
  const H = timelineHeight(size, o.isFull)
  const pad = 14 * s
  const cap = 26 * s
  const x0 = pad + cap
  const x1 = W - pad
  const X = (z: number) => x0 + progressOf(z) * (x1 - x0)
  const by = 65 * s
  const bh = 18 * s
  const now = X(c.z)
  const text = (x: number, y: number, words: string, size2: number, fill: string, extra = '') => `<text x="${n2(x)}" y="${n2(y)}" ${FONT} font-size="${n2(size2 * s)}" fill="${fill}"${extra}>${escapeText(words)}</text>`

  // Row 1: the title, and the figures; row 2: the epoch and the metals (the pane), and (1+z) in alien numerals.
  const zt = `z ${fmtZ(c.z)} · ${fmtT(c.T)} K`
  let head = text(pad, 14 * s, t('cosmic.title'), 11, INK2, ' font-weight="600"') + text(W - pad, 14 * s, zt, 12, INK, ' text-anchor="end" font-weight="600"')
  const alien = alienGlyph(1 + c.z, 0, 0, 12 * s, LIME)
  const alienX = W - pad - alien.w
  const plusZ = `1+z ${fmtZ(1 + c.z)}`
  head += `<g aria-hidden="true">${alienGlyph(1 + c.z, alienX, 20 * s, 12 * s, LIME).svg}</g>` + text(alienX - 6 * s, 30 * s, plusZ, 10, FAINT, ' text-anchor="end"')
  const room = alienX - 6 * s - wide(plusZ, 10 * s) - 10 * s - pad
  if (o.isFull) {
    const epoch = t(`cosmic.epoch.${c.epoch}` as MessageKey)
    const metals = `[Fe/H] ${fmtFeh(c.feh)} · ${t(`cosmic.pop.${c.pop}` as MessageKey)}`
    const ew = wide(epoch, 12 * s)
    head += text(pad, 30 * s, epoch, 12, LIME, ' font-weight="700"')
    if (ew + 8 * s + wide(metals, 10.5 * s) <= room) head += text(pad + ew + 8 * s, 30 * s, metals, 10.5, INK2)
  } else if (wide(releaseLine(c), 10.5 * s) <= room) head += text(pad, 30 * s, `◆ ${releaseLine(c)}`, 10.5, DIM)

  // The bands: lived through solid, ahead outlined and hatched (a hatch drawn as lines: it reads without color).
  let bands = ''
  let hatch = ''
  const gap = 5 * s
  for (const e of EPOCHS.slice(1)) {
    const a = X(e.hi)
    const b = X(e.lo)
    const lived = Math.min(b, now)
    if (lived > a) bands += `<rect x="${n2(a)}" y="${n2(by)}" width="${n2(lived - a)}" height="${n2(bh)}" fill="${e.hue}"/>`
    if (lived < b) {
      const from = Math.max(a, lived)
      bands += `<rect x="${n2(from)}" y="${n2(by + 0.5)}" width="${n2(b - from)}" height="${n2(bh - 1)}" fill="none" stroke="${e.hue}" stroke-width="${n2(s)}"/>`
      // 45° lines x + y = k across [from, b] × [by, by + bh].
      for (let k = from + by; k < b + by + bh; k += gap) {
        const xa = Math.max(from, k - (by + bh))
        const xb = Math.min(b, k - by)
        if (xb - xa > 0.5) hatch += `M${n2(xa)} ${n2(k - xa)}L${n2(xb)} ${n2(k - xb)}`
      }
    }
    bands += `<path d="M${n2(a)} ${n2(by - 3 * s)}V${n2(by + bh)}" stroke="${SPACE}" stroke-width="${n2(1.5 * s)}"/>`
  }
  // The hatch at full strength: 4.5:1 on the space (at .7 it was 2.75:1, under the 3:1 a shape needs: T-80 QA).
  if (hatch) bands += `<path class="mx-hatch" d="${hatch}" stroke="#6b789a" stroke-width="${n2(0.9 * s)}"/>`
  // The cap before first light, on no scale.
  bands += `<rect x="${n2(pad)}" y="${n2(by)}" width="${n2(cap - 3 * s)}" height="${n2(bh)}" fill="#c8641f" fill-opacity=".8"/>`

  // The names: the epoch now first, then the rest where they fit (above, below, higher above); one that fits nowhere is
  // left out (it is in the readouts and the legend).
  const rows = [by - 6 * s, by + bh + 12 * s, by - 18 * s]
  const taken: [number, number][][] = [[], [], []]
  const big = t('cosmic.bigBang')
  taken[0]!.push([pad - 2, pad + wide(big, 10 * s) + 2])
  // The lamp under the marker keeps its place in the row below the bar.
  taken[1]!.push([now - 8 * s, now + 8 * s])
  let names = text(pad, rows[0]!, big, 10, DIM)
  const order = [...EPOCHS.slice(1)].sort((a, b) => Number(b.id === c.epoch) - Number(a.id === c.epoch))
  for (const e of order) {
    const here = e.id === c.epoch
    const word = t(`cosmic.epoch.${e.id}` as MessageKey)
    const nw = wide(word, (here ? 11 : 10.5) * s)
    const cx = clamp((X(e.hi) + X(e.lo)) / 2, x0 + nw / 2, x1 - nw / 2)
    const span: [number, number] = [cx - nw / 2 - 3 * s, cx + nw / 2 + 3 * s]
    const row = taken.findIndex(list => list.every(([l, r]) => span[1] <= l || span[0] >= r))
    if (row < 0) continue
    taken[row]!.push(span)
    const past = X(e.lo) <= now
    names += text(cx, rows[row]!, word, here ? 11 : 10.5, here ? LIME : past ? INK : DIM, ` text-anchor="middle" font-weight="${here ? 700 : 500}"`)
  }

  // The z ticks, and cosmic time under some of them (in small type: what a clock would say).
  const ticks = [Z_FIRST, 100, 30, 10, 3, 1, 0]
    .map(z => `<path d="M${n2(X(z))} ${n2(by + bh)}V${n2(by + bh + 4 * s)}" stroke="#6b789a" stroke-width="${n2(s)}"/>` + text(X(z), by + bh + 24 * s, z === 0 ? 'z 0' : String(z), 10, DIM, ` text-anchor="${z === 0 ? 'end' : z === Z_FIRST ? 'start' : 'middle'}"`))
    .join('')
  const years = [Z_FIRST, 30, 6, 0].map(z => text(X(z), by + bh + 36 * s, fmtYears(cosmicTime(z), true), 9.5, FAINT, ` text-anchor="${z === 0 ? 'end' : z === Z_FIRST ? 'start' : 'middle'}"`)).join('')
  // A diamond per release, where it shipped.
  const releases = c.releases.map(r => `<path d="M${n2(X(r.z))} ${n2(by - 2 * s)}l${n2(3 * s)} ${n2(3 * s)}l${n2(-3 * s)} ${n2(3 * s)}l${n2(-3 * s)} ${n2(-3 * s)}z" fill="#f4f8ff" stroke="${SPACE}" stroke-width=".8"/>`).join('')
  // The photon running from first light to the marker in eight steps: its group spans the way (an unfilled rect), so a
  // step of an eighth of its own width (transform-box: fill-box) is an eighth of the way, whatever the way's length.
  const run = now - x0
  const photon =
    run > 6 * s
      ? `<g${moving('run', o)}><rect x="${n2(x0)}" y="${n2(by + bh / 2 - 2.2 * s)}" width="${n2(run - 4.4 * s)}" height="${n2(4.4 * s)}" fill="none"/><circle cx="${n2(x0 + 2.2 * s)}" cy="${n2(by + bh / 2)}" r="${n2(2.2 * s)}" fill="#f4f8ff"/></g>`
      : ''
  const marker = `<path d="M${n2(now)} ${n2(by - 4 * s)}V${n2(by + bh + 4 * s)}" stroke="${LIME}" stroke-width="${n2(2.2 * s)}"/><path d="M${n2(now)} ${n2(by + bh + 3 * s)}l${n2(-6 * s)} ${n2(9 * s)}h${n2(12 * s)}z" fill="${LIME}"${moving('lamp', o)}/>`

  // The pane: the epoch's line (two lines at most), and the singularity's when everything is done.
  let plain = ''
  if (o.isFull) {
    plain = wrap(plainLine(c), 10.5 * s, W - 2 * pad, 2)
      .map((l, i) => text(pad, by + bh + 52 * s + i * 13 * s, l, 10.5, INK2))
      .join('')
  }
  const frame = `<path d="M${n2(10 * s)} .5H${n2(W - 0.5)}V${n2(H - 10 * s)}L${n2(W - 10 * s)} ${n2(H - 0.5)}H.5V${n2(10 * s)}Z" fill="${SPACE}" stroke="#2c3a57"/>`
  const svg = `${frame}${head}${bands}${names}${ticks}${years}${releases}${photon}${marker}${plain}`

  return { svg, h: H, w: W }
}

// ── The band above the prompt (T-88) ──
//
// The desktop app draws the PM's band at the width of the conversation column and at most about 11 lines tall, one
// picture at its own size in px (hooks/sky.ts bandSky): every word here is drawn at its own size, 11 px or more.

const bandText = (x: number, y: number, words: string, size: number, fill: string, extra = '') =>
  `<text x="${n2(x)}" y="${n2(y)}" ${FONT} font-size="${size}" fill="${fill}"${extra}>${escapeText(words)}</text>`

/**
 * The band's readouts, `w` wide, top-left at 0 0: the title; the epoch now and the redshift and CMB temperature (under it
 * when they do not fit beside it); [Fe/H] and the population; (1+z), in numerals and in alien ones, and the releases.
 */
export function bandReadouts(c: Cosmic, w: number): { svg: string; h: number } {
  const epoch = t(`cosmic.epoch.${c.epoch}` as MessageKey)
  const zt = `z ${fmtZ(c.z)} · ${fmtT(c.T)} K`
  const plusZ = `1+z ${fmtZ(1 + c.z)}`
  const rel = `◆ ${releaseLine(c)}`
  let y = 13
  let svg = bandText(0, y, t('cosmic.title'), 11.5, INK2, ' font-weight="600"')
  y += 20
  svg += bandText(0, y, epoch, 14, LIME, ' font-weight="700"')
  if (wide(epoch, 14) + 12 + wide(zt, 13) <= w) svg += bandText(w, y, zt, 13, INK, ' text-anchor="end" font-weight="600"')
  else svg += bandText(0, (y += 18), zt, 13, INK, ' font-weight="600"')
  svg += bandText(0, (y += 18), `[Fe/H] ${fmtFeh(c.feh)} · ${t(`cosmic.pop.${c.pop}` as MessageKey)}`, 11.5, INK2)
  y += 18
  const alien = alienGlyph(1 + c.z, wide(plusZ, 11) + 6, y - 11, 13, LIME)
  svg += bandText(0, y, plusZ, 11, FAINT) + `<g aria-hidden="true">${alien.svg}</g>`
  if (wide(plusZ, 11) + 6 + alien.w + 14 + wide(rel, 11) <= w) svg += bandText(w, y, rel, 11, DIM, ' text-anchor="end"')
  else svg += bandText(0, (y += 17), rel, 11, DIM)

  return { svg, h: y + 4 }
}

// The band's timeline lays its words out by bounds that hold whatever font the host draws them in (T-88, CI): the first
// font in FONT the host has is Bahnschrift on Windows, but San Francisco on macOS and DejaVu Sans on Linux (system-ui),
// each taller, and DejaVu wider. A word's box is as tall as that first font's ascent and descent, whichever font draws
// its characters: up to 1.08 and 0.3 of its size (Bahnschrift .79 and .21, DejaVu Sans .93 and .24, San Francisco .95
// and .24, Segoe UI 1.08 and .25, Noto Sans 1.07 and .29).
const ASC = 1.08
const DESC = 0.3
/** How wide a text may be drawn, at most: as Verdana or DejaVu Sans (the widest sans faces) draw it, a CJK character a font size. */
const wideMost = (text: string, size: number, bold = false) =>
  [...text].reduce((sum, ch) => sum + size * (ch.charCodeAt(0) > 0x2e7f ? 1 : ch === ' ' ? 0.36 : /[A-Z]/.test(ch) ? (bold ? 0.86 : 0.8) : /\d/.test(ch) ? (bold ? 0.72 : 0.66) : bold ? 0.7 : 0.62), 0)
/** From a baseline of words `above` px to the next of words `below` px: 2 px between their boxes, whatever the font. */
const lineStep = (above: number, below: number) => Math.ceil(DESC * above + 2 + ASC * below)

/** The epochs the wide band marks with a letter on the bar and names in a key under it: those after z 6, too narrow there. */
const LETTERED: readonly EpochId[] = ['assembly', 'noon', 'late', 'accel', 'lambda']

/**
 * The band's timeline, `w` wide, top-left at 0 0: the same bar as timelineSvg (bands lived through solid, ahead outlined
 * and hatched, the release diamonds, the marker, its lamp and the photon), then the z ticks.
 *
 * `names: 'all'` (the wide band): every epoch named, each tied to its own segment. The Big Bang over its cap, and the
 * Dark Ages, Cosmic Dawn and Reionization each centred over or under its own segment (the first row that is free); the
 * epochs after z 6, too narrow for a name, each a letter (A to E) centred over its segment and named in a key under the
 * ticks. Then the cosmic time under some ticks, when the key takes one line. A name that fits nowhere is left out and
 * listed in `dropped` (it is in the alt). `names: 'now'` (the narrow band): the epoch now alone, over the marker.
 */
export function bandTimeline(c: Cosmic, o: CosmicOptions, w: number, names: 'all' | 'now'): { svg: string; h: number; dropped: string[] } {
  const isAll = names === 'all'
  const cap = 20
  const x0 = cap
  const x1 = w
  const X = (z: number) => x0 + progressOf(z) * (x1 - x0)
  const by = 22
  const bh = 14
  const now = X(c.z)
  // The z figures' line: in the wide band, a whole line under the names under the bar, whatever the font.
  const zy = isAll ? by + bh + 14 + lineStep(12.5, 11) : by + bh + 26

  let bands = `<rect x="0" y="${by}" width="${cap - 3}" height="${bh}" fill="#c8641f" fill-opacity=".8" data-epoch="first"/>`
  let hatch = ''
  for (const e of EPOCHS.slice(1)) {
    const a = X(e.hi)
    const b = X(e.lo)
    const lived = Math.min(b, now)
    if (lived > a) bands += `<rect x="${n2(a)}" y="${by}" width="${n2(lived - a)}" height="${bh}" fill="${e.hue}" data-epoch="${e.id}"/>`
    if (lived < b) {
      const from = Math.max(a, lived)
      bands += `<rect x="${n2(from)}" y="${by + 0.5}" width="${n2(b - from)}" height="${bh - 1}" fill="none" stroke="${e.hue}" data-epoch="${e.id}"/>`
      for (let k = from + by; k < b + by + bh; k += 5) {
        const xa = Math.max(from, k - (by + bh))
        const xb = Math.min(b, k - by)
        if (xb - xa > 0.5) hatch += `M${n2(xa)} ${n2(k - xa)}L${n2(xb)} ${n2(k - xb)}`
      }
    }
    bands += `<path d="M${n2(a)} ${by - 3}V${by + bh}" stroke="${SPACE}" stroke-width="1.5"/>`
  }
  if (hatch) bands += `<path class="mx-hatch" d="${hatch}" stroke="#6b789a" stroke-width=".9"/>`

  // A word's box, `size` px, as tall and wide as any font draws it (ASC, DESC, wideMost), a pixel of room either side:
  // no two may come within 3 px across or 2 px down.
  type Box = [number, number, number, number]
  const boxOf = (cx: number, y: number, tw: number, size: number): Box => [cx - tw / 2 - 1, y - ASC * size, cx + tw / 2 + 1, y + DESC * size]
  const hits = (a: Box, b: Box) => a[0] < b[2] + 3 && a[2] > b[0] - 3 && a[1] < b[3] + 2 && a[3] > b[1] - 2
  // The lamp keeps its place under the marker.
  const boxes: Box[] = [[now - 7, by + bh + 2, now + 7, by + bh + 13]]
  let labels = ''
  let key = ''
  let keyLines = 0
  const dropped: string[] = []
  const tint = (e: (typeof EPOCHS)[number]) => (e.id === c.epoch ? LIME : X(e.lo) <= now ? INK : DIM)

  if (isAll) {
    // Over the bar, under it (its top just below the bar), and on the z figures' line (a figure under a name is left out).
    const rows = [by - 8, by + bh + 14, zy]
    // The Big Bang over its cap.
    const big = t('cosmic.bigBang')
    boxes.push([0, rows[0]! - ASC * 11.5, wideMost(big, 11.5) + 1, rows[0]! + DESC * 11.5])
    labels += bandText(0, rows[0]!, big, 11.5, DIM)
    // A letter over each narrow segment, at its centre.
    const lettered = EPOCHS.filter(e => LETTERED.includes(e.id))
    lettered.forEach((e, i) => {
      const cx = (X(e.hi) + X(e.lo)) / 2
      const letter = 'ABCDE'[i]!
      boxes.push(boxOf(cx, rows[0]!, wideMost(letter, 11.5, true), 11.5))
      labels += bandText(cx, rows[0]!, letter, 11.5, tint(e), ` text-anchor="middle" font-weight="700" class="mx-tag" data-epoch="${e.id}"`)
    })
    // The others' names, each centred over or under its own segment: the nearest place in it that is free.
    for (const e of EPOCHS.slice(1).filter(e => !LETTERED.includes(e.id))) {
      const here = e.id === c.epoch
      const size = here ? 12.5 : 12
      const word = t(`cosmic.epoch.${e.id}` as MessageKey)
      const tw = wideMost(word, size, here)
      const a = X(e.hi)
      const b = X(e.lo)
      const mid = (a + b) / 2
      let at: { cx: number; y: number } | null = null
      for (const y of rows) {
        for (let d = 0; d <= (b - a) / 2 && !at; d += 2)
          for (const cx of [mid - d, mid + d]) {
            const box = boxOf(clamp(cx, tw / 2 + 1, w - tw / 2 - 1), y, tw, size)
            const centre = (box[0] + box[2]) / 2
            if (centre >= a && centre <= b && !boxes.some(other => hits(box, other))) {
              at = { cx: centre, y }
              break
            }
          }
        if (at) break
      }
      if (!at) {
        dropped.push(word)
        continue
      }
      boxes.push(boxOf(at.cx, at.y, tw, size))
      labels += bandText(at.cx, at.y, word, size, tint(e), ` text-anchor="middle" font-weight="${here ? 700 : 500}" data-epoch="${e.id}"`)
    }
    // The key: each letter and its epoch's name, on one line or two; the name starts where the widest letter would end.
    const items = lettered.map((e, i) => ({ e, letter: 'ABCDE'[i]!, word: t(`cosmic.epoch.${e.id}` as MessageKey) }))
    let kx = 0
    let line = 0
    for (const { e, letter, word } of items) {
      const lw = wideMost(letter, 11, true)
      const ww = lw + 4 + wideMost(word, 11)
      if (kx > 0 && kx + ww > w) [kx, line] = [0, line + 1]
      const y = line * lineStep(11, 11)
      key += bandText(kx, y, letter, 11, tint(e), ' font-weight="700"') + bandText(kx + lw + 4, y, word, 11, tint(e), ` class="mx-key" data-epoch="${e.id}"`)
      kx += ww + 12
    }
    keyLines = line + 1
  } else {
    // The epoch now alone, as the wide band ties a name (T-88 QA): its name centred over its own segment, as near the
    // marker as the edges allow; where its segment is too narrow or too near an edge for that, a letter centred over
    // the segment and the name in a key under the ticks.
    const e = EPOCHS.find(one => one.id === c.epoch) ?? EPOCHS[0]
    const word = t(`cosmic.epoch.${e.id}` as MessageKey)
    const tw = wideMost(word, 12.5, true)
    const [a, b] = e.id === 'first' ? [0, cap - 3] : [X(e.hi), X(e.lo)]
    const [lo, hi] = [Math.max(a, tw / 2 + 2), Math.min(b, w - tw / 2 - 2)]
    if (lo <= hi) labels += bandText(clamp(now, lo, hi), by - 8, word, 12.5, LIME, ` text-anchor="middle" font-weight="700" data-epoch="${e.id}"`)
    else {
      const at = LETTERED.indexOf(e.id)
      const letter = at >= 0 ? 'ABCDE'[at]! : '*'
      labels += bandText((a + b) / 2, by - 8, letter, 12.5, LIME, ` text-anchor="middle" font-weight="700" class="mx-tag" data-epoch="${e.id}"`)
      key = bandText(0, 0, letter, 11.5, LIME, ' font-weight="700"') + bandText(wideMost(letter, 11.5, true) + 7, 0, word, 11.5, LIME, ` font-weight="700" class="mx-key" data-epoch="${e.id}"`)
      keyLines = 1
    }
  }

  // The z ticks, and the cosmic time under some of them, in the order given (the ends first); a figure that would touch
  // one already placed, or a name on its line, is left out.
  const figures = (zs: number[], y: number, size: number, fill: string, say: (z: number) => string) => {
    const placed: [number, number][] = boxes.filter(box => box[1] < y && box[3] > y).map(box => [box[0], box[2]])
    return zs
      .map(z => {
        const words = say(z)
        const ww = wideMost(words, size)
        const anchor = z === 0 ? 'end' : z === Z_FIRST ? 'start' : 'middle'
        const l = anchor === 'end' ? X(z) - ww : anchor === 'start' ? X(z) : X(z) - ww / 2
        if (placed.some(([a, b]) => l < b + 6 && l + ww > a - 6)) return ''
        placed.push([l, l + ww])
        return bandText(X(z), y, words, size, fill, ` text-anchor="${anchor}"`)
      })
      .join('')
  }
  const ZS = [Z_FIRST, 100, 30, 10, 3, 1, 0]
  // Each line of figures and of the key a whole line under the one over it, whatever the font. The cosmic times when the
  // key takes one line (a second takes the room they would).
  const withTimes = isAll && keyLines === 1
  const ticks = ZS.map(z => `<path d="M${n2(X(z))} ${by + bh}V${by + bh + 4}" stroke="#6b789a"/>`).join('') + figures([0, Z_FIRST, 30, 3, 100, 10, 1], zy, 11, DIM, z => (z === 0 ? 'z 0' : String(z)))
  const years = withTimes ? figures([0, Z_FIRST, 30, 6], zy + lineStep(11, 11), 11, FAINT, z => fmtYears(cosmicTime(z), true)) : ''
  const ky = zy + (withTimes ? lineStep(11, 11) : 0) + lineStep(11, isAll ? 11 : 11.5)
  const releases = c.releases.map(r => `<path d="M${n2(X(r.z))} ${by - 2}l3 3l-3 3l-3 -3z" fill="#f4f8ff" stroke="${SPACE}" stroke-width=".8"/>`).join('')
  const run = now - x0
  const photon =
    run > 6
      ? `<g${moving('run', o)}><rect x="${n2(x0)}" y="${by + bh / 2 - 2.2}" width="${n2(run - 4.4)}" height="4.4" fill="none"/><circle cx="${n2(x0 + 2.2)}" cy="${by + bh / 2}" r="2.2" fill="#f4f8ff"/></g>`
      : ''
  const marker = `<path d="M${n2(now)} ${by - 4}V${by + bh + 4}" stroke="${LIME}" stroke-width="2.2"/><path d="M${n2(now)} ${by + bh + 3}l-6 9h12z" fill="${LIME}"${moving('lamp', o)}/>`
  const keyed = key ? `<g transform="translate(0 ${ky})">${key}</g>` : ''
  const svg = `<g class="mx-bar">${bands}</g>${ticks}${years}${releases}${photon}${marker}${labels}${keyed}`

  // The last line's box ends 4 px under its baseline (DESC of 11.5 px and less).
  return { svg, h: (keyLines ? ky + (keyLines - 1) * lineStep(11, 11) : zy) + 4, dropped }
}

/**
 * A key of `items` (a swatch in its hue and its word, 11 px), `w` wide, top-left at 0 0: as many to a line as fit, at
 * most `lines` lines; null when they do not fit in that many.
 */
export function bandKey(items: readonly { word: string; hue: string }[], w: number, lines: number): { svg: string; h: number } | null {
  const rows: { x: number; svg: string }[] = [{ x: 0, svg: '' }]
  for (const { word, hue } of items) {
    const ww = 13 + wide(word, 11)
    let row = rows[rows.length - 1]!
    if (row.x > 0 && row.x + ww > w) rows.push((row = { x: 0, svg: '' }))
    if (ww > w) return null
    const y = (rows.length - 1) * 15
    row.svg += `<circle cx="${n2(row.x + 4.5)}" cy="${y + 7}" r="4" fill="${hue}"/>` + bandText(row.x + 13, y + 11, word, 11, INK2)
    row.x += ww + 14
  }
  if (rows.length > lines) return null

  return { svg: rows.map(r => r.svg).join(''), h: rows.length * 15 }
}

/** The timeline as a picture of its own (the web board's, beside its readouts in text): no style in it, its rules in app.css. */
export function timelinePicture(c: Cosmic, size: TimelineSize): string {
  const { svg, w, h } = timelineSvg(c, size, { mode: 'web', isFull: false })

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" class="mx-svg">${svg}</svg>`
}

/**
 * The layers behind the galaxy as a picture of their own, on the galaxy's space and in its frame (the web board's): the
 * page lays the galaxy, its frame unfilled, over it. Measured (T-80): inlined in the galaxy's picture, every step of a
 * body paints the layers again; under it, only their own steps do.
 */
export function backdropPicture(c: Cosmic, specName: 'pane' | 'web'): string {
  const { w, h, cut } = FRAMES[specName]

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" class="mx-under"><path d="M${cut} .5H${w - 0.5}V${h - cut}L${w - cut} ${h - 0.5}H.5V${cut}Z" fill="#060a12"/><g transform="translate(${w / 2} ${h / 2})">${cosmicBackdrop(c, specName, { mode: 'web' })}</g></svg>`
}

/** The history as the web board shows it: the timelines, the layers behind the galaxy, the readouts and every line in words (core/src/tools.ts). */
export type CosmicJson = {
  /** The layers behind the galaxy, at the wide galaxy's size and the narrow (the pane's) one. */
  backWide: string
  backNarrow: string
  label: string
  alt: string
  wide: string
  narrow: string
  readouts: Readout[]
  releases: string
  plain: string
  collapsed: string
  alien: string
  alienNote: string
  plusZ: string
  why: string
  legend: string
}
export function cosmicJson(c: Cosmic): CosmicJson {
  return {
    backWide: backdropPicture(c, 'web'),
    backNarrow: backdropPicture(c, 'pane'),
    label: t('cosmic.label'),
    alt: cosmicAlt(c),
    wide: timelinePicture(c, 'wide'),
    narrow: timelinePicture(c, 'narrow'),
    readouts: readoutsOf(c),
    releases: releaseLine(c),
    plain: plainLine(c),
    collapsed: c.isAllDone ? t('cosmic.collapsed') : '',
    alien: t('cosmic.alien'),
    alienNote: t('cosmic.alienNote'),
    plusZ: `1+z = ${fmtZ(1 + c.z)}`,
    why: t('cosmic.why'),
    legend: t('cosmic.legend'),
  }
}
