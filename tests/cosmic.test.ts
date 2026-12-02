import { expect, test } from 'claude-code/testing'

import {
  COSMIC_WEB_CSS,
  EPOCHS,
  T0,
  Z_ACCEL,
  Z_FIRST,
  Z_LAMBDA,
  alienDigits,
  backdropPicture,
  cmbTemperature,
  cosmicAlt,
  cosmicBackdrop,
  cosmicOf,
  cosmicTime,
  epochOf,
  experience,
  fmtFeh,
  fmtYears,
  metallicityOf,
  plainLine,
  populationOf,
  progressOf,
  readoutsOf,
  redshiftOf,
  timelineHeight,
  timelinePicture,
} from '../hooks/cosmic'
import type { HistoryItem, Release } from '../hooks/cosmic'
import { MESSAGES, setLang } from '../hooks/messages'
import type { MessageKey } from '../hooks/messages'

// T-80, the cosmic timeline: synthetic Acme history only.
const DAY = 86_400_000
const NOW = Date.UTC(2026, 10, 30, 12)
const born = NOW - 40 * DAY
/** `done` items closed a day apart from the project's birth, `open` open, and a release after every `per` done items. */
function history(done: number, open: number, per = 0): { ledger: HistoryItem[]; releases: Release[] } {
  const ledger: HistoryItem[] = [
    ...Array.from({ length: done }, (_, i) => ({ status: 'done', createdAt: born + i * 1000, updatedAt: born + (i + 1) * DAY, closedAt: born + (i + 1) * DAY })),
    ...Array.from({ length: open }, (_, i) => ({ status: 'open', createdAt: born + i * 1000, updatedAt: born + i * 1000 })),
    { status: 'dropped', createdAt: born + 5000, updatedAt: born + 2 * DAY, closedAt: born + 2 * DAY },
  ]
  const releases = per ? Array.from({ length: Math.floor(done / per) }, (_, i) => ({ tag: `v0.${i + 1}.0`, at: born + ((i + 1) * per + 0.5) * DAY })) : []

  return { ledger, releases }
}

test('the mapping: first light at no history, redshift falling monotonically toward 0 and never reaching it (T-80)', () => {
  expect(redshiftOf(0)).toBe(Z_FIRST)
  expect(experience(0, 0, 0)).toBe(0)
  // A release weighs six items; age a point a fortnight, capped at a year.
  expect(experience(10, 2, 28)).toBe(24)
  expect(experience(0, 0, 365)).toBe(experience(0, 0, 5000))
  let last = Infinity
  for (let X = 0; X <= 2000; X += 0.5) {
    const z = redshiftOf(X)
    expect(z).toBeLessThan(last + (X === 0 ? Infinity : 0))
    expect(z).toBeGreaterThan(0)
    last = z
  }
  // The anchors of the formula: ln(1+z) = ln 1090 / (1 + (X/26)^1.5).
  expect(redshiftOf(26)).toBeLessThan(Math.sqrt(1090) - 1 + 1e-9)
  expect(redshiftOf(26)).toBeGreaterThan(Math.sqrt(1090) - 1 - 1e-9)
  expect(Number(redshiftOf(60).toFixed(1))).toBe(3.7)
  expect(Number(redshiftOf(150).toFixed(2))).toBe(0.6)
  // T = T0 (1+z), exactly; the timeline's progress 0 at first light, 1 today.
  expect(cmbTemperature(0)).toBe(T0)
  expect(cmbTemperature(Z_FIRST)).toBe(T0 * 1090)
  expect(progressOf(Z_FIRST)).toBe(0)
  expect(progressOf(0)).toBe(1)
})

