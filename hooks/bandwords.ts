// What the PM's band says beside its creature (T-179), in words anyone can read: how much is under way and waits for the
// person, the one thing that most needs a look, and, once it is opened, how the creature has grown and how it is.
// Pure: band.tsx draws it; the figures are the board's own (boardmodel.ts, workpage.tsx) and the creature's (organism.ts).

import { FOOD_LOW, HOT_AT, clockTime, limitsStill, meterNow, quotaOutNow } from './condition'
import type { Condition } from './condition'
import type { CosmosInput } from './galaxy'
import type { Meter } from '../types'
import { t } from './messages'
import type { MessageKey } from './messages'
import { fmtK, genomeOf, moodOf, mutationOf, needOf, nextOf, stageName, traitsOf, vitalsOf } from './organism'
import type { Growth } from './organism'
import { isBatteryLow } from './power'
import { isHeldBack, isUnderWay, needRank } from './progress'
import { isSameId } from './qa'
import { minutesText, workText } from './whodoes'
import type { Hands } from './whodoes'

/** Words with the theme color they are in; none for the plain one. */
export type Said = { text: string; color?: string }
/** One line: what it is about, cut where there is no room, and what of it, never cut. */
type Line = { title: string; what: Said }
/**
 * `lead` is the first line, in pieces; `title` and `what` the last: the one thing to look at. Between them `doing`, the
 * newest work that goes on (T-286), if any. `more`: nobody does the open work, so the PM can be asked to (`continue`),
 * or was (`asked`).
 */
export type BandLines = Line & { lead: Said[]; doing: Line | null; more: 'continue' | 'asked' | null }

/** How many cells `text` takes, a wide character two. */
export const cellsOf = (text: string) => [...text].reduce((sum, one) => sum + widthOf(one), 0)
const widthOf = (one: string) => (/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|[\ud800-\udbff]/.test(one) ? 2 : 1)

/** `text` in at most `max` cells, a wide character being two; what is cut ends in "…". */
export function clipCells(text: string, max: number): string {
  const all = [...text]
  if (cellsOf(text) <= max) return text
  let kept = ''
  let left = max - 1
  for (const one of all) {
    left -= widthOf(one)
    if (left < 0) break
    kept += one
  }

  return `${kept.trimEnd()}…`
}

/** Whether a row of the board's 要你處理 is a question to the person; a new version, or the setup, holds no work up. */
const isReply = (one: { key: string }) => one.key.startsWith('ask:') && one.key !== 'ask:setup'

/** The quota that is used up, in words, with when it starts over where that is known; null while there is some. */
function outText(usage: Meter, now: number): string | null {
  const one = quotaOutNow(usage, now)
  if (!one) return null
  const isWeek = one.kind === 'seven_day'
  if (one.resetsAt === null) return t(isWeek ? 'band.weekOut' : 'band.foodOut')
  const day = new Date(one.resetsAt)

  return isWeek ? t('band.weekOutUntil', { time: `${day.getMonth() + 1}/${day.getDate()} ${clockTime(one.resetsAt)}` }) : t('band.foodOutUntil', { time: clockTime(one.resetsAt) })
}

/**
 * What goes on, or why nothing does, as the first line opens (T-286); without `hands`, by how far the items are.
 * `idle` are the open items that do not wait for the person.
 */
function leadOf(items: CosmosInput['items'], idle: CosmosInput['items'], isAsking: boolean, hands: Hands | null): { text: string; more: BandLines['more'] } {
  const said = (text: string, more: BandLines['more'] = null) => ({ text, more })
  const doing = hands ? hands.count : items.filter(one => one.progress && isUnderWay(one.progress.step)).length
  if (doing) return said(t('band.doing', { n: doing }))
  if (!hands) return said(t('band.idle'))
  if (hands.pm === 'now') return said(t('band.pm'))
  if (!items.length) return said(t('band.idle'))
  if (hands.isCi) return said(t('band.ci'))
  if ((isAsking && !idle.length) || hands.isOut || hands.isUnsure) return said(t('band.idle'))
  // Between two turns: what comes next is on its way, and "nobody" would only flash.
  if (hands.pm === 'just' && !hands.isAsked) return said(t('band.pm'))

  return said(t('band.stalled', { n: idle.length }), hands.isAsked ? 'asked' : 'continue')
}

