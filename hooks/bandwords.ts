// What the PM's band says beside its creature (T-179), in words anyone can read: how much is under way and waits for the
// person, the one thing that most needs a look, and, once it is opened, how the creature has grown and how it is.
// Pure: band.tsx draws it; the figures are the board's own (boardmodel.ts, workpage.tsx) and the creature's (organism.ts).

import { FOOD_LOW, HOT_AT, limitsStill, meterNow } from './condition'
import type { Condition } from './condition'
import type { CosmosInput } from './galaxy'
import type { Meter } from '../types'
import { t } from './messages'
import type { MessageKey } from './messages'
import { fmtK, genomeOf, moodOf, mutationOf, needOf, nextOf, stageName, traitsOf, vitalsOf } from './organism'
import type { Growth } from './organism'
import { isBatteryLow } from './power'
import { isHeldBack, isUnderWay, needRank } from './progress'

/** Words with the theme color they are in; none for the plain one. */
export type Said = { text: string; color?: string }
/** `lead` is the first line, in pieces; `title` and `what` the second: what it is about, cut where there is no room, and what of it, never cut. */
export type BandLines = { lead: Said[]; title: string; what: Said }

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

/** The two lines. `asks` is what the board's 要你處理 holds, by its rows' keys and titles. */
export function bandLines(items: CosmosInput['items'], asks: readonly { key: string; title: string }[], condition: Condition | null, usage: Meter, now: number): BandLines {
  const waits = asks.filter(one => one.key !== 'power:held')
  const doing = items.filter(one => one.progress && isUnderWay(one.progress.step)).length
  const waiting: Said[] = waits.length ? [{ text: t('band.joiner') }, { text: t('band.waiting', { n: waits.length }), color: 'warning' }] : []
  const { battery, trend } = meterNow(usage, now)
  if (condition?.sleep) return { lead: [{ text: t('band.asleep'), color: 'warning' }, ...waiting], title: '', what: { text: battery ? t('band.asleepUntil', { percent: battery.percent }) : condition.sleep.short } }

  const lead: Said[] = [{ text: doing ? t('band.doing', { n: doing }) : t('band.idle') }, ...waiting]
  const about = (title: string, step: string, color: string): BandLines => ({ lead, title, what: { text: t('band.of', { what: t(`work.step.${step}` as MessageKey) }), color } })
  const asking = items.find(one => one.progress?.step === 'asking')
  if (asking) return about(asking.title, 'asking', 'warning')
  const reply = waits.find(one => one.key.startsWith('ask:') && one.key !== 'ask:setup')
  if (reply) return { lead, title: reply.title, what: { text: '' } }

  if (battery && isBatteryLow(battery, trend)) return { lead, title: '', what: { text: t('band.batteryLow', { percent: battery.percent }), color: 'warning' } }
  const quota = limitsStill(usage, now).find(one => one.kind === 'five_hour')
  const left = quota ? Math.max(0, Math.min(100, 100 - quota.percent)) : 100
  if (left <= FOOD_LOW) return { lead, title: '', what: { text: left ? t('band.foodLow', { percent: left }) : t('band.foodOut'), color: 'warning' } }
  const cpu = meterNow(usage, now).cpu
  if (cpu !== null && cpu >= HOT_AT) return { lead, title: '', what: { text: t('band.hot', { percent: Math.round(cpu) }), color: 'warning' } }
  if (waits[0]) return { lead, title: waits[0].title, what: { text: '' } }

  const held = [...items].filter(one => one.progress && isHeldBack(one.progress.step)).sort((a, b) => needRank(a.progress!.step) - needRank(b.progress!.step))[0]
  if (held) return about(held.title, held.progress!.step, 'error')

  return { lead, title: '', what: { text: t('band.nothing'), color: 'success' } }
}

/** How the creature has grown and how it is, a name and its words a row: what the big one is opened for. */
export function bodyRows(input: CosmosInput, growth: Growth, key: string, condition: Condition | null): (Said & { key: string; name: string })[] {
  const next = nextOf(growth.X)
  const [mood, n] = moodOf(vitalsOf(input))
  const cells = condition?.cells ?? []
  const colors = { sick: 'error', restless: 'warning', thriving: 'success', sleepy: undefined }

  return [
    { key: 'growth', name: t('band.growth'), text: t('band.grows', { stage: stageName(growth.stage, true), k: fmtK(growth.K), need: needOf(next.X - growth.X), next: stageName(next.stage, true) }) },
    { key: 'mutation', name: t('band.mutation'), text: mutationOf(growth, traitsOf(growth, genomeOf(key))) },
    { key: 'mood', name: t('band.mood'), text: t(`band.mood.${mood}` as MessageKey, { n }), color: colors[mood] },
    ...cells.map(one => ({ key: one.key, name: one.name, text: t(`band.${one.key}` as MessageKey, { value: one.value, detail: one.details[0]! }), color: one.isLow ? 'warning' : undefined })),
    { key: 'age', name: t('band.age'), text: t('band.ageIs', { d: growth.A, r: growth.R }) },
  ]
}