test('the epochs: their bands in order, the late ones from Planck 2018, and cosmic time today and at first light (T-80)', () => {
  expect(EPOCHS.map(e => e.id)).toEqual(['first', 'dark', 'dawn', 'reion', 'assembly', 'noon', 'late', 'accel', 'lambda'])
  for (let i = 1; i < EPOCHS.length; i++) expect(EPOCHS[i]!.hi).toBe(EPOCHS[i - 1]!.lo)
  expect(Number(Z_ACCEL.toFixed(2))).toBe(0.64)
  expect(Number(Z_LAMBDA.toFixed(2))).toBe(0.3)
  const cases: [number, string][] = [
    [1089, 'first'],
    [1088.9, 'dark'],
    [30, 'dark'],
    [29.9, 'dawn'],
    [15, 'dawn'],
    [14.9, 'reion'],
    [6, 'reion'],
    [5.9, 'assembly'],
    [3, 'assembly'],
    [2.9, 'noon'],
    [1, 'noon'],
    [0.9, 'late'],
    [0.5, 'accel'],
    [0.2, 'lambda'],
    [0, 'lambda'],
  ]
  for (const [z, id] of cases) expect(epochOf(z)).toBe(id)
  expect(Number(cosmicTime(0).toFixed(1))).toBe(13.8)
  expect(Math.round(cosmicTime(Z_FIRST) * 1e5)).toBe(37)
})

test('metals come only from shipped generations: none before the first release, toward the Sun\'s after many (T-80)', () => {
  expect(metallicityOf(0, 0)).toBeNull()
  expect(metallicityOf(0, 50)).toBeNull()
  expect(metallicityOf(1, 0)).toBe(-4)
  expect(populationOf(null)).toBe('III')
  expect(populationOf(-1.5)).toBe('II')
  expect(populationOf(-1)).toBe('II')
  expect(populationOf(-0.5)).toBe('I')
  let last = -Infinity
  for (let R = 1; R < 40; R++) {
    const f = metallicityOf(R, R * 5)!
    expect(f).toBeGreaterThan(last)
    expect(f).toBeLessThan(0)
    last = f
  }
  expect(fmtFeh(null)).toBe('−∞')
  expect(fmtFeh(-1.613)).toBe('−1.61')
})

test('a project\'s history: no tags is Population III, each done item a star of the gas it was born in, and all done keeps it (T-80)', () => {
  // No releases (no tags, or no git): R = 0, metal-free, every star Population III.
  const young = history(4, 3)
  const y = cosmicOf(young.ledger, young.releases, NOW)
  expect([y.D, y.R, y.S, y.A]).toEqual([4, 0, 0, 40])
  expect(y.feh).toBeNull()
  expect(y.pop).toBe('III')
  expect(y.stars).toEqual(['III', 'III', 'III', 'III'])
  expect(y.isAllDone).toBe(false)
  // Releases: S counts the items closed by the latest; the stars born after a release carry its metals.
  const grown = history(12, 2, 4)
  const g = cosmicOf(grown.ledger, grown.releases, NOW)
  expect([g.D, g.R, g.S]).toEqual([12, 3, 12])
  expect(g.stars.slice(0, 4)).toEqual(['III', 'III', 'III', 'III'])
  expect(g.stars[4]).toBe('II')
  expect(g.releases.map(r => r.tag)).toEqual(['v0.1.0', 'v0.2.0', 'v0.3.0'])
  // Each release where it shipped: later ones nearer today, the project now nearer still.
  for (let i = 1; i < g.releases.length; i++) expect(g.releases[i]!.z).toBeLessThan(g.releases[i - 1]!.z)
  expect(g.z).toBeLessThan(g.releases[2]!.z + 1e-12)
  // More done, more released, older: never further back.
  expect(g.z).toBeLessThan(y.z)
  // Everything done: the galaxy collapses, the history stays where it was.
  const allDone = { ledger: grown.ledger.filter(i => i.status !== 'open'), releases: grown.releases }
  const a = cosmicOf(allDone.ledger, allDone.releases, NOW)
  expect(a.isAllDone).toBe(true)
  expect([a.z, a.T, a.epoch, a.feh, a.D, a.R]).toEqual([g.z, g.T, g.epoch, g.feh, g.D, g.R])
  // An empty ledger: first light; releases from a file in any order are put in order, and bad ones left out.
  const none = cosmicOf([], [], NOW)
  expect([none.z, none.epoch, none.A]).toEqual([Z_FIRST, 'first', 0])
  const messy = cosmicOf(grown.ledger, [...grown.releases].reverse().concat([{ tag: 'nightly', at: NOW }]), NOW)
  expect(messy.releases.map(r => r.tag)).toEqual(['v0.1.0', 'v0.2.0', 'v0.3.0'])
})