/** The lines. `asks` is what the board's 要你處理 holds, by its rows' keys and titles; `hands` who is at work now (whodoes.ts). */
export function bandLines(items: CosmosInput['items'], asks: readonly { key: string; title: string }[], condition: Condition | null, usage: Meter, now: number, hands: Hands | null = null): BandLines {
  const waits = asks.filter(one => one.key !== 'power:held')
  const waiting: Said[] = waits.length ? [{ text: t('band.joiner') }, { text: t('band.waiting', { n: waits.length }), color: 'warning' }] : []
  const { battery, trend } = meterNow(usage, now)
  const time = hands?.latest ? minutesText(hands.latest.since, now) : ''
  const doing: Line | null = hands?.latest ? { title: workText(hands.latest), what: { text: time && t('band.for', { time }) } } : null
  if (condition?.sleep) return { lead: [{ text: t('band.asleep'), color: 'warning' }, ...waiting], doing, more: null, title: '', what: { text: battery ? t('band.asleepUntil', { percent: battery.percent }) : condition.sleep.short } }

  const asking = items.find(one => one.progress?.step === 'asking')
  const idle = items.filter(one => one.progress?.step !== 'asking' && !waits.some(w => isReply(w) && isSameId(w.key, `ask:${one.owner}`)))
  const first = leadOf(items, idle, !!asking || waits.some(isReply), hands)
  const lead: Said[] = [{ text: first.text }, ...waiting]
  const say = (title: string, what: Said): BandLines => ({ lead, doing, more: first.more, title, what })
  const about = (title: string, step: string, color: string) => say(title, { text: t('band.of', { what: t(`work.step.${step}` as MessageKey) }), color })
  // The line about what waits stays, so that the PM was asked is said above it.
  const beside = (lines: BandLines): BandLines => (first.more === 'asked' && !doing ? { ...lines, doing: { title: '', what: { text: t('band.continued') } } } : lines)
  if (asking) return beside(about(asking.title, 'asking', 'warning'))
  const reply = waits.find(isReply)
  if (reply) return beside(say(reply.title, { text: '' }))

  const out = outText(usage, now) ?? hands?.limitText
  if (out) return say('', { text: out, color: 'warning' })
  if (battery && isBatteryLow(battery, trend)) return say('', { text: t('band.batteryLow', { percent: battery.percent }), color: 'warning' })
  const quota = limitsStill(usage, now).find(one => one.kind === 'five_hour')
  const left = quota ? Math.max(0, Math.min(100, 100 - quota.percent)) : 100
  if (left <= FOOD_LOW) return say('', { text: t('band.foodLow', { percent: left }), color: 'warning' })
  const cpu = meterNow(usage, now).cpu
  if (cpu !== null && cpu >= HOT_AT) return say('', { text: t('band.hot', { percent: Math.round(cpu) }), color: 'warning' })
  if (waits[0]) return say(waits[0].title, { text: '' })

  const held = [...items].filter(one => one.progress && isHeldBack(one.progress.step)).sort((a, b) => needRank(a.progress!.step) - needRank(b.progress!.step))[0]
  // What is being redone is not said to have failed in the same breath.
  if (held && !(hands?.latest?.kind === 'redo' && hands.latest.codes.includes(held.code))) return about(held.title, held.progress!.step, 'error')

  // That nothing needs the person is said only where nothing better is: not under what goes on, nor over work nobody does.
  if (first.more === 'asked') return say('', { text: t('band.continued') })

  return say('', doing || first.more ? { text: '' } : { text: t('band.nothing'), color: 'success' })
}

/** How the creature has grown and how it is, a name and its words a row: what the big one is opened for. */
export function bodyRows(input: CosmosInput, growth: Growth, key: string, condition: Condition | null, isAwake = false): (Said & { key: string; name: string })[] {
  const next = nextOf(growth.X)
  const [mood, n] = moodOf(vitalsOf(input), isAwake)
  const cells = condition?.cells ?? []
  const colors = { sick: 'error', restless: 'warning', thriving: 'success', sleepy: undefined, awake: undefined }

  return [
    { key: 'growth', name: t('band.growth'), text: t('band.grows', { stage: stageName(growth.stage, true), k: fmtK(growth.K), need: needOf(next.X - growth.X), next: stageName(next.stage, true) }) },
    { key: 'mutation', name: t('band.mutation'), text: mutationOf(growth, traitsOf(growth, genomeOf(key))) },
    { key: 'mood', name: t('band.mood'), text: t(`band.mood.${mood}` as MessageKey, { n }), color: colors[mood] },
    ...cells.map(one => ({ key: one.key, name: one.name, text: t(`band.${one.key}` as MessageKey, { value: one.value, detail: one.details[0]! }), color: one.isLow ? 'warning' : undefined })),
    { key: 'age', name: t('band.age'), text: t('band.ageIs', { d: growth.A, r: growth.R }) },
  ]
}
