import { expect, test } from 'claude-code/testing'

import { FACE, FACE_INK, RUNES, combSvg, coreSvg, diamondSvg, isMoving, markSvg, runeSvg, sweepSvg } from '../hooks/scifi'
import type { RuneKind } from '../hooks/scifi'
import { STATUS } from '../hooks/sessions'
import type { Status } from '../hooks/sessions'

const STATUSES: Status[] = ['running', 'asking', 'failed', 'limit', 'open', 'unreleased', 'ci', 'waiting', 'done', 'stale']
const REDUCE = '@media (prefers-reduced-motion: reduce){*{animation:none!important}}'

test('each moving status has a mark of its own, which the system\'s reduce motion stills (T-58)', () => {
  const marks = STATUSES.map(status => markSvg('#22c55e', status))
  for (const [i, status] of STATUSES.entries()) {
    const svg = marks[i]!
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true)
    if (isMoving(status)) {
      expect(svg).toContain('animation:')
      expect(svg).toContain(REDUCE)
    } else expect(svg).not.toContain('animation')
  }
  // The moving ones differ from each other: the motion tells the status, not only the hue.
  const moving = STATUSES.filter(isMoving).map(status => markSvg('#22c55e', status).replace(/<style>.*<\/style>/, ''))
  expect(new Set(moving).size).toBe(moving.length)
  expect(diamondSvg('#22c55e', true)).toContain(REDUCE)
  expect(diamondSvg('#22c55e', false)).not.toContain('animation')
})

test('the core draws every session and agent within the Svg bounds, stills for reduce motion, and takes only hues from the board (T-58)', () => {
  const nodes = STATUSES.map(status => ({ status, hex: '#3b82f6' }))
  const many = coreSvg(0.55, [...nodes, ...nodes], Array.from({ length: 12 }, (_, i) => ({ hex: '#22c55e', isRunning: i % 2 === 0 })))
  expect(many.length).toBeLessThan(131072)
  expect(many).toContain(REDUCE)
  expect(many).toContain('>PM</text>')
  // Drawn on its own, it fills the box the pane gives it, scaled by its viewBox, so a narrow pane shows it whole (T-58 QA).
  expect(many).toMatch(/^<svg [^>]*viewBox="0 0 340 132"/)
  expect(many).toContain('svg:root{width:100%;height:100%}')
  // At most 12 nodes and 8 agents are drawn, however many there are.
  expect(many.match(/stroke-dasharray="5 400"/g)?.length ?? 0).toBeLessThan(13)
  expect(many.match(/rotate\(45 /g)?.length ?? 0).toBe(8)
  // A value that is not a #hex never reaches the markup.
  const hostile = coreSvg(null, [{ status: 'running', hex: '"/><script>alert(1)</script>' }], [{ hex: 'red" onload="x', isRunning: false }])
  expect(hostile).not.toContain('<script')
  expect(hostile).not.toContain('onload')
  expect(markSvg('"/><image href="x"/>', 'asking')).not.toContain('<image')
  // No progress: no arc.
  expect(hostile).toContain('stroke-dasharray="0 ')
})

// ── T-63: the xeno console ──

const luminance = (hex: string) => {
  const v = hex.replace('#', '')
  const full = v.length === 3 ? [...v].map(c => c + c).join('') : v.slice(0, 6)
  const [r, g, b] = [0, 2, 4].map(i => parseInt(full.slice(i, i + 2), 16) / 255).map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi! + 0.05) / (lo! + 0.05)
}