test('the alien count is (1+z) in base 12, each digit a dial (T-80)', () => {
  expect(alienDigits(7.78)).toEqual({ digits: [7], frac: 9 })
  expect(alienDigits(1090)).toEqual({ digits: [7, 6, 10], frac: null })
  expect(alienDigits(12)).toEqual({ digits: [1, 0], frac: 0 })
  expect(alienDigits(1.999)).toEqual({ digits: [2], frac: 0 })
})

test('every word of the timeline in both languages, the same names in each (T-80)', () => {
  const keys = Object.keys(MESSAGES.en).filter(k => k.startsWith('cosmic.'))
  expect(keys.length).toBeGreaterThan(40)
  for (const lang of ['en', 'zh-TW'] as const) for (const k of keys) expect(MESSAGES[lang][k as MessageKey]?.trim()).toBeTruthy()
  for (const e of EPOCHS) for (const kind of ['epoch', 'line']) expect(MESSAGES['zh-TW'][`cosmic.${kind}.${e.id}` as MessageKey]).toBeTruthy()
  setLang('en')
  const g = history(12, 2, 4)
  const c = cosmicOf(g.ledger, g.releases, NOW)
  expect(readoutsOf(c).map(r => r.label)).toEqual(['Redshift', 'CMB temperature', 'Cosmic epoch', 'Metallicity'])
  expect(cosmicAlt(c)).toMatch(/^Cosmic timeline: .+, redshift z [\d.]+, CMB [\d.]+ K, \[Fe\/H\] −[\d.]+ \(Population II\), 3 releases · latest v0\.3\.0\.$/)
  setLang('zh-TW')
  expect(readoutsOf(c).map(r => r.label)).toEqual(['紅移', '宇宙背景溫度', '宇宙時期', '金屬豐度'])
  setLang('en')
})

