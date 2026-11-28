import { expect, test } from 'claude-code/testing'

import { coreSvg, diamondSvg, isMoving, markSvg } from '../hooks/scifi'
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
