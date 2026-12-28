// The PM's pane (T-179): the project and how far along it is, then one of three pages (work, usage, settings). A file
// that cannot be read is said above the pages, whichever is on show; what a press came to, below their names.

import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Notice, Scope } from '../types'
import { ago } from './sessions'
import { refresh } from './actions'
import { t } from './messages'
import { closeNotice, shownNotice } from './notice'
import { blockedText } from './projectfile'
import { paneModel, readPaneInputs } from './boardmodel'
import { cellsOf } from './bandwords'
import { FILL, GAP, partsOf } from './paneparts'
import type { PaneInput } from './paneparts'
import { readWorkFacts, workPage } from './workpage'
import { usagePage } from './usagepage'
import { lookAtSwitches, settingsPage, versionOfMod } from './settingspage'

// The engine reads each module's state refs from its own source: these name the same values as the other modules'.
const scope = atom({ plugin: 'project-pm', key: 'scope' } as const, 'project' as Scope)
const notice = atom({ plugin: 'project-pm', key: 'notice' } as const, null as Notice | null)
const paneTab = atom({ plugin: 'project-pm', key: 'paneTab' } as const, 'work')
const webOpening = atom({ plugin: 'project-pm', key: 'webOpening' } as const, false)
const webHelp = atom({ plugin: 'project-pm', key: 'webHelp' } as const, false)

export { resetWords } from './usagepage'

const TABS = ['work', 'usage', 'settings'] as const
type Tab = (typeof TABS)[number]
/** The page on show; one that is not known (an older or a newer mod's) is the first. */
const tabOf = (value: unknown): Tab => TABS.find(tab => tab === value) ?? 'work'