test('every status has a rune of its own, its shape telling it apart without color, still for reduce motion (T-63)', () => {
  const kinds = Object.keys(RUNES) as RuneKind[]
  expect([...kinds].sort()).toEqual([...STATUSES, 'qa'].sort())
  // The strokes differ from one rune to the next: the shape alone tells the status.
  const shapes = kinds.map(kind => JSON.stringify([RUNES[kind].base, RUNES[kind].move]))
  expect(new Set(shapes).size).toBe(kinds.length)
  for (const status of STATUSES) {
    const svg = runeSvg(status, STATUS[status].hex, isMoving(status))
    for (const d of [...RUNES[status].base, ...RUNES[status].move]) expect(svg).toContain(`d="${d.replace(/^\*/, '')}"`)
    // A moving status moves its rune, and the system's reduce motion stills it; a settled one is still.
    if (isMoving(status)) {
      expect(svg).toContain(REDUCE)
      expect(svg).toContain('animation:')
    } else expect(svg).not.toContain('animation')
    // The card's mark is that rune.
    expect(markSvg(STATUS[status].hex, status)).toBe(svg)
  }
  expect(runeSvg('qa', '"><script>x</script>', false)).not.toContain('<script')
})

test('the sweep ring: an arc per step, "done/total" in it, a hand only while it runs, stilled for reduce motion (T-63)', () => {
  const ring = sweepSvg(['completed', 'completed', 'completed', 'in_progress', 'pending', 'pending', 'pending'], STATUS.open.hex, { text: '3/7' }, false)
  expect(ring.match(/A16\.5 16\.5/g)?.length ?? 0).toBe(7)
  expect(ring).toContain('>3/7</text>')
  expect(ring).not.toContain('animation')
  const running = sweepSvg(['completed', 'in_progress'], STATUS.running.hex, { text: '1/2' }, true)
  expect(running).toContain('class="hand"')
  expect(running).toContain(REDUCE)
  // No plan: one track ring with the status's rune in it; an agent: its diamond.
  expect(sweepSvg([], STATUS.asking.hex, { rune: 'asking' }, false)).toContain(RUNES.asking.base[0]!)
  expect(sweepSvg(['completed'], STATUS.done.hex, 'agent', false)).toContain('rotate(45 22 22)')
  // Words never break out of the picture, and a hue that is not a #hex never reaches it.
  expect(sweepSvg([], '#22c55e', { text: '</text><script>x</script>' }, false)).not.toContain('<script')
  expect(sweepSvg([], 'red" onload="x', { text: '0/0' }, false)).not.toContain('onload')
  // Many steps still fit: one arc each.
  expect(sweepSvg(Array.from({ length: 40 }, () => 'pending' as const), '#22c55e', { text: '0/40' }, false).match(/A16\.5 16\.5/g)?.length ?? 0).toBe(40)
})

test('the honeycomb: three cells with the runes of what they count, a zero one dimmed (T-63)', () => {
  const comb = combSvg([
    { kind: 'running', hex: STATUS.running.hex, isLit: true },
    { kind: 'asking', hex: STATUS.asking.hex, isLit: false },
    { kind: 'open', hex: STATUS.open.hex, isLit: true },
  ])
  expect(comb).toMatch(/^<svg [^>]*viewBox="0 0 134 72"/)
  for (const kind of ['running', 'asking', 'open'] as const) expect(comb).toContain(`d="${RUNES[kind].base[0]!.replace(/^\*/, '')}"`)
  expect(comb.match(/opacity="\.6"/g)?.length ?? 0).toBe(1)
  expect(comb).not.toContain('animation')
})

test('the pane\'s new pictures read on the light and the dark theme: each hue 3:1 on its dark face, its words AA (T-63)', () => {
  // Every picture stands on a face of its own, so the theme behind it does not change what it is read on.
  for (const status of STATUSES) {
    const hex = STATUS[status].hex
    expect(contrast(hex, FACE)).toBeGreaterThanOrEqual(3)
    expect(runeSvg(status, hex, false)).toContain(`fill="${FACE}"`)
    expect(sweepSvg(['completed'], hex, { text: '1/1' }, false)).toContain(`fill="${FACE}"`)
  }
  expect(contrast(FACE_INK, FACE)).toBeGreaterThanOrEqual(4.5)
  expect(sweepSvg(['completed'], '#22c55e', { text: '1/1' }, false)).toContain(`fill="${FACE_INK}">1/1</text>`)
})
