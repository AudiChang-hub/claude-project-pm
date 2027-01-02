// The creature's body (T-160): what the band over the prompt says of the computer and the quota, for someone who knows
// neither. Its stamina is the battery, its food what is left of the 5-hour quota, its heat the processor Claude uses; and
// while power-saving mode holds new work, it sleeps. Pure: the figures are the board's own (meter.ts reads them), and
// organism.ts and view.tsx draw what is said here.

import type { Meter } from '../types'
import { t } from './messages'
import type { MessageKey } from './messages'
import { HOLD_BELOW, RESUME_AT, isBatteryLow, isRecent } from './power'
import type { Battery, Trend } from './power'

/** Food is short from this much of the 5-hour quota left on (percent). */
export const FOOD_LOW = 20
/** It runs hot from this share of the whole processor on: Claude alone keeps half the computer busy. */
export const HOT_AT = 50

/** One figure of its body. `details` say it in words, the fullest first, for the room there is; `fill` is its bar, 0 to 100. */
export type BodyCell = { key: 'energy' | 'food' | 'heat'; name: string; value: string; fill: number; isLow: boolean; details: string[] }
/** What the band says of its body: the figures there are, and why it sleeps (null: awake). */
export type Condition = { cells: BodyCell[]; sleep: { text: string; short: string } | null }

/**
 * The figures that still say something of now, for the board and the band alike: what the last look at the computer said
 * a while ago (a board opened again) does not, and holds nothing.
 */
export const meterNow = (noted: Meter, now: number): Meter => (isRecent(noted.lookedAt, now) ? noted : { ...noted, battery: null, trend: null, cpu: null, isHeld: false })

/** The quota windows the band may still speak of: read a while ago, or started over since, one says nothing of now. */
export const limitsStill = (noted: Meter, now: number): Meter['limits'] =>
  isRecent(noted.limitsAt, now) ? noted.limits.filter(one => one.resetsAt === null || one.resetsAt > now) : []

/** The quota that is used up and so holds all work now: the week's before the 5 hours', for it holds longer; null while there is some of both. */
export function quotaOutNow(noted: Meter, now: number): Meter['limits'][number] | null {
  const out = limitsStill(noted, now).filter(one => one.percent >= 100)

  return out.find(one => one.kind === 'seven_day') ?? out.find(one => one.kind === 'five_hour') ?? null
}

/** A time of day by this computer's clock: 14:30. */
export function clockTime(at: number): string {
  const when = new Date(at)

  return `${String(when.getHours()).padStart(2, '0')}:${String(when.getMinutes()).padStart(2, '0')}`
}

/** Which way the charge goes, in words with how the computer is powered (T-181); '' where it is not known, or steady with no need to rise. */
export function trendWords({ percent, isPluggedIn }: Battery, trend: Trend | null | undefined): string {
  if (!trend || (trend.kind === 'steady' && (!isPluggedIn || percent >= RESUME_AT))) return ''
  const way = trend.kind === 'falling' ? 'Down' : trend.kind === 'rising' ? 'Up' : 'Steady'
  const plug = way === 'Steady' || isPluggedIn ? 'plugged' : isPluggedIn === null ? 'any' : 'off'

  return t(`trend.${plug}${way}` as MessageKey, { n: Math.abs(trend.change), minutes: trend.minutes })
}

/**
 * What the board says of a hold under its heading: until when, and what the person can do. A charge that does not rise
 * though plugged in may never end it: that is said too. `isTrendSaid`: which way the charge goes is written beside it.
 */
export function heldWords({ battery, trend, passedAt }: Meter, isTrendSaid = false): string {
  if (passedAt !== null) return t('power.passing')
  if (!battery?.isPluggedIn || !trend) return t('power.heldText')
  if (trend.kind === 'steady') return `${t('power.heldText')} ${t('power.stuck', { percent: battery.percent })}`

  return trend.kind === 'falling' && !isTrendSaid ? t('power.heldFalling', { trend: trendWords(battery, trend) }) : t('power.heldText')
}

const both = (a: string, b: string) => t('body.and', { a, b })
const pick = (list: (string | false)[]): string[] => list.filter(one => one !== false)

/** What the band says of its body now; null where nothing can be read, and the band is as it always was. */
export function conditionOf(noted: Meter, now: number): Condition | null {
  const { battery, trend, cpu, isHeld, passedAt } = meterNow(noted, now)
  const cells: BodyCell[] = []
  if (battery) {
    const isLow = isBatteryLow(battery, trend)
    const what = t(isLow ? 'body.batteryLow' : 'body.battery')
    const plug = battery.isPluggedIn === null ? null : t(battery.isPluggedIn ? 'usage.pluggedIn' : 'usage.onBattery')
    cells.push({
      key: 'energy',
      name: t('body.energy'),
      value: `${battery.percent}%`,
      fill: battery.percent,
      isLow,
      details: pick([plug === null ? what : both(what, plug), isLow ? plug !== null && both(t('body.low'), plug) : plug ?? false, isLow && t('body.low')]),
    })
  }
  const quota = limitsStill(noted, now).find(one => one.kind === 'five_hour')
  if (quota) {
    const left = Math.max(0, Math.min(100, 100 - quota.percent))
    const isLow = left <= FOOD_LOW
    const what = t(!isLow ? 'body.quota' : left ? 'body.quotaLow' : 'body.quotaOut')
    const word = t(left ? 'body.nearlyOut' : 'body.usedUp')
    const refill = quota.resetsAt === null ? null : t('body.refill', { time: clockTime(quota.resetsAt) })
    cells.push({
      key: 'food',
      name: t('body.food'),
      value: t('body.left', { percent: left }),
      fill: left,
      isLow,
      details: pick([refill === null ? what : both(what, refill), isLow ? refill !== null && both(word, refill) : refill ?? false, isLow && word]),
    })
  }
  if (cpu !== null) {
    const isLow = cpu >= HOT_AT
    // Measured between two looks, it is never known to be 0.
    const percent = cpu < 0.5 ? '<1' : String(Math.round(cpu))
    cells.push({ key: 'heat', name: t('body.heat'), value: t(isLow ? 'body.hot' : 'body.normal'), fill: cpu, isLow, details: [t('body.cpu', { percent }), t('body.cpuShort', { percent })] })
  }
  // It sleeps as long as new work is held; the person's pass wakes it until the next piece of work has taken it.
  const isAsleep = isHeld && passedAt === null
  const isStill = !!battery && battery.percent >= HOLD_BELOW
  const sleep = isAsleep ? { text: t(isStill ? 'body.sleepStill' : 'body.sleep'), short: t(isStill ? 'body.sleepStillShort' : 'body.sleepShort') } : null

  return cells.length || sleep ? { cells, sleep } : null
}

/** The same in one sentence each, for those who hear the band. */
export function conditionAlt({ cells, sleep }: Condition): string {
  const list = cells.map(one => t('body.said', { name: one.name, value: one.value, detail: one.details[0]! }))

  return (list.length ? t('body.alt', { list: list.join(t('body.joiner')) }) : '') + (sleep ? ` ${sleep.text}` : '')
}
