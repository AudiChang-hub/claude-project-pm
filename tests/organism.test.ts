import { expect, test } from 'claude-code/testing'

import {
  BIO_STAGES,
  EVOLVE_S,
  FORMS,
  HUE,
  K_X,
  ORGANISM_H,
  PALETTES,
  SPACE,
  agentForm,
  evolutionAfter,
  formArt,
  genomeOf,
  growthOf,
  kardashevOf,
  log10WattsOf,
  moodOf,
  nextOf,
  organismBand,
  saganK,
  seenOf,
  sessionForm,
  stageName,
  stageOf,
  stageStart,
  traitsOf,
  vitalsOf,
  wideMost,
} from '../hooks/organism'
import type { FormId, Growth } from '../hooks/organism'
import type { CosmosInput, CosmosItem, CosmosSession } from '../hooks/galaxy'
import { MESSAGES, setLang } from '../hooks/messages'
import type { MessageKey } from '../hooks/messages'
import type { Status } from '../hooks/sessions'
import { bandWidth } from '../hooks/sky'
import type { AgentState } from '../types'

// T-92, the PM's band as a creature you raise. Synthetic Acme data only (docs/demo/board.html's project). How the desktop
// app draws it (real text boxes in any font, motion, reduce motion) is measured in a browser in core/test/organism.spec.ts.
const DAY = 86_400_000
const NOW = Date.UTC(2026, 10, 30, 12)
const BORN = NOW - 240 * DAY
const KEY = 'acme-storefront'

const session = (ref: string, status: Status, extra: Partial<CosmosSession> = {}): CosmosSession => ({ ref, name: `Acme ${ref}`, status, isHandoff: false, background: 0, said: '', next: '', time: '', codes: [], ...extra })
const item = (code: string, kind: CosmosItem['kind'], owner: string | null): CosmosItem => ({ uid: `acme:${code}`, code, title: `Acme ${code}`, kind, owner, ownerName: owner ?? 'Nobody yet', said: '' })
/** board.html's Acme: five sessions, three agents (one done), five open items, six of eleven done. */
const acme = (): CosmosInput => ({
  sessions: [session('s1', 'asking'), session('s2', 'failed'), session('s3', 'open'), session('s4', 'unreleased'), session('s5', 'running')],
  agents: [
    { ref: 'a1', name: 'T-13 Add alt text to product images', state: 'running', said: '', time: '' },
    { ref: 'a2', name: 'T-14 Fix the typo in order emails', state: 'verify', said: '', time: '' },
    { ref: 'a3', name: 'T-15 Find pages without meta descriptions', state: 'done', said: '', time: '' },
  ],
  items: [item('T-06', 'normal', 's2'), item('T-07', 'normal', 's1'), item('T-11', 'qaAwaiting', 's4'), item('T-13', 'normal', 'agent:a1'), item('T-14', 'qaAwaiting', 'agent:a2')],
  done: 6,
  ratio: 6 / 11,
})
/** Every form at once: each session status and agent state, items of each kind, unassigned ones. */
const busy = (): CosmosInput => ({
  sessions: [
    session('s1', 'running'),
    session('s2', 'running', { isHandoff: true }),
    session('s3', 'waiting', { background: 2 }),
    session('s4', 'asking'),
    session('s5', 'failed'),
    session('s6', 'ci'),
    session('s7', 'unreleased'),
    session('s8', 'open'),
    session('s9', 'limit'),
  ],
  agents: [
    { ref: 'a1', name: 'T-13 Add alt text', state: 'running', said: '', time: '' },
    { ref: 'a2', name: 'T-14 Fix the typo', state: 'verify', said: '', time: '' },
    { ref: 'a3', name: 'T-16 Compress thumbnails', state: 'failed', said: '', time: '' },
    { ref: 'a4', name: 'T-19 Pick a font', state: 'decide', said: '', time: '' },
  ],
  items: [item('T-06', 'normal', 's5'), item('T-07', 'normal', 's4'), item('T-11', 'qaAwaiting', 's7'), item('T-12', 'qaFailed', 's8'), item('T-13', 'normal', 'agent:a1'), item('T-17', 'unassigned', null), item('T-18', 'unassigned', null)],
  done: 6,
  ratio: 6 / 15,
})
const quiet = (): CosmosInput => ({ sessions: [session('s1', 'open'), session('s2', 'limit')], agents: [], items: [item('T-21', 'unassigned', null)], done: 14, ratio: 14 / 19 })
/** board.html's history: begun 240 days ago, six items done, a release every 30 days from day 20 (v0.1.0 to v0.8.0). */
function acmeGrowth(): Growth {
  const ledger = [
    ...[10, 35, 90, 150, 215, 236].map((d, i) => ({ id: i + 1, status: 'done', createdAt: BORN + (d - 3) * DAY, updatedAt: BORN + d * DAY, closedAt: BORN + d * DAY })),
    ...[6, 7, 11, 13, 14].map((id, i) => ({ id, status: 'open', createdAt: BORN + (225 + i) * DAY, updatedAt: BORN + (225 + i) * DAY })),
  ]
  ledger[0]!.createdAt = BORN

  return growthOf(ledger, [20, 50, 80, 110, 140, 170, 200, 230].map((d, i) => ({ tag: `v0.${i + 1}.0`, at: BORN + d * DAY })), ['a1', 'a2', 'a3'], [], NOW)
}
/** The Acme history moved to experience X (the done items making up what the releases and age do not). */
const growthAt = (X: number, R = 8): Growth => ({
  ...acmeGrowth(),
  D: Math.max(0, Math.round(X - 6 * R - 17)),
  R,
  X,
  K: kardashevOf(X),
  stage: stageOf(X),
  releases: Array.from({ length: R }, (_, i) => ({ tag: `v0.${i + 1}.0`, at: BORN + (20 + 30 * i) * DAY })),
})
const XS = [0, 5, 30, 71, 200, 600, 2000, 10_000, 1e6, 1e12]
const WIDTHS = [50, 56, 68, 80, 95, 118, 150, 170].map(bandWidth)

