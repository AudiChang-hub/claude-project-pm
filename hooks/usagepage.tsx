// The board's second page (T-179): the account's quota, this computer, and where the project's last 7 days went (T-159).
// What it says is read by meter.ts; here it is only drawn, the same way as a work item: a name, a figure and a bar.

import type { Meter } from '../types'
import { itemCode } from './sessions'
import { t } from './messages'
import { HOLD_BELOW, isBatteryLow } from './power'
import { clockTime, heldWords, trendWords } from './condition'
import type { PaneModel } from './boardmodel'
import { FILL } from './paneparts'
import type { Look, Parts } from './paneparts'

/** When a quota window resets: the time within a day, else the day of the week; both by this computer's clock. */
export function resetWords(at: number, now: number): string {
  if (at - now >= 24 * 3_600_000) return t('usage.resetsOn', { day: t('usage.days').split(' ')[new Date(at).getDay()]! })

  return t('usage.resetsAt', { time: clockTime(at) })
}

/** Why the largest is the largest, in words: only what the records prove (usage.ts whyLargest). */
function whyWords(why: NonNullable<Meter['why']>): string {
  const params = { n: why.fails, percent: why.reread }

  return t(why.fails && why.reread ? 'usage.whyBoth' : why.fails ? 'usage.whyFails' : 'usage.whyReread', params)
}

export function usagePage(parts: Parts, model: PaneModel, isPm: boolean, usage: Meter, now: number) {
  const { Box, Text, bar, heading } = parts
  const { isAll, pmFile } = model

  const note = (key: string, text: string) => (
    <Text key={key} size="footnote" dimColor wrap="wrap">
      {text}
    </Text>
  )
  /** One figure: what it is, what there is to say of it, its percent, and its bar below. One `isMeasured` between two looks is never known to be 0. */
  const level = (key: string, label: string, percent: number, fill: Look, detail: string, isMeasured = false) => (
    <Box key={key} flexDirection="column" rowGap="xs" paddingY="xs">
      <Box flexDirection="row" justifyContent="space-between" alignItems="center" columnGap="sm">
        <Box flexGrow={1} flexShrink={1}>
          <Text wrap="truncate-end">
            {label}
            {detail ? <Text size="caption" dimColor>{`　${detail}`}</Text> : null}
          </Text>
        </Box>
        <Box flexShrink={0}>
          <Text weight="semibold" tabular color={fill === FILL.low ? 'warning' : undefined}>
            {isMeasured && percent < 0.5 ? '<1%' : `${Math.round(percent)}%`}
          </Text>
        </Box>
      </Box>
      {bar(`${key}:bar`, percent, fill)}
    </Box>
  )

  const { limits, battery, trend, cpu } = usage
  const isLow = !!battery && isBatteryLow(battery, trend)
  /** Which way the charge goes says how the computer is powered as well. */
  const going = battery ? trendWords(battery, trend) : ''
  /** The account's quota and this computer: only the figures there are. */
  const levels = () => (
    <Box key="usage" flexDirection="column" rowGap="xs">
      {heading('h:usage', t('usage.now'))}
      {limits.length === 0 && !battery && cpu === null && note('usage:none', t('usage.none'))}
      {limits.map(one => level(`usage:${one.kind}`, t(`usage.${one.kind}`), one.percent, FILL.quota, one.resetsAt === null ? '' : resetWords(one.resetsAt, now)))}
      {battery && level('usage:battery', t('usage.battery'), battery.percent, isLow ? FILL.low : FILL.good, going || battery.isPluggedIn === null ? '' : t(battery.isPluggedIn ? 'usage.pluggedIn' : 'usage.onBattery'))}
      {going && note('usage:trend', going)}
      {cpu !== null && level('usage:cpu', t('usage.cpu'), cpu, FILL.good, t('usage.byClaude'), true)}
      {usage.isHeld && (
        <Box key="usage:held" flexDirection="column" rowGap="xs" borderStyle="round" borderColor="warning" paddingX="sm" paddingY="xs" marginTop="sm">
          <Text weight="semibold" color="warning" wrap="wrap">
            {t(battery && battery.percent >= HOLD_BELOW ? 'power.heldStill' : 'power.heldTitle')}
          </Text>
          <Text size="footnote" wrap="wrap">
            {heldWords(usage, true)}
          </Text>
        </Box>
      )}
    </Box>
  )

  /** Where the project's last 7 days went, the most first: an estimate, and said so. */
  const shares = () => {
    if (isAll) return note('shares:project', t('usage.onlyProject'))
    if (!usage.rows.length && !usage.isReading) return null
    const nameOf = (one: Meter['rows'][number]) => (one.kind === 'item' ? (pmFile?.ledger.find(item => item.id === one.id)?.text ?? '') : t(one.kind === 'pm' ? 'usage.pm' : 'usage.other'))
    const codeOf = (one: { kind: string; id?: number }) => (one.id !== undefined ? itemCode(one.id) : one.kind === 'pm' ? 'PM' : '')
    const largest = usage.why && usage.rows.find(one => one.kind === usage.why!.kind && one.id === usage.why!.id)

    return (
      <Box key="shares" flexDirection="column" rowGap="xs">
        {heading('h:shares', t('usage.where'), t('usage.estimate'))}
        {usage.rows.length === 0 && note('shares:reading', t('usage.reading'))}
        {usage.rows.map(one => level(`share:${one.kind}:${one.id ?? ''}`, nameOf(one) || codeOf(one), one.percent, one.kind === 'item' ? FILL.item : FILL.rest, ''))}
        {usage.why && (
          <Box key="shares:why" flexDirection="column" marginTop="sm">
            <Text size="footnote" weight="semibold" wrap="wrap">
              {t('usage.why', { name: (largest && nameOf(largest)) || codeOf(usage.why) })}
            </Text>
            <Text size="footnote" dimColor wrap="wrap">
              {whyWords(usage.why)}
            </Text>
          </Box>
        )}
      </Box>
    )
  }

  return isPm ? [levels(), shares()] : [note('usage:only-pm', t('usage.onlyPm'))]
}
