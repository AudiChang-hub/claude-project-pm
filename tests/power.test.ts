// T-181: which way the charge goes (hooks/power.ts trendOf), and what the board says of it. Pure; made-up figures.
import { expect, test } from 'claude-code/testing'

import { conditionOf, trendWords } from '../hooks/condition'
import { setLang } from '../hooks/messages'
import { NO_METER } from '../hooks/meter'
import { holdAfter, isBatteryLow, readingOf, trendOf } from '../hooks/power'
import type { Charge } from '../hooks/power'
import type { Meter } from '../types'

const NOW = Date.UTC(2026, 11, 1, 12)
const MINUTE = 60_000
/** Readings by the minute they were taken at; `isPluggedIn` for all of them. */
const at = (list: readonly (readonly [number, number])[], isPluggedIn: boolean | null = true): Charge[] => list.map(([minute, percent]) => ({ at: NOW + minute * MINUTE, percent, isPluggedIn }))
const trend = (list: Charge[]) => trendOf(list.slice(0, -1), list.at(-1)!)
const kind = (list: Charge[]) => trend(list)?.kind ?? null
const line = (from: number, perMinute: number, minutes: number, apart = 4) => Array.from({ length: Math.floor(minutes / apart) + 1 }, (_, i) => [i * apart, Math.round(from + i * apart * perMinute)] as const)

test('plugged in and falling as it was measured, 77% to 68% in 32 minutes, is a fall, whatever the driver says (T-181)', () => {
  expect(trend(at(line(77, -9 / 32, 32)))).toEqual({ kind: 'falling', change: -9, minutes: 32 })
  // Known soon after it began, and not before ten minutes.
  expect(kind(at([[0, 77], [4, 76], [8, 75]]))).toBe(null)
  expect(kind(at([[0, 77], [4, 76], [8, 75], [12, 74]]))).toBe('falling')
})

test('rising and steady are told apart; steady takes half an hour to know (T-181)', () => {
  expect(trend(at(line(48, 0.5, 30, 5)))).toEqual({ kind: 'rising', change: 15, minutes: 30 })
  expect(trend(at(line(48, 0, 30, 5)))).toEqual({ kind: 'steady', change: 0, minutes: 30 })
  expect(kind(at(line(48, 0, 25, 5)))).toBe(null)
  expect(kind(at([[0, 48], [10, 47], [20, 48], [30, 49]]))).toBe('steady')
})

test('one reading says nothing, nor do two: either may be the bad one (T-181)', () => {
  expect(kind(at([[0, 60]]))).toBe(null)
  expect(kind(at([[0, 60], [20, 50]]))).toBe(null)
})

test('one bad reading neither makes a trend nor takes one away, wherever it is (T-181)', () => {
  const steady = line(60, 0, 32)
  const falling = line(70, -9 / 32, 32)
  for (const bad of [0, 5, 45, 56, 100])
    for (let i = 0; i < steady.length; i++) {
      const spoil = (list: readonly (readonly [number, number])[]) => at(list.map(([minute, percent], j) => [minute, i === j ? bad : percent] as const))
      expect([null, 'steady']).toContain(kind(spoil(steady)))
      // The last one is the reading of now: that alone may leave it open until the next.
      if (i < falling.length - 1) expect(kind(spoil(falling))).toBe('falling')
      else expect(kind(spoil(falling))).not.toBe('steady')
    }
  // The reading after it has the trend back.
  expect(kind(at([...falling, [36, 0], [40, 58]]))).toBe('falling')
})

test('a fall that has turned round is one no more (T-181)', () => {
  expect(kind(at([[0, 60], [4, 57], [8, 54], [12, 50], [16, 52], [20, 55]]))).not.toBe('falling')
  expect(kind(at([[0, 50], [4, 53], [8, 56], [12, 60], [16, 58], [20, 55]]))).not.toBe('rising')
})

test('the computer slept: what it lost meanwhile is no fall of now, and the trend begins anew (T-181)', () => {
  const before = line(80, -0.3, 20)
  expect(kind(at([...before, [8 * 60, 55]]))).toBe(null)
  expect(trend(at([...before, [480, 55], [484, 54], [488, 53], [492, 52]]))).toEqual({ kind: 'falling', change: -3, minutes: 12 })
  // The board closed: a reading as each of the PM's turns ends is enough.
  expect(trend(at([[0, 70], [25, 63], [60, 52]]))).toEqual({ kind: 'falling', change: -18, minutes: 60 })
})