/** a is b, to `digits` decimals. */
const near = (a: number, b: number, digits = 9) => expect(`${a.toFixed(digits)}`).toBe(`${b.toFixed(digits)}`)
const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}
const onSpace = (hex: string) => {
  const [x, y] = [lum(hex), lum(SPACE)].sort((p, q) => q - p)
  return (x! + 0.05) / (y! + 0.05)
}

test('the Kardashev index is Sagan\'s: 10^16 W is Type I, 10^26 W Type II, 10^36 W Type III (T-92)', () => {
  near(saganK(1e16), 1, 10)
  near(saganK(1e26), 2, 10)
  near(saganK(1e36), 3, 10)
  // The project's power: X = 0 is 1 MW (K 0); Type I at X = 432, II at 1,728, III at 5,616 (K = log3(1 + X/216)).
  expect(K_X).toBe(216)
  for (const [X, K] of [[0, 0], [432, 1], [1728, 2], [5616, 3], [17280, 4]] as const) {
    near(kardashevOf(X), K, 10)
    near(saganK(10 ** log10WattsOf(X)), K, 6)
  }
})

test('K rises with X and has no upper bound (T-92)', () => {
  let last = -1
  for (let X = 0; X < 2e6; X = X * 1.37 + 0.5) {
    const K = kardashevOf(X)
    expect(K).toBeGreaterThan(last)
    last = K
  }
  expect(kardashevOf(1e30)).toBeGreaterThan(50)
  expect(kardashevOf(1e300)).toBeGreaterThan(600)
  expect(Number.isFinite(kardashevOf(1e300))).toBe(true)
})

test('the stage by X: the life stages at 12, 48 and 144, then Kardashev\'s types, then a tier for every whole K, without end (T-92)', () => {
  expect([...BIO_STAGES]).toEqual([0, 12, 48, 144])
  const cases: [number, number][] = [
    [0, 0],
    [11.99, 0],
    [12, 1],
    [47.99, 1],
    [48, 2],
    [71, 2],
    [143.99, 2],
    [144, 3],
    [431.99, 3],
    [432, 4],
    [1727.9, 4],
    [1728, 5],
    [5615.9, 5],
    [5616, 6],
    [17279, 6],
    [17280, 7],
    [1e6, 10],
  ]
  for (const [X, stage] of cases) expect(`X ${X}: ${stageOf(X)}`).toBe(`X ${X}: ${stage}`)
  for (let i = 0; i < 40; i++) {
    expect(stageOf(stageStart(i))).toBe(i)
    expect(stageStart(i + 1)).toBeGreaterThan(stageStart(i))
  }
  setLang('en')
  expect(stageName(4, true)).toBe('Type I · planetary')
  expect(stageName(5, true)).toBe('Type II · stellar')
  expect(stageName(6, true)).toBe('Type III · galactic')
  expect(stageName(7, true)).toBe('Type III+ · K 4')
  expect(stageName(12, true)).toBe('Type III+ · K 9')
  setLang('zh-TW')
  expect(stageName(4, true)).toBe('第一型・行星文明')
  expect(stageName(3)).toBe('群體意識')
  setLang('en')
})

test('the next stage is always ahead of X, however far it has come (T-92)', () => {
  for (let X = 0; X < 1e15; X = X * 1.61 + 0.7) {
    const next = nextOf(X)
    expect(next.X).toBeGreaterThan(X)
    expect(next.stage).toBe(stageOf(X) + 1)
  }
  for (let i = 0; i < 30; i++) expect(nextOf(stageStart(i)).X).toBeGreaterThan(stageStart(i))
})