export async function renderPane($: EngineInterface, e: PaneInput) {
  const parts = partsOf($, e)
  const { Box, Text, Button, bar, isTerminal, columns } = parts
  const inputs = await readPaneInputs($)
  const { self, state, wrong, now } = inputs
  const view = await read($, scope)
  const note = shownNotice(await read($, notice))
  const tab = tabOf(await read($, paneTab))
  const model = paneModel(inputs, view)
  const { isAll, shown, items, itemsDone, steps, stepsDone, isByItems, ratio, hasRatio, role } = model

  // The list of sessions says who does what: without it no item's owner can be told, so none is drawn as if it were lost.
  const isSyncing = state.fetchedAt === 0 && !state.error
  const isUnread = !!state.error && state.list.length === 0
  const facts = await readWorkFacts($, now)
  const work = workPage($, parts, inputs, model, facts)

  const percent = Math.round(ratio * 100)
  // One whose list cannot be read is never said to be without work (T-113).
  const isBlocked = !isAll && !!wrong[shown[0]?.key ?? '']?.blocked
  const isKnown = hasRatio && !isBlocked
  const doneText = isBlocked ? t('settings.pmUnread') : isByItems ? t('pane.done', { done: itemsDone, total: items.length }) : steps.length ? t('pane.doneSteps', { done: stepsDone, total: steps.length }) : t('pane.noItems')
  const header = (
    <Box key="header" flexDirection="column" rowGap="xs">
      <Box flexDirection="row" justifyContent="space-between" alignItems="center" columnGap="sm">
        <Box flexGrow={1} flexShrink={1}>
          <Text size="heading" weight="semibold" wrap="truncate-end">
            {isAll ? t('pane.allProjects') : (shown[0]?.name ?? '')}
          </Text>
        </Box>
        <Box flexShrink={0}>
          <Button key={isAll ? 'scope:project' : 'scope:all'} variant="secondary" label={t(isAll ? 'pane.toProject' : 'pane.toAll')} onPress={() => update($, scope, () => (isAll ? 'project' : 'all'))} />
        </Box>
      </Box>
      <Box key="kpi" flexDirection="row" alignItems="center" columnGap="sm">
        <Text size="title" weight="semibold" tabular>
          {isKnown ? `${percent}%` : '—'}
        </Text>
        <Text size="footnote" dimColor tabular wrap="truncate-end">
          {isAll ? `${doneText}${t('items.joiner')}${role}` : doneText}
        </Text>
      </Box>
      {bar('kpi:bar', isKnown ? percent : 0, FILL.quota)}
    </Box>
  )

  /** What cannot be read, in red and above the pages (T-113): it is so on each of them. */
  const unread = [
    ...(isUnread ? [{ key: 'unread', text: t('pane.cannotRead', { error: state.error! }) }] : []),
    ...shown.flatMap(p => (wrong[p.key]?.blocked ? [{ key: `trouble:${p.key}:blocked`, text: blockedText(p.name, wrong[p.key]!.blocked!) }] : [])),
  ]

  const show = async (next: Tab) => {
    // Its switches show what is saved now, whichever window saved it.
    if (next === 'settings') await lookAtSwitches($)
    await update($, paneTab, () => next)
  }
  const nameOf = (one: Tab) => t(`tab.${one}`)
  const tabButton = (one: Tab) => {
    const isOn = one === tab
    const waits = one === 'work' && !isOn ? work.asks.length : 0
    if (isTerminal) return <Button key={`tab:${one}`} variant={isOn ? 'primary' : 'secondary'} label={`${nameOf(one)}${waits ? ` ${waits}` : ''}`} onPress={() => show(one)} />

    const cells = Math.floor((columns - 2) / TABS.length)
    const edge = GAP.repeat(Math.max(1, Math.floor((cells - cellsOf(nameOf(one)) - 2) * 0.75)))

    return (
      <Box key={`place:tab:${one}`} width={cells} justifyContent="center" paddingY="xs" backgroundColor={isOn ? '#80808047' : undefined}>
        <Button key={`tab:${one}`} plain label={isOn ? t('tab.here', { name: nameOf(one) }) : waits ? t('tab.asks', { name: nameOf(one), n: waits }) : nameOf(one)} onPress={() => show(one)}>
          <Text weight={isOn ? 'semibold' : undefined} dimColor={!isOn}>
            {`${edge}${nameOf(one)}${waits ? '' : edge}`}
          </Text>
          {waits > 0 && (
            <Text color="warning" weight="semibold" tabular>
              {` ${waits}${edge}`}
            </Text>
          )}
        </Button>
      </Box>
    )
  }

  const page = async () => {
    if (tab === 'usage') return usagePage(parts, model, !!self?.isPm, facts.usage, now)
    if (tab === 'settings')
      return settingsPage($, e, parts, inputs, model, { asking: facts.asking, setup: facts.setup, auto: facts.auto, version: await versionOfMod($), isWebOpening: await read($, webOpening), isWebHelp: await read($, webHelp) })

    return [
      ...work.draw(!isSyncing && !isUnread),
      isSyncing && (
        <Text key="syncing" size="footnote" dimColor>
          {t('pane.syncing')}
        </Text>
      ),
    ]
  }

  return (
    <Box flexDirection="column" rowGap="sm">
      {header}
      {unread.map(line => (
        <Box key={line.key} borderStyle="round" borderColor="error" paddingX="sm" paddingY="xs">
          <Text size="footnote" color={line.key === 'unread' ? 'error' : undefined} wrap="wrap">
            {line.text}
          </Text>
        </Box>
      ))}
      <Box key="tabs" flexDirection="row" justifyContent={isTerminal ? 'flex-start' : 'space-between'} columnGap="xs">
        {TABS.map(tabButton)}
      </Box>
      {note && (
        <Box key="notice" flexDirection="row" justifyContent="space-between" alignItems="flex-start" columnGap="sm" borderStyle="round" borderColor={note.tone === 'bad' ? 'error' : 'success'} paddingX="sm" paddingY="xs">
          <Box flexDirection="column" flexShrink={1}>
            <Text size="footnote" wrap="wrap">
              {note.text}
            </Text>
            {note.others && (
              <Text size="footnote" dimColor wrap="wrap">
                {t('notice.others', { n: note.others.length })}
              </Text>
            )}
            {note.done && (
              <Text size="footnote" color="success" wrap="wrap">
                {note.done.text}
              </Text>
            )}
          </Box>
          <Box flexShrink={0}>
            <Button key="notice:close" plain dimColor label={t('notice.close')} onPress={() => closeNotice($)} />
          </Box>
        </Box>
      )}
      {(await page()) as never}
      <Box key="footer" flexDirection="row" justifyContent="space-between" alignItems="center" marginTop="sm">
        <Text size="caption" dimColor tabular>
          {state.fetchedAt ? t('pane.syncedAgo', { ago: ago(state.fetchedAt, now) }) : ''}
        </Text>
        <Button key="refresh" plain dimColor label={t('pane.refresh')} onPress={() => refresh($, true)} />
      </Box>
    </Box>
  )
}