test('what was lost on the battery alone says nothing of now that it is plugged in, and one wrong word on the plug breaks nothing (T-181)', () => {
  const off = at(line(70, -1, 20), false)
  expect(kind([...off, ...at([[22, 48]])])).toBe(null)
  expect(kind([...off, ...at([[24, 48], [28, 50]])])).toBe(null)
  const list = at(line(77, -9 / 32, 32))
  expect(kind(list.map((one, i) => (i === 4 ? { ...one, isPluggedIn: false } : one)))).toBe('falling')
  expect(kind(list.map((one, i) => (i === 4 || i === 5 ? { ...one, isPluggedIn: false } : one)))).toBe(null)
})

test('the clock set back: readings of a time still to come are left out (T-181)', () => {
  const list = at(line(77, -9 / 32, 32))
  expect(trendOf(list, { at: NOW - 60 * MINUTE, percent: 68, isPluggedIn: true })).toBe(null)
})

test('a hold begins below 50% off mains, or falling whatever the plug says, and lasts until 75% (T-181)', () => {
  for (const isPluggedIn of [true, false, null])
    for (const isFalling of [true, false]) {
      expect(holdAfter(false, { percent: 49, isPluggedIn }, isFalling)).toBe(isFalling || isPluggedIn === false)
      expect(holdAfter(false, { percent: 50, isPluggedIn }, isFalling)).toBe(false)
      expect(holdAfter(true, { percent: 74, isPluggedIn }, isFalling)).toBe(true)
      expect(holdAfter(true, { percent: 75, isPluggedIn }, isFalling)).toBe(false)
    }
  // The board warns of the same.
  const falling = { kind: 'falling', change: -9, minutes: 30 } as const
  expect(isBatteryLow({ percent: 49, isPluggedIn: true })).toBe(false)
  expect(isBatteryLow({ percent: 49, isPluggedIn: true }, falling)).toBe(true)
  expect(isBatteryLow({ percent: 50, isPluggedIn: true }, falling)).toBe(false)
})

for (const [system, says] of [
  ['windows', (percent: number) => `battery ${percent} 6\r\ncores 8\r\n`],
  ['macos', (percent: number) => `Now drawing from 'AC Power'\n -InternalBattery-0 (id=1)\t${percent}%; charging; 1:10 remaining present: true\ncores 8\n`],
  ['linux', (percent: number) => `supply|Mains|||1||\nsupply|Battery|||${percent}|Charging\ncores 8\n`],
] as const)
  test(`${system} says that it charges, and the charge falls: it is a fall, and holds below 50% (T-181)`, () => {
    const list = [0, 5, 10, 15].map(minute => ({ at: NOW + minute * MINUTE, ...readingOf(system, says(Math.round(52 - minute / 3))).battery! }))
    expect(list.map(one => one.percent)).toEqual([52, 50, 49, 47])
    expect(list.every(one => one.isPluggedIn === true)).toBe(true)
    expect(kind(list)).toBe('falling')
    expect(holdAfter(false, list.at(-1)!, kind(list) === 'falling')).toBe(true)
  })

test('the trend in plain words, in both languages; not known, or not worth a word, nothing (T-181)', () => {
  const words = (percent: number, isPluggedIn: boolean | null, change: number | null, minutes = 30) =>
    trendWords({ percent, isPluggedIn }, change === null ? null : { kind: change <= -3 ? 'falling' : change >= 3 ? 'rising' : 'steady', change, minutes })
  setLang('en')
  expect(words(68, true, -9)).toBe('Plugged in, but down 9% in 30 minutes')
  expect(words(68, false, -9)).toBe('Not plugged in, down 9% in 30 minutes')
  expect(words(68, null, -9)).toBe('Down 9% in 30 minutes')
  expect(words(68, true, 9)).toBe('Plugged in, up 9% in 30 minutes')
  expect(words(48, true, 0, 40)).toBe('Plugged in, but the charge has hardly changed in 40 minutes')
  // Full, or nearly, it has no need to rise.
  expect(words(97, true, 0)).toBe('')
  expect(words(68, true, null)).toBe('')
  setLang('zh-TW')
  expect(words(68, true, -9)).toBe('已接電源，但 30 分鐘掉了 9%')
})

test('the creature is short of stamina where the charge falls below 50% though it is plugged in (T-181)', () => {
  setLang('en')
  const noted = (trend: Meter['trend']): Meter => ({ ...NO_METER, battery: { percent: 45, isPluggedIn: true }, lookedAt: NOW, trend })
  expect(conditionOf(noted(null), NOW)!.cells[0]!.isLow).toBe(false)
  expect(conditionOf(noted({ kind: 'falling', change: -9, minutes: 30 }), NOW)!.cells[0]!.isLow).toBe(true)
  // Too old, it says nothing of now.
  expect(conditionOf(noted({ kind: 'falling', change: -9, minutes: 30 }), NOW + 31 * MINUTE)).toBe(null)
})
