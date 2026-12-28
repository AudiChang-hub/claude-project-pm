// The pieces the board's three pages are drawn from (T-179): a level bar, a line, a heading, a fold and a pressable row.
// Each reads in a pane of about 340 px, on a light one and a dark one, and has words where the surface draws no picture.

import type { ElementConstructor, EngineInterface, RenderInputOf, RenderSurface, SvgProps } from 'claude-code'

import { STATUS } from './sessions'
import type { ProgressStep } from './progress'
import { t } from './messages'

export type PaneInput = RenderInputOf<'Pane', RenderSurface>
/** What the pieces need of a site: its surface and its width. The band asks the board's own page what it holds. */
export type SiteInput = PaneInput | RenderInputOf<'AbovePrompt', RenderSurface>
/** A color twice: a theme key for words, and the same hue for a picture. */
export type Look = { color: string; hex: string }

/** A bar's fill: quota and progress blue, a work item violet, the PM and the rest gray. */
export const FILL = {
  quota: { color: 'suggestion', hex: STATUS.waiting.hex },
  item: { color: 'permission', hex: STATUS.ci.hex },
  rest: { color: 'inactive', hex: STATUS.done.hex },
  good: { color: 'success', hex: STATUS.running.hex },
  low: { color: 'warning', hex: STATUS.asking.hex },
} as const satisfies Record<string, Look>

/** How each step of a work item looks, in the hues of the session statuses that mean the same. */
export const STEP_LOOK: Record<ProgressStep, Look> = {
  unassigned: STATUS.done,
  assigned: STATUS.done,
  started: STATUS.running,
  committed: STATUS.running,
  waitingQa: STATUS.unreleased,
  qaPassed: STATUS.unreleased,
  qaSkipped: STATUS.unreleased,
  waitingCi: STATUS.ci,
  ciPassed: STATUS.unreleased,
  closed: STATUS.running,
  qaFailed: STATUS.failed,
  ciFailed: STATUS.failed,
  stopped: STATUS.failed,
  limit: STATUS.limit,
  asking: STATUS.asking,
}

/**
 * The desktop app counts a cell as its font's `1ch`, up to about 8.5 px, and takes a picture wider than its place down to
 * it: at 8.6 px a cell, one without a width of its own fills the row it is in.
 */
const CELL_AT_MOST = 8.6

/** A level bar, as wide as its row. Its track reads on a light pane and on a dark one. */
export function barSvg(percent: number, hex: string, cells: number): string {
  const width = Math.ceil(cells * CELL_AT_MOST)
  const filled = percent > 0 ? Math.max(6, Math.round((Math.min(100, percent) / 100) * width)) : 0

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="6" viewBox="0 0 ${width} 6" preserveAspectRatio="none"><rect width="${width}" height="6" rx="3" fill="#808080" fill-opacity=".28"/><rect width="${filled}" height="6" rx="3" fill="${hex}"/></svg>`
}

/** A switch as a picture: which way it stands is in its place and its color, and in the words of its button. */
const switchSvg = (isOn: boolean) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="36" height="20" viewBox="0 0 36 20"><rect width="36" height="20" rx="10" fill="${isOn ? '#1f8a55' : '#7a7a7a'}"/><circle cx="${isOn ? 26 : 10}" cy="10" r="7.5" fill="#ffffff"/></svg>`

export function partsOf($: EngineInterface, e: SiteInput) {
  const els = $.ui.resolve(e)
  const { Box, Text, Button } = els
  // The terminal's table may name an Svg it does not draw.
  const Svg = e.surface !== 'terminal' && 'Svg' in els ? (els as unknown as { Svg: ElementConstructor<SvgProps> }).Svg : null
  const columns = Math.max(24, e.props.bodyColumns)

  const svg = (key: string, source: string, alt: string, size: { width?: number; height?: number } = {}, isInteractive = false) =>
    Svg ? <Svg key={key} source={source} alt={alt} width={size.width} height={size.height} isInteractive={isInteractive || undefined} /> : null

  /** A level bar over the whole row, `cells` wide; its figure stands beside it in words. */
  const bar = (key: string, percent: number, fill: Look, cells = columns) => {
    const filled = Math.round((Math.min(100, percent) / 100) * cells)

    return (
      svg(key, barSvg(percent, fill.hex, cells), '', { height: 6 }) ?? (
        <Text key={key} wrap="truncate-end">
          <Text color={fill.color}>{'━'.repeat(filled)}</Text>
          <Text dimColor>{'─'.repeat(cells - filled)}</Text>
        </Text>
      )
    )
  }

  /** A thin line between two rows, as faint as a bar's track. */
  const line = (key: string, cells = columns) => {
    const width = Math.ceil(cells * CELL_AT_MOST)

    return (
      svg(key, `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="1" viewBox="0 0 ${width} 1" preserveAspectRatio="none"><rect width="${width}" height="1" fill="#808080" fill-opacity=".35"/></svg>`, '', { height: 1 }) ?? (
        <Text key={key} dimColor wrap="truncate-end">
          {'─'.repeat(cells)}
        </Text>
      )
    )
  }

  const heading = (key: string, title: string, meta = '', color?: string) => (
    <Box key={key} flexDirection="row" justifyContent="space-between" alignItems="center" columnGap="sm" marginTop="md">
      <Text weight="semibold" color={color} wrap="truncate-end">
        {title}
      </Text>
      {meta ? (
        <Text size="caption" dimColor tabular>
          {meta}
        </Text>
      ) : null}
    </Box>
  )

  /** What a person closed by default: its name, how many are in it, and what of them should be known while it is closed. */
  const fold = (key: string, title: string, notes: { text: string; color?: string }[], isOpen: boolean, onPress: () => unknown) => (
    <Button key={key} plain onPress={onPress}>
      <Box flexDirection="row" justifyContent="space-between" alignItems="flex-start" columnGap="sm" width={columns} paddingY="xs">
        <Box flexShrink={0}>
          <Text>{`${isOpen ? '▾' : '▸'} ${title}`}</Text>
        </Box>
        <Box flexShrink={1}>
          <Text size="caption" tabular wrap="wrap">
            {notes.map((note, i) => (
              <Text key={`${key}:${i}`} color={note.color} dimColor={!note.color}>
                {`${i ? t('items.joiner') : ''}${note.text}`}
              </Text>
            ))}
          </Text>
        </Box>
      </Box>
    </Button>
  )

  /** One line of a page: what it is, and at its right what it is at or what to press. */
  const setting = (key: string, label: string, right: unknown) => (
    <Box key={key} flexDirection="row" justifyContent="space-between" alignItems="center" columnGap="sm" paddingY="xs">
      <Box flexShrink={1}>
        <Text wrap="wrap">{label}</Text>
      </Box>
      <Box flexShrink={0}>{right as never}</Box>
    </Box>
  )

  /** A switch: a picture on the desktop, 開 or 關 in brackets on the terminal. Its button says which one, and how it stands. */
  const switchButton = (key: string, name: string, isOn: boolean, onPress: () => unknown) => {
    const now = t(isOn ? 'settings.on' : 'settings.off')
    const picture = svg(`${key}:picture`, switchSvg(isOn), now, { width: 36, height: 20 })

    return picture ? (
      <Button key={key} plain label={t('settings.switch', { name, now })} onPress={onPress}>
        <Box>{picture}</Box>
      </Button>
    ) : (
      <Button key={key} label={now} onPress={onPress} />
    )
  }

  return { ...els, Svg, isTerminal: e.surface === 'terminal', columns, svg, bar, line, heading, fold, setting, switchButton }
}
export type Parts = ReturnType<typeof partsOf>