test('the genome is the key\'s: the same key grows the same creature, different keys different ones (T-92)', () => {
  expect(genomeOf(KEY)).toEqual(genomeOf(KEY))
  const keys = Array.from({ length: 40 }, (_, i) => `C:/code/project-${i}`)
  const genomes = keys.map(genomeOf)
  for (const gene of ['symmetry', 'pattern', 'limbs', 'eyes0'] as const) expect(new Set(genomes.map(g => g[gene])).size).toBeGreaterThanOrEqual(2)
  expect(new Set(genomes.map(g => g.palette.name)).size).toBe(PALETTES.length)
  // Two keys a letter apart differ.
  const close = genomeOf('acme-storefront2')
  expect(JSON.stringify(close)).not.toBe(JSON.stringify(genomeOf(KEY)))
  // The mockup's three projects: three symmetries.
  expect(new Set([KEY, 'nimbus-notes-web', 'orbit-ledger-34'].map(k => genomeOf(k).symmetry)).size).toBe(3)
  // And the band draws them differently, the same key the same.
  setLang('en')
  const draw = (key: string) => organismBand(acme(), acmeGrowth(), key, 'Acme Storefront', 849).leaf.source
  expect(draw(KEY)).toBe(draw(KEY))
  expect(draw('nimbus-notes-web')).not.toBe(draw(KEY))
})

test('history grows traits: a plate per release, an eye every fourth, a spine per done item, armour per scar, a symbiote per three agents (T-92)', () => {
  const g = acmeGrowth()
  expect([g.D, g.R, g.A]).toEqual([6, 8, 240])
  near(g.X, 6 + 48 + 240 / 14, 6)
  expect(g.stage).toBe(2)
  expect(g.lastDone).toEqual({ code: 'T-06', at: BORN + 236 * DAY })
  const tr = traitsOf(g, genomeOf(KEY))
  expect(tr.plates).toBe(8)
  expect(tr.eyes).toBe(genomeOf(KEY).eyes0 + 2)
  expect(tr.spines).toBe(6)
  expect(tr.symbiotes).toBe(1)
  expect(tr.segmented).toBe(false)
  // Scars: dropped items and failed QA, from the ledger the mod already has (no CI history: T-92's out of scope).
  const scarred = growthOf([{ id: 1, status: 'dropped', createdAt: BORN, closedAt: BORN + DAY }, { id: 2, status: 'open', createdAt: BORN, qa: { result: 'fail', at: BORN + 2 * DAY } }], [], [], [], NOW)
  expect(scarred.scars).toBe(2)
  expect(scarred.lastEvent).toBe('scar')
  expect(traitsOf(scarred, genomeOf(KEY)).armour).toBe(2)
})