test('the web board: the history behind the galaxy and its timeline as pictures of their own, pure vector, every motion in its rules (T-80, T-93)', () => {
  setLang('en')
  // The motions the board's rules give (app.css has them word for word: core/test/cosmic.spec.ts), and their phases.
  const moving = new Set([...COSMIC_WEB_CSS.join('').matchAll(/\.mx-([a-z]+)\{animation:/g)].map(m => m[1]!))
  const phases = new Set([...COSMIC_WEB_CSS.join('').matchAll(/\.mx-([a-z]+)\.mx-(k\d)\{animation-delay:/g)].map(m => `${m[1]} ${m[2]}`))
  expect([...moving].sort()).toEqual(['drift', 'flow', 'lamp', 'run', 'turn'])
  for (const [done, open, per] of [[0, 2, 0], [4, 3, 0], [26, 7, 8], [110, 5, 7], [110, 0, 7]] as const) {
    const h = history(done, open, per)
    const c = cosmicOf(h.ledger, h.releases, NOW)
    const pictures = { backNarrow: backdropPicture(c, 'narrow'), backWide: backdropPicture(c, 'web'), narrow: timelinePicture(c, 'narrow'), wide: timelinePicture(c, 'wide') }
    expect(pictures.backNarrow).toMatch(/^<svg [^>]*viewBox="0 0 428 236" class="mx-under">/)
    expect(pictures.backWide).toMatch(/^<svg [^>]*viewBox="0 0 900 470" class="mx-under">/)
    for (const size of ['narrow', 'wide'] as const) expect(Number(/^<svg [^>]*height="(\d+)"/.exec(pictures[size])![1])).toBe(timelineHeight(size))
    const seen = new Set<string>()
    for (const svg of Object.values(pictures)) {
      // Pure vector, within the Svg's size; no style (the board's CSP): its rules are the board's.
      expect(svg.length).toBeLessThan(131_072)
      expect(svg).not.toMatch(/data:|<image|href=|<script|foreignObject|style=/)
      for (const m of svg.matchAll(/class="mx-([a-z]+)(?: mx-(k\d))?"/g)) {
        if (!moving.has(m[1]!)) continue
        seen.add(m[1]!)
        if (m[2]) expect(phases.has(`${m[1]} ${m[2]}`) ? 'ruled' : `mx-${m[1]} mx-${m[2]}: no rule`).toBe('ruled')
      }
    }
    // Every part moves: the CMB drifting, the marker's lamp; the photon, the filaments and the stars once there is a history.
    for (const cls of ['drift', 'lamp']) expect(seen.has(cls) ? cls : `mx-${cls}: not drawn`).toBe(cls)
    if (c.D) for (const cls of ['turn']) expect(seen.has(cls) ? cls : `mx-${cls}: not drawn`).toBe(cls)
  }
})

test('the layers grow with the history: more filaments, more stars, the CMB cooler; populations told by shape (T-80)', () => {
  const at = (done: number, per: number) => {
    const h = history(done, 2, per)
    return cosmicBackdrop(cosmicOf(h.ledger, h.releases, NOW), 'narrow')
  }
  const lit = (svg: string) => (/stroke="#7d9cff"[^>]*/.exec(svg) ? (/<path d="([^"]*)" stroke="#7d9cff"/.exec(svg)?.[1]?.match(/M/g) ?? []).length : 0)
  const early = at(2, 0)
  const late = at(110, 7)
  expect(lit(late)).toBeGreaterThan(lit(early))
  // Stars: ✦ (a path) before any release; ☉ (a ring and a dot) once metals are near the Sun's; one in n past 110.
  expect(early).toContain('fill="#a9d2ff"')
  expect(late).toContain('fill="none" stroke="#ffe7a3"')
  expect((at(300, 7).match(/<g class="mx-turn">(.*?)<\/g>/)?.[1]?.match(/<circle [^>]*fill="#ffe7a3"/g) ?? []).length).toBeLessThanOrEqual(110)
  // The web board's: classes only, no style (its CSP), the same motions as app.css's rules.
  expect(late).not.toMatch(/style=/)
  for (const cls of ['mx-drift', 'mx-flow', 'mx-turn']) expect(late).toContain(`class="${cls}"`)
  // Every keyframes the board loads moves transform and opacity only, and every motion drawn has its rule.
  const frames = COSMIC_WEB_CSS.filter(r => r.startsWith('@keyframes'))
  expect(frames.length).toBe(5)
  for (const rule of frames) {
    const body = /^@keyframes mx-[a-z]+\{((?:[^{}]*\{[^{}]*\})*)\}$/.exec(rule)?.[1]
    expect(body === undefined ? `${rule}: not one keyframes` : body.replace(/(transform|opacity):[^;}]*;?/g, '').replace(/[\d.%,\s]+\{\}/g, '').replace(/(from|to)\{\}/g, '')).toBe('')
  }
  for (const cls of ['drift', 'flow', 'turn', 'run', 'lamp']) {
    const rule = COSMIC_WEB_CSS.find(r => r.startsWith(`.mx-${cls}{animation:`))
    expect(rule && frames.some(f => f.startsWith(`@keyframes ${/animation:(mx-[a-z]+) /.exec(rule)![1]}{`)) ? cls : `mx-${cls}: no rule or keyframes`).toBe(cls)
  }
})

test('the timeline says it without color: lived bands solid, ahead hatched, a diamond per release, the marker, the photon (T-80)', () => {
  setLang('zh-TW')
  const h = history(26, 7, 8)
  const c = cosmicOf(h.ledger, h.releases, NOW)
  // The board's phone timeline (the wide one is drawn by the same code).
  const svg = timelinePicture(c, 'narrow')
  expect((svg.match(/l3 3l-3 3l-3 -3z/g) ?? []).length).toBe(c.R)
  expect(svg).toMatch(/<path class="mx-hatch" d="[^"]+" stroke="#6b789a" stroke-width="[\d.]+"\/>/)
  // The photon: one dot in a group spanning the way, moved by an eighth of the group's own width a step.
  expect((svg.match(/class="mx-run"/g) ?? []).length).toBe(1)
  expect(COSMIC_WEB_CSS).toContain('.mx-run{transform-box:fill-box}')
  expect(svg).toContain('class="mx-lamp"')
  expect(svg).toContain(MESSAGES['zh-TW'][`cosmic.epoch.${c.epoch}` as MessageKey])
  expect(svg).toContain('大霹靂')
  // An escape for every word: a project's words never become markup.
  expect(svg).not.toMatch(/<(?!\/?(svg|path|text|rect|circle|g)\b)/)
  setLang('en')
})

// T-80 QA: Chinese cosmic time switched from 萬年 to 億年 at 0.01 billion years, so 10–50 million years read "0 億年".
const yearsOf = (text: string): number => {
  const zh = /([\d.]+) (萬|億)年/.exec(text)
  if (zh) return Number(zh[1]) * (zh[2] === '萬' ? 1e4 : 1e8)
  const en = /([\d.]+) (thousand years|million years|billion years|kyr|Myr|Gyr)/.exec(text)
  if (!en) throw new Error(`no years in ${text}`)
  return Number(en[1]) * (/^(thousand|kyr)/.test(en[2]!) ? 1e3 : /^(million|Myr)/.test(en[2]!) ? 1e6 : 1e9)
}

test('cosmic time never reads 0 and never goes back as the project grows, across 萬年 and 億年 (T-80 QA)', () => {
  setLang('zh-TW')
  // A young project (10 done items, one release): z between 45 and 130, 10 to 50 million years after the Big Bang.
  const young = history(10, 2, 10)
  const c = cosmicOf(young.ledger, young.releases, NOW)
  expect(c.z).toBeGreaterThan(45)
  expect(c.z).toBeLessThan(130)
  const sub = readoutsOf(c).find(r => r.key === 'epoch')!.sub
  expect(sub).not.toMatch(/ 0 億年/)
  expect(yearsOf(sub)).toBeGreaterThan(0)
  for (const z of [50, 60, 80, 100]) expect(yearsOf(fmtYears(cosmicTime(z)))).toBeGreaterThan(0)
  // From first light to today, in both languages and both lengths: what is said only ever grows, and is never 0.
  for (const lang of ['zh-TW', 'en'] as const) {
    setLang(lang)
    for (const isShort of [false, true]) {
      let last = 0
      for (let i = 0; i <= 400; i++) {
        const z = Math.exp(Math.log(1 + Z_FIRST) * (1 - i / 400)) - 1
        const said = yearsOf(fmtYears(cosmicTime(z), isShort))
        expect(said).toBeGreaterThan(0)
        expect(said).toBeGreaterThanOrEqual(last)
        last = said
      }
    }
  }
  setLang('en')
})

test('an empty ledger is first light, not "all work done"; one done item and none open is (T-80 QA)', () => {
  setLang('en')
  const none = cosmicOf([], [], NOW)
  expect(none.isAllDone).toBe(false)
  expect(plainLine(none)).not.toContain(MESSAGES.en['cosmic.collapsed'])
  const one = cosmicOf([{ status: 'done', createdAt: born, updatedAt: born + DAY, closedAt: born + DAY }], [], NOW)
  expect(one.isAllDone).toBe(true)
  expect(plainLine(one)).toContain(MESSAGES.en['cosmic.collapsed'])
})
