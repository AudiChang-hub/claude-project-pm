import { expect, test } from 'claude-code/testing'

import { BODY_CLASS, BODY_PRIORITY, GALAXY_CSS, GALAXY_WEB_CSS, SPECS, agentBody, bodyKey, bodyName, cosmosAfter, cosmosOf, cosmosScene, galaxyAlt, galaxySvg, itemBody, phaseOf, sessionBody, shellSeconds } from '../hooks/galaxy'
import type { BodyType, CosmosAgent, CosmosInput, CosmosItem, CosmosSession } from '../hooks/galaxy'
import { MESSAGES, setLang } from '../hooks/messages'
import type { MessageKey } from '../hooks/messages'
import type { Status } from '../hooks/sessions'
import type { AgentState } from '../types'

// T-73, the galaxy: synthetic Acme data only.
const session = (ref: string, status: Status, extra: Partial<CosmosSession> = {}): CosmosSession => ({ ref, name: `Acme ${ref}`, status, isHandoff: false, background: 0, said: 'Acme report', next: 'Acme next', time: '5 min ago', codes: [], ...extra })
const agent = (ref: string, state: AgentState, name = 'T-21 Acme stock check'): CosmosAgent => ({ ref, name, state, said: '', time: 'running 6 min' })
const item = (uid: string, kind: CosmosItem['kind'], owner: string | null = null): CosmosItem => ({ uid, code: `T-${uid}`, title: `Acme item ${uid}`, kind, owner, ownerName: owner ? 'Acme owner' : 'Nobody yet', said: '' })
const input = (extra: Partial<CosmosInput> = {}): CosmosInput => ({ sessions: [], agents: [], items: [], done: 3, ratio: 0.5, ...extra })
/** The web board's narrow galaxy (the pane's size), as core/src/tools.ts draws it (T-93: the pane's own picture is gone). */
const narrow = (scene: ReturnType<typeof cosmosScene>) => galaxySvg(scene, 'narrow', { id: 'gn', isInteractive: true })
const web = (scene: ReturnType<typeof cosmosScene>) => galaxySvg(scene, 'web', { id: 'gw', isInteractive: true })
/** The picture without the one-shots the web board always holds: what it shows until the page plays one. */
const steadyOf = (svg: string) => svg.slice(0, svg.indexOf('<g class="gx-fx'))
/** The keyframes a picture defines, by name: what each animates. */
const keyframes = (svg: string) => [...svg.matchAll(/@keyframes ([\w-]+)\{((?:[^{}]*\{[^{}]*\})*)\}/g)].map(m => ({ name: m[1]!, body: m[2]! }))
/** The web board's moving parts: keyframes, lap, steps and delay (its clock left out). */
const movesOf = (svg: string) =>
  [...svg.matchAll(/ data-gx="([a-z0-9]+)" data-gx-d="([\d.]+)s" data-gx-n="(\d+)" data-gx-o="(?:calc\()?(-?[\d.]+)s/g)].map(m => ({ name: m[1]!, d: Number(m[2]), n: Number(m[3]), o: Number(m[4]) }))
/** Every lap, delay and step of `moves` on a grid of `fps` a second: the whole picture paints once a step, no more. */
const expectOnGrid = (moves: ReturnType<typeof movesOf>, fps: number) => {
  const on = (v: number) => Math.abs(v * fps - Math.round(v * fps)) < 0.01
  for (const m of moves) {
    expect(on(m.d) && on(m.o) ? 'on' : `${JSON.stringify(m)} off the grid of ${fps}`).toBe('on')
    if (m.n > 1) expect(m.n).toBe(Math.round(m.d * fps))
  }
}

test('each session status, agent state and open item kind is a body of its own kind (T-73)', () => {
  const statuses: [Status, BodyType][] = [
    ['running', 'star'],
    ['waiting', 'reddwarf'],
    ['asking', 'beacon'],
    ['failed', 'supernova'],
    ['ci', 'pulsar'],
    ['unreleased', 'whitedwarf'],
    ['open', 'browndwarf'],
    ['limit', 'browndwarf'],
    ['done', 'whitedwarf'],
  ]
  for (const [status, type] of statuses) expect(sessionBody(status, false)).toBe(type)
  expect(sessionBody('running', true)).toBe('redgiant')
  const states: [AgentState, BodyType | null][] = [
    ['running', 'comet'],
    ['decide', 'beacon'],
    ['verify', 'whitedwarf'],
    ['failed', 'supernova'],
    ['lost', 'supernova'],
    ['done', null],
    ['dropped', null],
  ]
  for (const [state, type] of states) expect(agentBody(state)).toBe(type)
  expect([itemBody('normal'), itemBody('qaAwaiting'), itemBody('qaFailed'), itemBody('unassigned')]).toEqual(['planet', 'ringed', 'cracked', 'nursery'])
  // The five classes: working, waiting on you, broken, to pick up, parked.
  expect(['star', 'redgiant', 'reddwarf', 'comet'].map(t => BODY_CLASS[t as BodyType])).toEqual(['doing', 'doing', 'doing', 'doing'])
  expect([BODY_CLASS.beacon, BODY_CLASS.supernova, BODY_CLASS.cracked, BODY_CLASS.ringed, BODY_CLASS.nursery, BODY_CLASS.pulsar, BODY_CLASS.whitedwarf, BODY_CLASS.browndwarf]).toEqual(['ask', 'broken', 'broken', 'pickup', 'pickup', 'parked', 'parked', 'parked'])
})

test('every kind has a name in both languages, and the bodies that need you come first (T-73)', () => {
  const types = Object.keys(BODY_CLASS) as BodyType[]
  expect(types.length).toBe(18)
  for (const lang of ['en', 'zh-TW'] as const) for (const type of types) expect(MESSAGES[lang][`galaxy.type.${type}` as MessageKey]?.trim()).toBeTruthy()
  expect(BODY_PRIORITY.slice(0, 5)).toEqual(['beacon', 'supernova', 'cracked', 'ringed', 'nursery'])
})

test('each kind of body has a shape of its own: the picture tells them apart without color (T-73)', () => {
  setLang('en')
  const one = (scene: CosmosInput) => {
    const svg = narrow(cosmosScene(scene)).svg
    // The body alone: its group, without the title, the hit area and the ring every body has, and with colors taken out.
    const body = /<g class="gx-body"[^>]*><title>[^<]*<\/title>(?:<circle class="gx-hit"[^>]*\/><circle class="gx-ring"[^>]*\/>)?([\s\S]*?)<\/g>(?=<\/g>|<g class="gx-orb"|$)/.exec(svg)?.[1] ?? ''
    return body.replace(/(fill|stroke)="[^"]*"/g, '').replace(/ data-gx(-[a-z]+)?="[^"]*"/g, '')
  }
  const shapes = {
    star: one(input({ sessions: [session('s1', 'running')] })),
    redgiant: one(input({ sessions: [session('s1', 'running', { isHandoff: true })] })),
    reddwarf: one(input({ sessions: [session('s1', 'waiting', { background: 2 })] })),
    beacon: one(input({ sessions: [session('s1', 'asking')] })),
    supernova: one(input({ sessions: [session('s1', 'failed')] })),
    pulsar: one(input({ sessions: [session('s1', 'ci')] })),
    whitedwarf: one(input({ sessions: [session('s1', 'unreleased')] })),
    browndwarf: one(input({ sessions: [session('s1', 'open')] })),
    comet: one(input({ agents: [agent('a1', 'running')] })),
    planet: one(input({ items: [item('1', 'normal', 'agent:a9')] })),
    ringed: one(input({ items: [item('1', 'qaAwaiting')] })),
    cracked: one(input({ items: [item('1', 'qaFailed')] })),
    nursery: one(input({ items: [item('1', 'unassigned')] })),
  }
  for (const [type, shape] of Object.entries(shapes)) expect(shape.length > 10 ? type : `${type}: no shape`).toBe(type)
  expect(new Set(Object.values(shapes)).size).toBe(Object.keys(shapes).length)
})

test('every body moves: how it moves tells the class, the working ones lap fastest, the parked ones drift (T-73)', () => {
  // A body's lap (its own orbit's turn, the outermost one round it) and the motions of its own, besides.
  const motion = (scene: CosmosInput) => {
    const svg = narrow(cosmosScene(scene)).svg
    // The innermost turning orbit round the first body: the last one opened before it.
    const laps = [...svg.slice(0, svg.indexOf('class="gx-body"')).matchAll(/class="gx-orb" transform="rotate\([^)]*\)" data-gx="spin" data-gx-d="([\d.]+)s"/g)]
    const lap = Number(laps.at(-1)?.[1])
    const body = /<g class="gx-body"[^>]*>([\s\S]*?)<\/g><\/g><\/g><\/g><\/g>/.exec(svg)?.[1] ?? ''
    const own = [...body.matchAll(/ data-gx="([a-z0-9]+)"/g)].map(m => `gx-${m[1]}`).sort()
    return { lap, own }
  }
  const one = (sessions: CosmosSession[] = [], agents: CosmosAgent[] = [], items: CosmosItem[] = []) => motion(input({ sessions, agents, items, done: 0 }))
  // Working: round the inner ring in a minute (the corona turning, the giant swelling, satellites going round).
  expect(one([session('s1', 'running')])).toEqual({ lap: 60, own: ['gx-spin'] })
  expect(one([session('s1', 'running', { isHandoff: true })])).toEqual({ lap: 60, own: ['gx-swell'] })
  expect(one([session('s1', 'waiting', { background: 2 })]).lap).toBe(60)
  // Waiting on you, broken, to pick up: round the outer ring in four minutes, spreading rings, shaking, blinking.
  expect(one([session('s1', 'asking')])).toEqual({ lap: 240, own: ['gx-ping', 'gx-ping'] })
  expect(one([session('s1', 'failed')])).toEqual({ lap: 240, own: ['gx-jit8'] })
  expect(one([], [], [item('1', 'unassigned')])).toEqual({ lap: 240, own: ['gx-blink'] })
  // Parked: drifting round the outer ring too, nothing else of its own (a pulsar's beams turn: running elsewhere).
  expect(one([session('s1', 'open')])).toEqual({ lap: 240, own: [] })
  expect(one([session('s1', 'unreleased')])).toEqual({ lap: 240, own: [] })
  expect(one([], [agent('a1', 'verify')])).toEqual({ lap: 240, own: [] })
  expect(one([session('s1', 'ci')])).toEqual({ lap: 240, own: ['gx-spin'] })
  // A planet goes round its star whether the star works or not: more slowly round one that does not.
  const planetLap = (status: Status) => [...narrow(cosmosScene(input({ sessions: [session('s1', status)], items: [item('1', 'normal', 's1')] }))).svg.matchAll(/class="gx-orb" transform="rotate\([^)]*\)" data-gx="spin" data-gx-d="([\d.]+)s"/g)].map(m => Number(m[1]))
  expect(planetLap('running')).toContain(12)
  expect(planetLap('open')).toContain(30)
  // Nothing is left standing: every body sits inside a turning orbit.
  const busy = steadyOf(narrow(cosmosScene(input({ sessions: [session('s1', 'running'), session('s2', 'open'), session('s3', 'asking'), session('s4', 'failed')], agents: [agent('a1', 'running')], items: [item('1', 'normal', 's2'), item('2', 'qaAwaiting'), item('3', 'unassigned')] }))).svg)
  expect((busy.match(/class="gx-body"/g) ?? []).length).toBe(8)
  expect((busy.match(/class="gx-orb"/g) ?? []).length).toBeGreaterThanOrEqual(8)
  // Every step falls on the board's one grid of 8 a second: each lap, delay and step count exactly on it.
  const moves = movesOf(busy)
  expect(moves.length).toBe((busy.match(/ data-gx="/g) ?? []).length)
  expectOnGrid(moves, 8)
})

test('the legend says how each class moves, as they do: every body moves, the parked ones only drift slowly (T-73 QA)', () => {
  // Nothing in the galaxy stands still, so the legend calls nothing still; parked is told from working by how it moves.
  const zh = MESSAGES['zh-TW']['galaxy.legend']
  const en = MESSAGES.en['galaxy.legend']
  expect(zh).not.toContain('不動')
  expect(en).not.toMatch(/\bstill\b/i)
  expect(zh).toContain('只在外圈慢慢漂＝停著')
  expect(en).toContain('only drifting slowly on the outer ring = parked')
  expect(zh).toContain('繞得快（內圈、彗星）＝正在做')
  expect(en).toContain('Orbiting fast (inner ring, comets) = working')
  // As drawn: working on the inner ring (a lap a minute) or as a comet (half a minute), parked on the outer (four minutes).
  const lapOf = (scene: CosmosInput) => {
    const svg = narrow(cosmosScene(scene)).svg
    return Number(/class="gx-orb" transform="rotate\([^)]*\)" data-gx="spin" data-gx-d="([\d.]+)s"/.exec(svg.slice(svg.indexOf('class="gx-part"')))?.[1])
  }
  expect(lapOf(input({ sessions: [session('s1', 'running')], done: 0 }))).toBe(60)
  expect(lapOf(input({ agents: [agent('a1', 'running')], done: 0 }))).toBe(30)
  expect(lapOf(input({ sessions: [session('s1', 'open')], done: 0 }))).toBe(240)
})

test('the picture follows the state: a change of status redraws it, the shell turns faster the more is working (T-73)', () => {
  const asking = narrow(cosmosScene(input({ sessions: [session('s1', 'asking')] }))).svg
  const running = narrow(cosmosScene(input({ sessions: [session('s1', 'running')] }))).svg
  expect(asking).not.toBe(running)
  expect([0, 1, 2, 3, 4, 9].map(shellSeconds)).toEqual([90, 60, 45, 45, 30, 30])
  const turn = (sessions: CosmosSession[]) => /class="gx-shell" data-gx="spin" data-gx-d="(\d+)s"/.exec(narrow(cosmosScene(input({ sessions }))).svg)?.[1]
  expect(turn([session('s1', 'open')])).toBe('90')
  expect(turn([session('s1', 'running')])).toBe('60')
  expect(turn([session('s1', 'running'), session('s2', 'running'), session('s3', 'waiting', { background: 1 })])).toBe('45')
  // The disk is lit as far as the work is done; a spark rides it only while something is working.
  expect(narrow(cosmosScene(input({ ratio: 0.25, sessions: [session('s1', 'open')] }))).svg).toContain('stroke-dasharray="25 100"')
  expect(narrow(cosmosScene(input({ sessions: [session('s1', 'open')] }))).svg).not.toContain('gx-spark')
  expect(running).toContain('gx-spark')
  // A finished item's order of magnitude in the belt: more done, more dots.
  const belt = (done: number) => (/<g class="gx-belt"[^>]*>(.*?)<\/g>/.exec(narrow(cosmosScene(input({ done, sessions: [session('s1', 'open')] }))).svg)?.[1]?.match(/<circle/g) ?? []).length
  expect(belt(0)).toBe(0)
  expect(belt(7)).toBeLessThan(belt(100))
})

test('with nothing in progress the galaxy is a singularity, said as such (T-73)', () => {
  setLang('en')
  const empty = narrow(cosmosScene(input({ done: 64, ratio: 1 })))
  expect(empty.isSingular).toBe(true)
  expect(empty.bodies).toEqual([])
  expect(empty.svg).toContain('gx-single')
  // The steady picture: the web board's always holds the crunch, whose shrinking core has the shell.
  expect(steadyOf(empty.svg)).not.toContain('gx-shell')
  expect(galaxyAlt(empty)).toBe('Singularity: no work in progress')
  const busy = narrow(cosmosScene(input({ sessions: [session('s1', 'asking')] })))
  expect(galaxyAlt(busy)).toBe(`Galaxy: ${bodyName('beacon')} · Waiting on you: Acme s1`)
})

test('it moves by transform and opacity only, CSS only, and the web board stills it by its own switch (T-73)', () => {
  const scene = cosmosScene(input({ sessions: [session('s1', 'running'), session('s2', 'asking'), session('s3', 'failed'), session('s4', 'ci'), session('s5', 'waiting', { background: 2 }), session('s6', 'running', { isHandoff: true })], agents: [agent('a1', 'running')], items: [item('1', 'qaAwaiting'), item('2', 'qaFailed'), item('3', 'unassigned')] }))
  // Every keyframes the board loads (app.css has these word for word): transform and opacity only.
  const frames = keyframes([...GALAXY_CSS, ...GALAXY_WEB_CSS].join(''))
  for (const name of ['gx-spin', 'gx-spinr', 'gx-ping', 'gx-blink', 'gx-swell', 'gx-breathe', 'gx-jit8', 'gx-jit6', 'gx-out', 'gx-flash', 'gx-shock', 'gx-deb', 'gx-grow', 'gx-fall', 'gx-appear']) expect(frames.some(f => f.name === name) ? name : `${name}: no keyframes`).toBe(name)
  for (const frame of frames) expect(frame.body.replace(/(transform|opacity):[^;}]*;?/g, '').replace(/[\d.%,\s]+\{\}/g, '').replace(/(from|to)\{\}/g, '')).toBe('')
  for (const svg of [narrow(scene).svg, web(scene).svg]) {
    expect(svg).not.toMatch(/<(animate|animateTransform|animateMotion|set|script|foreignObject|image|a)\b/)
    expect(svg).not.toMatch(/filter|blur\(/)
    // The web board stills it by its own switch (html[data-motion]): no media rule of its own there.
    expect(svg).not.toContain('prefers-reduced-motion')
    // Still, each body stays where its orbit has it (its transform), not drawn back to the centre.
    expect(svg).toMatch(/class="gx-orb" transform="rotate\(-?\d/)
    // Each turn is painted in steps, not every frame (the CPU): every motion says how many.
    expect((svg.match(/ data-gx="/g) ?? []).length).toBe((svg.match(/ data-gx="[a-z0-9]+" data-gx-d="[\d.]+s" data-gx-n="\d+"/g) ?? []).length)
    expect(svg).toMatch(/ data-gx="spin" data-gx-d="[\d.]+s" data-gx-n="\d+"/)
  }
  // No eased or per-frame turn is left: every motion of the board steps.
  expect(GALAXY_WEB_CSS.join('')).not.toMatch(/\blinear\b/)
  for (const rule of GALAXY_WEB_CSS.filter(r => r.startsWith('[data-gx='))) expect(rule).toContain('steps(var(--gx-n))')
})

test('too many bodies fold into clusters, what needs you never does, and the picture stays within the Svg bounds (T-73)', () => {
  const sessions = [
    ...Array.from({ length: 10 }, (_, i) => session(`r${i}`, 'running')),
    ...Array.from({ length: 4 }, (_, i) => session(`o${i}`, 'open')),
    session('k1', 'asking'),
    session('k2', 'asking'),
    session('f1', 'failed'),
  ]
  const items = [...Array.from({ length: 40 }, (_, i) => item(`${100 + i}`, 'normal', `r${i % 10}`)), item('7', 'qaFailed'), item('8', 'qaAwaiting'), ...Array.from({ length: 5 }, (_, i) => item(`${200 + i}`, 'unassigned'))]
  const scene = cosmosScene(input({ sessions, agents: [agent('a1', 'running'), agent('a2', 'failed')], items }))
  const small = narrow(scene)
  const big = web(scene)
  const count = (g: typeof small, type: BodyType) => g.bodies.filter(b => b.type === type).length
  // What needs you: every beacon and supernova drawn, never folded.
  for (const g of [small, big]) {
    expect(count(g, 'beacon')).toBe(2)
    expect(count(g, 'supernova')).toBe(2)
    expect(count(g, 'cracked')).toBe(1)
    expect(count(g, 'ringed')).toBe(1)
    expect(count(g, 'nursery')).toBe(1)
  }
  const rest = (g: typeof small) => g.bodies.filter(b => ['star', 'comet', 'browndwarf'].includes(b.type)).length
  expect(rest(small)).toBe(SPECS.narrow.maxRest)
  expect(rest(big)).toBe(SPECS.web.maxRest)
  expect(small.bodies.some(b => b.key === 'cluster-doing')).toBe(true)
  expect(small.bodies.find(b => b.key === 'cluster-doing')!.count).toBe(11 - SPECS.narrow.maxRest)
  // The nursery says how many are unassigned.
  expect(small.svg).toContain('>5</text>')
  expect(small.svg.length).toBeLessThan(131072)
  expect(big.svg.length).toBeLessThan(131072)
  expect(small.svg).toMatch(/^<svg [^>]*viewBox="0 0 428 236"/)
})

test('the big bang and the big crunch: one-shot, played by a class the page puts on, landing on the steady picture (T-73)', () => {
  const scene = cosmosScene(input({ sessions: [session('s1', 'running')], items: [item('1', 'normal', 's1')] }))
  // The web board's picture holds both, played by a class the page puts on: none is on when it is drawn.
  const w = web(scene).svg
  expect(w).toContain('class="gx-fx gx-fx-bang"')
  expect(w).toContain('class="gx-fx gx-fx-crunch"')
  expect(w).toMatch(/^<svg [^>]*class="gx-svg">/)
  // Each step's delay from when the class goes on.
  expect(w).toContain('class="gx-deb" data-gx-at="0.22s"')
  // What fell in: one planet per item that was open.
  const crunch = galaxySvg(cosmosScene(input()), 'narrow', { id: 'gn', isInteractive: true, lastOpen: 3 }).svg
  expect(crunch.match(/class="gx-fall"/g)?.length).toBe(3)
  // Hidden until then by the galaxy's rules, which the web board has in app.css, not in the picture (its CSP, T-73 QA).
  expect(w).not.toContain('<style')
  expect(GALAXY_CSS).toContain('.gx-fx{display:none}.is-bang .gx-fx-bang,.is-crunch .gx-fx-crunch{display:inline}')
})

test('the web board draws the same motions at both sizes, said as data for its CSSOM: no inline style (T-73 QA)', () => {
  const scene = cosmosScene(
    input({
      sessions: [session('s1', 'running'), session('s2', 'asking'), session('s3', 'failed'), session('s4', 'ci'), session('s5', 'waiting', { background: 2 }), session('s6', 'running', { isHandoff: true })],
      agents: [agent('a1', 'running')],
      items: [item('1', 'qaAwaiting'), item('2', 'qaFailed'), item('3', 'unassigned'), item('4', 'normal', 's1')],
      done: 40,
    }),
  )
  const names: string[][] = []
  for (const size of ['narrow', 'web'] as const) {
    const w = galaxySvg(scene, size, { id: 'g' }).svg
    // The board's CSP takes neither a <style> nor a style attribute.
    expect(w).not.toMatch(/<style|\sstyle=/)
    // The steady picture: the web board's without the one-shots it always has.
    const steady = steadyOf(w)
    // Every motion, part by part, exactly on the board's grid of 8 a second (its clock, --gx-t, aside).
    const webMoves = movesOf(steady)
    expect(webMoves.length).toBeGreaterThan(20)
    expectOnGrid(webMoves, 8)
    expect((steady.match(/ data-gx="/g) ?? []).length).toBe(webMoves.length)
    names.push(webMoves.map(m => m.name))
  }
  // The narrow galaxy (the pane's size, a phone's) moves as the wide one does, part by part.
  expect(names[0]).toEqual(names[1])
  // Dense, the web board steps on a grid of 6 a second (the CPU), the shake too.
  const dense = cosmosScene(
    input({
      sessions: [...Array.from({ length: 16 }, (_, i) => session(`d${i}`, i % 2 ? 'running' : 'open')), session('k1', 'asking'), session('f1', 'failed'), session('h1', 'running', { isHandoff: true })],
      items: [...Array.from({ length: 8 }, (_, i) => item(`${300 + i}`, 'normal', `d${i}`)), item('9', 'unassigned')],
    }),
  )
  const denseSvg = galaxySvg(dense, 'web', { id: 'g' }).svg
  const denseMoves = movesOf(steadyOf(denseSvg))
  expect(denseMoves.length).toBeGreaterThan(20)
  expect([...new Set(denseMoves.map(m => m.name))].sort()).toEqual(['blink', 'jit6', 'ping', 'spin', 'spinr', 'swell'])
  expectOnGrid(denseMoves, 6)
})

test('the web board says every lap exactly, a whole number of its grid\'s steps, and every motion from its clock (T-83)', () => {
  const plain = cosmosScene(input({ sessions: [session('s1', 'running'), session('s2', 'asking'), session('s3', 'failed'), session('s4', 'waiting', { background: 2 })], items: [item('1', 'qaAwaiting'), item('2', 'qaFailed'), item('3', 'unassigned'), item('4', 'normal', 's1')], done: 40 }))
  const dense = cosmosScene(
    input({
      sessions: [...Array.from({ length: 16 }, (_, i) => session(`d${i}`, i % 2 ? 'running' : 'open')), session('k1', 'asking'), session('f1', 'failed'), session('h1', 'running', { isHandoff: true })],
      items: [...Array.from({ length: 8 }, (_, i) => item(`${300 + i}`, 'normal', `d${i}`)), item('9', 'unassigned'), item('10', 'qaAwaiting')],
    }),
  )
  const pictures = ([[plain, 8], [dense, 6]] as const).map(([scene, fps]) => {
    const svg = galaxySvg(scene, 'web', { id: 'g' }).svg
    return { fps, steady: svg.slice(0, svg.indexOf('<g class="gx-fx')) }
  })
  for (const { fps, steady } of pictures) {
    const laps = [...steady.matchAll(/ data-gx-d="([\d.]+)s"/g)].map(m => m[1]!)
    expect(laps.length).toBeGreaterThan(20)
    // In whole milliseconds, a whole number of steps: an hour on (thousands of laps), each still changes frame on the grid.
    for (const lap of laps) expect((Math.round(Number(lap) * 1000) * fps) % 1000 === 0 ? 'exact' : `${lap}s on a grid of ${fps}`).toBe('exact')
  }
  for (const { steady } of pictures) {
    // Every motion counts from the board's clock (--gx-t), so a picture drawn again carries on where it was.
    const delays = [...steady.matchAll(/ data-gx-o="([^"]*)"/g)].map(m => m[1]!)
    expect(delays.length).toBe((steady.match(/ data-gx-d="/g) ?? []).length)
    for (const o of delays) expect(o).toMatch(/^calc\(-?[\d.]+s - var\(--gx-t,0s\)\)$/)
  }
})

test('the phase follows the ledger: the first item opened is a bang, the last one closed a crunch (T-73)', () => {
  const open = { status: 'open' }
  const done = { status: 'done' }
  expect(phaseOf([])).toBe('singularity')
  expect(phaseOf([done, open])).toBe('galaxy')
  // No record yet: the phase before the write is the ledger's, not known since when.
  expect(cosmosAfter(undefined, [done], [done, open], 1000)).toEqual({ phase: 'galaxy', since: 1000, lastOpen: 1 })
  expect(cosmosAfter(undefined, [open], [open, open], 1000)).toEqual({ phase: 'galaxy', since: 0, lastOpen: 1 })
  const galaxy = { phase: 'galaxy' as const, since: 1000, lastOpen: 1 }
  expect(cosmosAfter(galaxy, [open], [open, open], 2000)).toBe(galaxy)
  expect(cosmosAfter(galaxy, [open, open], [done, done], 3000)).toEqual({ phase: 'singularity', since: 3000, lastOpen: 2 })
  expect(cosmosAfter({ phase: 'singularity', since: 3000, lastOpen: 2 }, [done], [done, { status: 'dropped' }], 4000).since).toBe(3000)
  // From a file: anything that is not a cosmos is none.
  expect(cosmosOf({ phase: 'nebula', since: 1 })).toBeUndefined()
  expect(cosmosOf('x')).toBeUndefined()
  expect(cosmosOf({ phase: 'galaxy', since: 'x', lastOpen: -3 })).toEqual({ phase: 'galaxy', since: 0, lastOpen: 0 })
})

test('words never break out of the picture, and no id reaches it (T-43, T-73)', () => {
  const HOSTILE = `<img src=x onerror="alert(1)">`
  const ID = 'claude-code:1c7e9a40-5b2d-4e8f-a316-27d0b9e4c5f1'
  const scene = cosmosScene(
    input({
      sessions: [session(ID, 'asking', { name: `Acme ${HOSTILE}`, said: '</title><script>alert(2)</script>' })],
      agents: [agent('a1', 'running', `T-77 ]]></svg><svg onload="alert(3)">`)],
      items: [item('1', 'normal', ID), { ...item('2', 'unassigned'), title: `"/><script>alert(4)</script>` }],
    }),
  )
  for (const g of [narrow(scene), web(scene)]) {
    expect(g.svg).not.toMatch(/<(script|img|image|foreignObject)\b/)
    // No attribute on any tag but the picture's own (an escaped `<` is text, never a tag).
    expect(g.svg).not.toMatch(/<[^>]*\son\w+=/)
    expect(g.svg).not.toContain('<svg onload')
    expect(g.svg).toContain('&#60;img src=x onerror=&#34;alert(1)&#34;&#62;')
    expect(g.svg).not.toContain(ID)
    expect(g.svg).not.toContain('1c7e9a40')
  }
  // Each body is named by a short hash of what it is.
  expect(bodyKey('s', ID)).toMatch(/^s[0-9a-z]+$/)
  expect(bodyKey('s', ID)).not.toContain('1c7e9a40')
  // The id is kept for programs (the web board's JSON), never in the card's words.
  const card = scene.bodies.find(b => b.ref === ID)!
  expect(JSON.stringify(card.card)).not.toContain(ID)
})

test('each body has a card: kind, status, title and code, owner, last report, next step and time (T-73)', () => {
  setLang('zh-TW')
  const scene = cosmosScene(
    input({
      sessions: [session('s1', 'asking', { name: '首頁改版', said: '問題：要用大圖版還是輪播版？', next: '等你選一版。', time: '18 分鐘前', codes: ['T-90'] })],
      agents: [agent('a1', 'running', 'T-88 優惠券規則')],
      items: [item('90', 'normal', 's1'), item('91', 'unassigned'), item('92', 'unassigned')],
    }),
  )
  const beacon = scene.bodies.find(b => b.type === 'beacon')!
  expect(beacon.card).toEqual({ what: 'Session', title: '首頁改版', code: 'T-90', owner: '', said: '問題：要用大圖版還是輪播版？', next: '等你選一版。', time: '18 分鐘前' })
  expect(beacon.word).toBe('待回覆')
  const comet = scene.bodies.find(b => b.type === 'comet')!
  expect([comet.card.title, comet.card.code, comet.card.owner]).toEqual(['優惠券規則', 'T-88', 'PM'])
  // An item orbits its owner's star; the unassigned ones make one nursery, counted.
  expect(scene.bodies.find(b => b.type === 'planet')!.host).toBe(beacon.key)
  const nursery = scene.bodies.find(b => b.type === 'nursery')!
  expect(nursery.count).toBe(2)
  expect(nursery.card.code).toBe('T-91、T-92')
  expect(nursery.card.owner).toBe('還沒有人')
})

/** Where every name plate of a picture stands `s` seconds on: its box, and the text on it. The turns are worked out as the page plays them. */
const platesAt = (svg: string, s: number) => {
  type Matrix = [number, number, number, number, number, number]
  const times = (m: Matrix, n: Matrix): Matrix => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]]
  const turned = (deg: number): Matrix => [Math.cos((deg / 180) * Math.PI), Math.sin((deg / 180) * Math.PI), -Math.sin((deg / 180) * Math.PI), Math.cos((deg / 180) * Math.PI), 0, 0]
  const of = (text: string) =>
    [...text.matchAll(/(\w+)\(([^)]*)\)/g)].reduce<Matrix>((m, [, name, value]) => {
      const [a = 0, b] = value!.split(/[\s,]+/).map(Number)
      return times(m, name === 'rotate' ? turned(a) : name === 'scale' ? [a, 0, 0, b ?? a, 0, 0] : [1, 0, 0, 1, a, b ?? 0])
    }, [1, 0, 0, 1, 0, 0])
  const at = (tag: string, name: string) => new RegExp(` ${name}="([^"]*)"`).exec(tag)?.[1] ?? ''
  const stack: Matrix[] = [[1, 0, 0, 1, 0, 0]]
  const plates: { x: number; y: number; w: number; h: number; text: string }[] = []
  for (const [tag, isEnd, name] of svg.matchAll(/<(\/?)(\w+)[^>]*>/g)) {
    const here = stack.at(-1)!
    if (name === 'rect') {
      const m = times(here, of(at(tag, 'transform')))
      const [x, y, w, h] = ['x', 'y', 'width', 'height'].map(key => Number(at(tag, key))) as [number, number, number, number]
      const text = svg.slice(svg.indexOf(tag) + tag.length)
      plates.push({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5], w: m[0] * w, h: m[3] * h, text: /^<text[^>]*>([^<]*)/.exec(text)?.[1] ?? '' })
    }
    if (name !== 'g') continue
    if (isEnd) stack.pop()
    else {
      const turn = /^spinr?$/.exec(at(tag, 'data-gx'))?.[0]
      const [lap, from] = [parseFloat(at(tag, 'data-gx-d')), parseFloat(at(tag, 'data-gx-o').replace('calc(', ''))]
      stack.push(times(here, turn ? turned((turn === 'spin' ? 360 : -360) * ((s - from) / lap)) : of(at(tag, 'transform'))))
    }
  }

  return plates
}

for (const lang of ['zh-TW', 'en'] as const) {
  test(`an item's name never covers the name of the session it goes round, wherever both are, and stays on the picture (${lang}, T-150)`, () => {
    setLang(lang)
    for (const [status, extra] of [['running', {}], ['running', { isHandoff: true }], ['waiting', { background: 2 }], ['asking', {}], ['failed', {}], ['ci', {}], ['unreleased', {}], ['open', {}]] as const) {
      for (const kinds of [['qaAwaiting'], ['qaFailed'], ['qaAwaiting', 'qaFailed'], ['normal', 'qaAwaiting']] as const) {
        const { svg } = web(cosmosScene(input({ sessions: [session('s1', status, { name: 'Acme checkout', ...extra })], items: kinds.map((kind, i) => item(String(i + 1), kind, 's1')) })))
        const named = kinds.filter(kind => kind !== 'normal').length
        for (let s = 0; s < 240; s += 3.5) {
          const plates = platesAt(steadyOf(svg), s)
          expect(plates.length).toBe(1 + named)
          for (const [i, a] of plates.entries()) {
            for (const b of plates.slice(i + 1)) {
              const isOver = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 0.5 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 0.5
              expect(isOver ? `${status}, ${kinds.join('+')}: "${a.text}" and "${b.text}" at ${s} s` : 'apart').toBe('apart')
            }
            // One item's name is whole on the picture all the way round.
            if (named === 1) expect(a.x >= 0 && a.x + a.w <= SPECS.web.w && a.y >= 0 && a.y + a.h <= SPECS.web.h ? 'on it' : `${status}: "${a.text}" is off the picture at ${s} s`).toBe('on it')
          }
        }
      }
    }
  })
}
