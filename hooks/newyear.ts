// The turn of the year in the PM's band (T-210): which of its two days it is, how many work items the year saw done, and
// the line that says so. Pure: the time, and how a time reads on the wall, are given to it; band.tsx draws the line,
// party.ts the hat and the fireworks, newyearswitch.ts keeps the switch.

import { t } from './messages'

/** A moment as this computer's calendar has it: month and day from 1. */
export type Local = (at: number) => { year: number; month: number; day: number }
export const localDate: Local = at => {
  const when = new Date(at)

  return { year: when.getFullYear(), month: when.getMonth() + 1, day: when.getDate() }
}

/** `eve`: December 31; `first`: January 1. `year` is the one `now` lies in. */
export type NewYearDay = { day: 'eve' | 'first'; year: number }
/** Null on every other day. */
export function newYearDay(now: number, local: Local = localDate): NewYearDay | null {
  const { year, month, day } = local(now)
  if (month === 12 && day === 31) return { day: 'eve', year }

  return month === 1 && day === 1 ? { day: 'first', year } : null
}

export type DoneItem = { status: string; createdAt: number; updatedAt?: number; closedAt?: number }
/** How many items were done in `year`. One without a `closedAt` counts by its last change, as the creature's growth has it (organism.ts growthOf). */
export const doneIn = (ledger: readonly DoneItem[], year: number, local: Local = localDate): number =>
  ledger.filter(one => one.status === 'done' && local(one.closedAt ?? one.updatedAt ?? one.createdAt).year === year).length

/** The band's third line: '' for none, as on the eve of a year in which nothing was done. */
export function newYearLine({ day, year }: NewYearDay, ledger: readonly DoneItem[], local: Local = localDate): string {
  const n = doneIn(ledger, day === 'eve' ? year : year - 1, local)
  if (day === 'eve') return n ? t('newYear.eve', { n }) : ''

  return n ? t('newYear.first', { year, n }) : t('newYear.greeting', { year })
}