test('each session status and agent state is an organ of its own form, told apart by shape and motion without its color (T-92)', () => {
  const sessions: [Status, boolean, FormId][] = [
    ['running', false, 'running'],
    ['running', true, 'mitosis'],
    ['waiting', false, 'background'],
    ['asking', false, 'distress'],
    ['failed', false, 'lesion'],
    ['ci', false, 'cocoon'],
    ['unreleased', false, 'pod'],
    ['open', false, 'dormant'],
    ['limit', false, 'dormant'],
  ]
  for (const [status, handoff, form] of sessions) expect(`${status}${handoff ? ' handing over' : ''}: ${sessionForm(status, handoff)}`).toBe(`${status}${handoff ? ' handing over' : ''}: ${form}`)
  const agents: [AgentState, FormId | null][] = [
    ['running', 'running'],
    ['verify', 'pod'],
    ['decide', 'distress'],
    ['failed', 'lesion'],
    ['lost', 'lesion'],
    ['done', null],
    ['dropped', null],
  ]
  for (const [state, form] of agents) expect(`${state}: ${agentForm(state)}`).toBe(`${state}: ${form}`)
  // Without color: every form's markup, its hues blanked, differs from every other's; and so does its motion.
  const shapeOf = (svg: string) => svg.replace(/#[0-9a-f]{6}/gi, '#000').replace(/ class="[^"]*"/g, '').replace(/ style="[^"]*"/g, '')
  const motionOf = (svg: string) => [...svg.matchAll(/class="([^"]*)"/g)].map(m => m[1]).sort().join(' ')
  const shapes = FORMS.map(f => shapeOf(formArt(f, false, { background: 2 }).svg))
  expect(new Set(shapes).size).toBe(FORMS.length)
  const motions = FORMS.map(f => motionOf(formArt(f, false, { background: 2 }).svg))
  // Dormant is the one still form; every other moves, and no two move alike.
  expect(motions[FORMS.indexOf('dormant')]).toBe('')
  expect(new Set(motions).size).toBe(FORMS.length)
  // An agent's forms the same way; and agents are ganglia, with dendrites the sessions' membranes do not have.
  const agentForms = [...new Set(agents.map(([, f]) => f).filter((f): f is FormId => !!f))]
  expect(new Set(agentForms.map(f => shapeOf(formArt(f, true).svg))).size).toBe(agentForms.length)
  expect(new Set(agentForms.map(f => motionOf(formArt(f, true).svg))).size).toBe(agentForms.length)
  for (const f of agentForms) expect(formArt(f, true).svg).not.toBe(formArt(f, false).svg)
  // In the band, each organ says its form.
  setLang('en')
  const band = organismBand(busy(), acmeGrowth(), KEY, 'Acme Storefront', 849)
  const drawn = [...band.leaf.source.matchAll(/data-form="(\w+)"/g)].map(m => m[1])
  for (const f of FORMS) expect(drawn).toContain(f)
  expect(drawn).toContain('spores')
  for (const kind of ['normal', 'qaAwaiting', 'qaFailed']) expect(band.leaf.source).toContain(`data-bud="${kind}"`)
})

test('the mood is the states now: sick, then restless, then thriving, else sleepy (T-92)', () => {
  expect(moodOf({ lesions: 2, asking: 1, active: 3 })).toEqual(['sick', 2])
  expect(moodOf({ lesions: 0, asking: 1, active: 3 })).toEqual(['restless', 1])
  expect(moodOf({ lesions: 0, asking: 0, active: 3 })).toEqual(['thriving', 3])
  expect(moodOf({ lesions: 0, asking: 0, active: 0 })).toEqual(['sleepy', 0])
  // From real states: Acme has a failed session, so it is sick; a failed QA counts as a lesion.
  const v = vitalsOf(acme())
  expect([v.active, v.nodes, v.asking, v.lesions, v.bpm]).toEqual([2, 7, 1, 1, 80])
  expect(moodOf(v)[0]).toBe('sick')
  expect(vitalsOf(busy()).lesions).toBe(3)
  expect(moodOf(vitalsOf(quiet()))[0]).toBe('sleepy')
  setLang('zh-TW')
  const band = organismBand(acme(), acmeGrowth(), KEY, 'Acme Storefront', 849)
  expect(band.mood).toBe('sick')
  expect(band.leaf.source).toContain('>生病 · 1 個病灶</text>')
  expect(organismBand(quiet(), acmeGrowth(), KEY, 'Acme Storefront', 849).leaf.source).toContain('class="og-zz"')
  setLang('en')
})

test('the evolution moment plays once: when the stage rose since the band last showed it, never on first sight or again (T-92)', () => {
  // First sight: nothing plays; the record starts at the stage now.
  const first = evolutionAfter(null, 2, 100)
  expect(first).toEqual({ seen: { stage: 2, pulsed: 100 }, evolve: null, pulse: false })
  // The stage rose: it plays once, from the stage seen, and the record moves with it.
  const rose = evolutionAfter(first.seen, 3, 100)
  expect(rose.evolve).toEqual({ from: 2 })
  expect(rose.seen.stage).toBe(3)
  expect(evolutionAfter(rose.seen, 3, 100).evolve).toBe(null)
  // An item reopened (X fell): no moment backwards, and the record keeps the higher stage, so it does not replay.
  const fell = evolutionAfter(rose.seen, 2, 100)
  expect(fell.evolve).toBe(null)
  expect(fell.seen.stage).toBe(3)
  expect(evolutionAfter(fell.seen, 3, 100).evolve).toBe(null)
  // A finished item flows back once.
  const done = evolutionAfter(rose.seen, 3, 200)
  expect(done.pulse).toBe(true)
  expect(evolutionAfter(done.seen, 3, 200).pulse).toBe(false)
  // What is kept on disk reads back; anything else is none.
  expect(seenOf(JSON.parse(JSON.stringify(done.seen)))).toEqual(done.seen)
  expect(seenOf({ phase: 'galaxy' })).toBe(null)
  expect(seenOf(null)).toBe(null)
  // The picture: the old body giving way to the new while it plays, then only the new.
  setLang('en')
  const playing = organismBand(acme(), acmeGrowth(), KEY, 'Acme', 849, { evolve: { from: 1, age: 0 } }).leaf.source
  expect(playing).toContain('class="og og-evolve"')
  expect(playing).toContain('class="og-old"')
  expect(playing).toMatch(/@keyframes og-new\{/)
  const later = organismBand(acme(), acmeGrowth(), KEY, 'Acme', 849, { evolve: { from: 1, age: EVOLVE_S } }).leaf.source
  expect(later).not.toContain('class="og og-evolve"')
  expect(later).not.toContain('class="og-old"')
  // Reduce motion: no moment, the new body at once.
  expect(playing).toContain('@media (prefers-reduced-motion: reduce){.og *{animation:none!important}.og-old,.og-burst{opacity:0!important}}')
})

test('wideMost holds the glyphs T-92 found wider: %, m, w, → and + (T-92)', () => {
  // Verdana Bold: % 1.27 em, m 1.06 em; → falls back to a symbol face about 1 em wide.
  expect(wideMost('%', 16, true)).toBeGreaterThanOrEqual(1.27 * 16)
  expect(wideMost('m', 11, true)).toBeGreaterThanOrEqual(1.06 * 11)
  expect(wideMost('m', 11)).toBeGreaterThanOrEqual(0.98 * 11)
  expect(wideMost('w', 11, true)).toBeGreaterThanOrEqual(1.06 * 11)
  expect(wideMost('→', 11, true)).toBeGreaterThanOrEqual(1.0 * 11)
  expect(wideMost('40%', 16, true)).toBeGreaterThanOrEqual((0.711 * 2 + 1.27) * 16)
  expect(wideMost('+', 14, true)).toBeGreaterThanOrEqual(0.84 * 14)
})

test('the band within its limits at every width, stage, mood and language: 216 px tall, words 11 px and more, none on another or on a mark (T-92)', () => {
  const faults: string[] = []
  for (const lang of ['en', 'zh-TW'] as const) {
    setLang(lang)
    for (const [name, input] of [['acme', acme()], ['busy', busy()], ['quiet', quiet()], ['empty', { sessions: [], agents: [], items: [], done: 0, ratio: null }]] as const)
      for (const X of XS)
        for (const width of WIDTHS) {
          const where = `${lang} ${name} X ${X} at ${width}`
          const band = organismBand(input as CosmosInput, growthAt(X), KEY, 'Acme Storefront', width, { pulse: { codes: ['T-15'], age: 0 } })
          const { leaf, boxes, overlaps, dropped } = band
          if (leaf.height > 220) faults.push(`${where}: ${leaf.height} px tall`)
          if (leaf.height !== ORGANISM_H || leaf.width !== width) faults.push(`${where}: ${leaf.width}×${leaf.height}`)
          for (const o of overlaps) faults.push(`${where}: ${o}`)
          for (const [x0, y0, x1, y1, what, isText] of boxes) if (isText && (x0 < 0 || y0 < 0 || x1 > width || y1 > leaf.height)) faults.push(`${where}: "${what}" off the picture`)
          const sizes = [...leaf.source.matchAll(/<text [^>]*font-size="([\d.]+)"/g)].map(m => Number(m[1]))
          if (Math.min(...sizes) < 11) faults.push(`${where}: a word at ${Math.min(...sizes)} px`)
          // The words that need the person are named (from the narrow band's 489 px with Acme's seven organs, and from
          // the wide band's 684 px with thirteen); K and the way to the next stage always shown.
          const isRoomy = name === 'busy' ? width >= bandWidth(95) : width >= bandWidth(68)
          const need = !isRoomy ? [] : [...leaf.source.matchAll(/data-form="(distress|lesion|pod)"><title>[^<]*· ([^<]*)<\/title>/g)].map(m => m[2]!.replace(/&#39;/g, "'"))
          for (const word of need) if (dropped.includes(word) || !leaf.source.includes(`>${word.replace(/'/g, '&#39;')}</text>`)) if (!dropped.includes(word.split(' ')[0]!)) faults.push(`${where}: "${word}" not named`)
          if (!leaf.source.includes(`>K ${band.growth.K.toFixed(2)}</text>`)) faults.push(`${where}: no K`)
          if (!leaf.source.includes(`>→ ${stageName(band.growth.stage + 1, true).replace(/'/g, '&#39;')}</text>`)) faults.push(`${where}: no next stage`)
          if (leaf.source.length >= 131_072) faults.push(`${where}: ${leaf.source.length} bytes`)
        }
  }
  setLang('en')
  expect(faults).toEqual([])
})

test('the band says it in words and pictures only: no script or link, glyphs hidden from assistive tech, every motion stopped for reduce motion (T-92)', () => {
  for (const lang of ['en', 'zh-TW'] as const) {
    setLang(lang)
    for (const X of [5, 71, 600, 1e6]) {
      const { leaf } = organismBand(busy(), growthAt(X), KEY, 'Acme Storefront', 849)
      expect(leaf.source).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="849" height="216" viewBox="0 0 849 216" class="og"/)
      expect(leaf.source).not.toMatch(/<script|foreignObject|href=|data:|<image/)
      expect(leaf.source).toContain('@media (prefers-reduced-motion: reduce){.og *{animation:none!important}')
      // Motion: transform and opacity only.
      for (const [, body] of leaf.source.matchAll(/@keyframes [\w-]+\{((?:[^{}]*\{[^{}]*\})*)\}/g)) for (const [, prop] of body!.matchAll(/([a-z-]+):/g)) expect(['transform', 'opacity']).toContain(prop)
      // The alien glyphs, the stage and mood icons: drawn as paths, hidden from assistive tech.
      const glyphs = [...leaf.source.matchAll(/<g aria-hidden="true"[^>]*>/g)]
      expect(glyphs.length).toBeGreaterThanOrEqual(6)
      expect(leaf.source).not.toMatch(/<text[^>]*>[^<]*[\u{e000}-\u{f8ff}]/u)
      expect(leaf.alt).toContain(lang === 'en' ? 'Mood' : '心情')
      expect(leaf.alt).toContain(`K ${kardashevOf(X).toFixed(2)}`)
      // Every organ named in the alt, the one waiting on you first.
      const at = (name: string) => leaf.alt.indexOf(name)
      for (const n of [...busy().sessions, ...busy().agents.filter(a => a.state !== 'done')]) expect(at(n.name)).toBeGreaterThanOrEqual(0)
      expect(at('Acme s4')).toBeLessThan(Math.min(...busy().sessions.filter(n => n.ref !== 's4').map(n => at(n.name))))
    }
  }
  setLang('en')
})

test('the band\'s words are 4.5:1 on its space and its marks 3:1, in every palette (T-92)', () => {
  setLang('en')
  for (const key of [KEY, 'nimbus-notes-web', 'orbit-ledger-34'])
    for (const X of [5, 71, 200, 600, 2000, 10_000]) {
      const { leaf } = organismBand(busy(), growthAt(X), key, 'Acme Storefront', 849)
      const words = [...leaf.source.matchAll(/<text [^>]*fill="(#[0-9a-f]{6})"/g)].map(m => m[1]!)
      expect(words.length).toBeGreaterThanOrEqual(20)
      for (const hex of words) expect(`${key} ${X} ${hex}: ${onSpace(hex).toFixed(2)}`).toBe(`${key} ${X} ${hex}: ${onSpace(hex) >= 4.5 ? onSpace(hex).toFixed(2) : 'under 4.5'}`)
    }
  // The marks that carry meaning: each form's hue, the palettes' cores and nerves, a dormant limb.
  for (const hex of [...Object.values(HUE), ...PALETTES.flatMap(p => [p.core, p.nerve]), '#6b789a']) expect(`${hex} ${onSpace(hex) >= 3}`).toBe(`${hex} true`)
})

test('every message the band says is in both languages, with the same placeholders (T-92)', () => {
  const keys = Object.keys(MESSAGES.en).filter(k => k.startsWith('organism.'))
  expect(keys.length).toBeGreaterThanOrEqual(60)
  const names = (text: string) => [...new Set([...text.matchAll(/\{(\w+)(?:\|[^}]*)?\}/g)].map(m => m[1]))].sort().join(',')
  for (const k of keys) {
    expect(MESSAGES['zh-TW'][k as MessageKey]?.trim()).toBeTruthy()
    expect(`${k}: ${names(MESSAGES['zh-TW'][k as MessageKey])}`).toBe(`${k}: ${names(MESSAGES.en[k as MessageKey])}`)
  }
})

// ── T-92 QA (793ef5e) ──

test('the band\'s picture fits the cells the band says, whatever their number (T-88 B1, kept for T-92)', () => {
  for (let cells = 48; cells <= 200; cells++) {
    expect(`${cells}: ${bandWidth(cells) <= cells * 7.5}`).toBe(`${cells}: true`)
    expect(organismBand(acme(), acmeGrowth(), KEY, 'Acme Storefront', bandWidth(cells)).leaf.width).toBe(bandWidth(cells))
  }
})

test('each whole K past Type I is where 1 + X/216 has tripled: X_next = 3·X + 432 (T-92 QA)', () => {
  for (let i = 4; i < 30; i++) near(stageStart(i + 1) / (3 * stageStart(i) + 432), 1, 9)
  expect([stageStart(4), stageStart(5), stageStart(6), stageStart(7)]).toEqual([432, 1728, 5616, 17280])
})

test('the alt opens with what waits on the person, before the project and its stage (T-92 QA)', () => {
  for (const lang of ['en', 'zh-TW'] as const) {
    setLang(lang)
    for (const X of [5, 71, 2000]) {
      const { alt } = organismBand(busy(), growthAt(X), KEY, 'Acme Storefront', 849).leaf
      const first = alt.indexOf('Acme s4')
      expect(`${lang} ${X}: ${first >= 0 && first < alt.indexOf('Acme Storefront') && first < alt.indexOf(stageName(stageOf(X), true))}`).toBe(`${lang} ${X}: true`)
    }
    // Nothing waiting: the alt opens with the project.
    expect(organismBand(quiet(), acmeGrowth(), KEY, 'Acme Storefront', 849).leaf.alt.startsWith('Acme Storefront')).toBe(true)
  }
  setLang('en')
})

/** The `<g data-part="…">` group of `source`, its whole markup (its nested groups counted). */
function part(source: string, name: string): string {
  const start = source.indexOf(`<g data-part="${name}"`)
  if (start < 0) return ''
  let depth = 0
  const tags = /<g[\s>]|<\/g>/g
  tags.lastIndex = start
  for (let m = tags.exec(source); m; m = tags.exec(source)) {
    depth += m[0] === '</g>' ? -1 : 1
    if (!depth) return source.slice(start, m.index + 4)
  }
  return ''
}

test('the shapes drawn are 3:1 on the tank: every organ\'s and bud\'s strokes and solid fills, every tendril, the body\'s outlines, in every palette (T-92 QA)', () => {
  const SPACE_RGB = [1, 3, 5].map(i => parseInt(SPACE.slice(i, i + 2), 16))
  const over = (hex: string, opacity: number) =>
    `#${[1, 3, 5].map((i, k) => Math.round(parseInt(hex.slice(i, i + 2), 16) * opacity + SPACE_RGB[k]! * (1 - opacity)).toString(16).padStart(2, '0')).join('')}`
  // The insides cut out of a shape in the tank's own dark (a lesion's core, an eye's pupil) are not marks of their own.
  const CUTOUTS = [SPACE, '#3a0e16']
  const shapes = (markup: string) =>
    [...markup.matchAll(/<(circle|path|ellipse|rect)\b([^>]*?)\/?>/g)].map(m => {
      const attr = (name: string) => new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(m[2]!)?.[1]
      return { stroke: attr('stroke'), strokeOpacity: Number(attr('stroke-opacity') ?? 1), fill: attr('fill'), fillOpacity: Number(attr('fill-opacity') ?? 1), opacity: Number(attr('opacity') ?? 1) }
    })
  const faults: string[] = []
  setLang('en')
  for (const key of [KEY, 'nimbus-notes-web', 'orbit-ledger-34'])
    for (const X of [5, 30, 71, 200, 600, 2000, 10_000, 1e6]) {
      const { leaf, genome } = organismBand(busy(), growthAt(X), key, 'Acme Storefront', 849)
      const where = `${genome.palette.name} X ${X}`
      const organs = part(leaf.source, 'organs')
      const tendrils = part(leaf.source, 'tendrils')
      const body = part(leaf.source, 'body')
      const buds = [...leaf.source.matchAll(/data-bud="\w+"><title>[^<]*<\/title>([^]*?)<\/g>/g)].map(m => m[1]!).join('')
      if (!organs || !tendrils || !body || !buds) {
        faults.push(`${where}: organs ${!!organs}, tendrils ${!!tendrils}, body ${!!body}, buds ${!!buds}`)
        continue
      }
      const check = (what: string, hex: string | undefined, opacity: number) => {
        if (!hex?.startsWith('#') || CUTOUTS.includes(hex)) return
        const ratio = onSpace(over(hex, opacity))
        if (ratio < 3) faults.push(`${where}: ${what} ${hex} at ${opacity}: ${ratio.toFixed(2)}`)
      }
      // Organs, buds and tendrils: every stroke (its opacity composited), every solid fill. A fill under half opaque is
      // the glow under a stroke that is measured itself.
      for (const [what, markup] of [['organ', organs], ['bud', buds], ['tendril', tendrils]] as const)
        for (const s of shapes(markup)) {
          check(`${what} stroke`, s.stroke, s.strokeOpacity * s.opacity)
          if (s.fillOpacity * s.opacity >= 0.5) check(`${what} fill`, s.fill, s.fillOpacity * s.opacity)
        }
      // The body's outlines: its full strokes (the textures drawn at a part of their strength are not outlines).
      for (const s of shapes(body)) if (s.strokeOpacity >= 1) check('body outline', s.stroke, s.opacity)
    }
  expect(faults).toEqual([])
})

test('English counts are singular at one: 1 plate, 1 eye, 1 spine, 1 armour, 1 symbiote, 1 lesion, 1 release, 1 day (T-92 QA)', () => {
  setLang('en')
  const X = 1 + 6 + 1 / 14
  const one: Growth = { ...acmeGrowth(), D: 1, R: 1, A: 1, X, K: kardashevOf(X), stage: 0, releases: [{ tag: 'v0.1.0', at: BORN + DAY }], scars: 1, agentsEver: 1, lastEvent: 'release' }
  // Acme: one failed session (one lesion).
  const { leaf } = organismBand(acme(), one, KEY, 'Acme Storefront', 849)
  expect(leaf.source).toContain('>1 plate · 1 eye · 1 spine</text>')
  expect(leaf.source).toContain('>1 armour · 1 symbiote</text>')
  expect(leaf.source).toContain('>lesion</text>')
  expect(leaf.source).toContain('>1 d · 1 release</text>')
  for (const text of [leaf.source, leaf.alt]) expect(text).not.toMatch(/\b1 (plates|eyes|spines|symbiotes|lesions|releases|days|items)\b/)
  expect(leaf.alt).toContain('1 lesion')
})

test('Chinese counts in 萬 and 億 sit tight against their measure word: 再 3.2 萬項 (T-92 QA)', () => {
  setLang('zh-TW')
  // X 20,000 (K 4.48): the next tier at 52,272, 32,272 to go.
  const { leaf } = organismBand(acme(), growthAt(20_000), KEY, 'Acme Storefront', 849)
  expect(leaf.source).toContain('再 3.2 萬項或 5379 次發布')
  for (const text of [leaf.source, leaf.alt]) expect(text).not.toMatch(/[萬億兆] [項次]/)
  setLang('en')
})

// ── T-92, macOS CI (run 46659348402) ──

/** Full-width punctuation: the CJK symbols block, the half/full-width forms' punctuation, the katakana middle dot. */
const isFullPunct = (ch: string) => /[　-〿！-／：-＠［-｀｛-･・]/.test(ch)
const isWide = (ch: string) => ch.charCodeAt(0) > 0x2e7f
/**
 * How wide macOS drew a CJK word with Verdana forced (CI run 46659348402, macos-latest): 「平滑身體（發布穩定）」 at 11 px
 * came out 2.42 px wider than ten em. Whether the full-width parentheses or the ideographs hold the excess, the
 * metrics here hold both at once: each ideograph 1.022 em, each full-width punctuation mark 1.11 em. The Latin part is
 * as wideMost has it (the browser test measures that in Verdana on every host).
 */
const macWidth = (words: string, size: number, bold: boolean) =>
  wideMost([...words].filter(ch => !isWide(ch)).join(''), size, bold) + [...words].filter(isWide).reduce((sum, ch) => sum + size * (isFullPunct(ch) ? 1.11 : 1.022), 0)

test('every Chinese word in the band holds macOS\'s wider CJK glyphs in Verdana within its laid-out box (T-92, macOS CI)', () => {
  const faults: string[] = []
  setLang('zh-TW')
  for (const [name, input] of [['acme', acme()], ['busy', busy()], ['quiet', quiet()]] as const)
    for (const X of [5, 30, 71, 200, 600, 2000, 10_000, 1e6])
      for (const width of [bandWidth(56), bandWidth(68), bandWidth(80), bandWidth(118), bandWidth(150)]) {
        const growth = { ...growthAt(X), lastEvent: name === 'quiet' ? ('none' as const) : ('release' as const) }
        const { leaf, boxes } = organismBand(input as CosmosInput, growth, KEY, 'Acme Storefront', width)
        const laid = boxes.filter(b => b[5])
        for (const m of leaf.source.matchAll(/<text ([^>]*)>([^<]*)<\/text>/g)) {
          const attr = (k: string) => new RegExp(`(?:^| )${k}="([^"]*)"`).exec(m[1]!)?.[1]
          const words = m[2]!.replace(/&#(\d+);/g, (_, d: string) => String.fromCharCode(Number(d)))
          if (words === 'PM' || ![...words].some(isWide)) continue
          const size = Number(attr('font-size'))
          const drawn = macWidth(words, size, attr('font-weight') === '700')
          const x = Number(attr('x'))
          const anchor = attr('text-anchor') ?? 'start'
          const left = anchor === 'middle' ? x - drawn / 2 : anchor === 'end' ? x - drawn : x
          // Its own box: the same words on its baseline, the nearest to where it is anchored.
          const y = Number(attr('y'))
          const box = laid
            .filter(b => b[4] === words && b[1] <= y && b[3] >= y)
            .sort((a, b) => Math.abs((a[0] + a[2]) / 2 - (left + drawn / 2)) - Math.abs((b[0] + b[2]) / 2 - (left + drawn / 2)))[0]
          if (!box) {
            faults.push(`${name} X ${X} at ${width}: "${words}" has no box`)
            continue
          }
          // The browser test's rule: the glyphs may pass the box by half a pixel at most.
          const over = Math.max(box[0] - left, left + drawn - box[2])
          if (over > 0.5) faults.push(`${name} X ${X} at ${width}: "${words}" ${size} px out of its box by ${over.toFixed(2)} px`)
        }
      }
  setLang('en')
  expect([...new Set(faults.map(f => f.replace(/^\w+ X \S+ at \d+: /, '')))]).toEqual([])
})
