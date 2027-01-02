// The board's third page (T-179): setting this project up and its updates (setupcard.tsx), the switches of this
// computer, the board in the browser, and taking Project PM out of the project, last and asked once more.
//
// Each switch is the same option as its command (`/pm auto-update`, `/pm power`, `/pm new-version`) and its `/config`
// row (the New Year picture has no command): options.ts keeps the two places it may lie in alike, and what is drawn is what this window goes by.

import { atom, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { AutoUpdate, Setup } from '../types'
import { isAutoUpdateOn, isStillOn, saveAutoUpdate } from './autoupdate'
import type { PaneInputs, PaneModel } from './boardmodel'
import { t } from './messages'
import { changePower, isPowerSavingOn, modeNow, powerWhy } from './meter'
import { changeNewVersionNotice, isNewVersionNoticeOn, isNoticeNowOn } from './newversion'
import { changeNewYear, isNewYearNowOn, isNewYearOn } from './newyearswitch'
import { say } from './notice'
import { topicOf } from './options'
import type { PaneInput, Parts } from './paneparts'
import { changeCard, modVersion, removeSetup } from './setup'
import { getMine } from './actions'
import { setupCard, waitOf } from './setupcard'
import { openWebBoard } from './webboard'
import { pressAutoCompact } from './workpage'

// The engine reads each module's state refs from its own source: these name the same values as the other modules'.
const confirm = atom({ plugin: 'project-pm', key: 'confirm' } as const, null as string | null)
const webHelp = atom({ plugin: 'project-pm', key: 'webHelp' } as const, false)

/** What each switch stands at by what is saved now: another window may have changed it since this one last looked. */
export async function lookAtSwitches($: EngineInterface) {
  await isStillOn($).catch(() => undefined)
  await modeNow($).catch(() => undefined)
  await isNoticeNowOn($).catch(() => undefined)
  await isNewYearNowOn($)
}

/** Automatic updates (T-125), turned on or off from the board: what it does from now on, or why it was not saved. */
async function pressAuto($: EngineInterface, value: boolean) {
  const failure = await saveAutoUpdate($, value)
  await say($, topicOf('autoUpdate'), failure === null ? 'good' : 'bad', failure === null ? t(value ? 'auto.turnedOn' : 'auto.turnedOff') : t('auto.notSaved', { reason: failure }))
  await update($, confirm, () => null)
}

async function pressPower($: EngineInterface, value: boolean) {
  const text = await changePower($, value ? 'on' : 'off')
  await say($, topicOf('powerSaving'), text === t(value ? 'power.turnedOn' : 'power.turnedOff') ? 'good' : 'bad', text)
}

async function pressNewVersion($: EngineInterface, value: boolean) {
  const text = await changeNewVersionNotice($, value ? 'on' : 'off')
  await say($, topicOf('newVersionNotice'), text === t(value ? 'version.turnedOn' : 'version.turnedOff') ? 'good' : 'bad', text)
}

async function pressNewYear($: EngineInterface, value: boolean) {
  const failure = await changeNewYear($, value)
  await say($, topicOf('newYear'), failure === null ? 'good' : 'bad', failure ?? t(value ? 'newYear.turnedOn' : 'newYear.turnedOff'))
}

/** This plugin's version, read once: a newer one comes with a new copy of the module. */
let ownVersion: Promise<string | null> | null = null
export function versionOfMod($: EngineInterface): Promise<string | null> {
  return (ownVersion ??= modVersion($))
}

export type SettingsFacts = { asking: string | null; setup: Setup; auto: AutoUpdate | null; version: string | null; isWebOpening: boolean; isWebHelp: boolean }

export function settingsPage($: EngineInterface, e: PaneInput, parts: Parts, inputs: PaneInputs, model: PaneModel, facts: SettingsFacts) {
  const { Box, Text, Button, line, heading, setting, switchButton } = parts
  const { self, all, wrong, now } = inputs
  const { isAll, shown, pmFile } = model
  const { asking, setup, auto, version, isWebOpening, isWebHelp } = facts
  /** The card is about the project this session is in. */
  const isHere = !!self && !self.isScratch && !isAll && setup.project === self.projectKey
  const [isAuto, isSaving, isNotice] = [isAutoUpdateOn(), isPowerSavingOn(), isNewVersionNoticeOn()]

  const small = (key: string, text: string) => (
    <Text key={key} size="caption" dimColor wrap="wrap">
      {text}
    </Text>
  )

  const wait = waitOf(setup, auto)
  /** The threshold the PM's button set (T-48), with its undo: nothing for the person to do, so it is here (T-285). */
  const isCompactSet = !!self?.isPm && !!(getMine() ?? (self.id ? all[self.id] : undefined))?.autoCompactSet
  /** 設定 was put off: it is here when it is wanted after all. */
  const hiddenCard = () =>
    isHere && setup.isHidden && (setup.phase === 'ready' || setup.phase === 'removed' || setup.error === 'notReady')
      ? setting(
          'setup:hidden',
          wait ? wait.title : setup.upgrade ? t('ask.update', { to: setup.upgrade.to }) : t('ask.setup'),
          <Button key="setup:show" label={t('settings.show')} onPress={() => changeCard($, v => ({ ...v, isHidden: false }))} />,
        )
      : null

  // Automatic updates: turning them on is asked once more, with what it does; off again takes one press.
  const autoAsk = () => (
    <Box key="setup-auto-ask" flexDirection="column" rowGap="xs" borderStyle="round" borderColor="suggestion" paddingX="sm" paddingY="xs">
      <Text size="footnote" wrap="wrap">
        {t('auto.ask')}
      </Text>
      <Box flexDirection="row" flexWrap="wrap" columnGap="sm" alignItems="center">
        <Button key="setup:auto-yes" variant="primary" label={t('auto.yes')} onPress={() => pressAuto($, true)} />
        <Button key="setup:auto-no" plain label={t('setup.removeNo')} onPress={() => update($, confirm, () => null)} />
      </Box>
    </Box>
  )

  // 移除設定, asked once more before anything is undone.
  const removal = () => {
    if (!isHere || (setup.phase !== 'set' && setup.phase !== 'done' && setup.phase !== 'removing')) return null
    if (asking === 'setup:remove' && setup.phase !== 'removing')
      return (
        <Box key="setup-remove-ask" flexDirection="column" rowGap="xs" borderStyle="round" borderColor="warning" paddingX="sm" paddingY="xs">
          <Text size="footnote" wrap="wrap">
            {t('setup.removeAsk')}
          </Text>
          <Box flexDirection="row" flexWrap="wrap" columnGap="sm" alignItems="center">
            <Button
              key="setup:remove-yes"
              variant="secondary"
              label={t('setup.removeYes')}
              onPress={async () => {
                await update($, confirm, () => null)
                await removeSetup($, self.projectPath, self.projectKey)
              }}
            />
            <Button key="setup:remove-no" plain label={t('setup.removeNo')} onPress={() => update($, confirm, () => null)} />
          </Box>
        </Box>
      )

    return setting(
      'setup-remove',
      t('settings.remove'),
      setup.phase === 'removing' ? small('setup:removing', t('setup.removing')) : <Button key="setup:remove" plain dimColor label={t('setup.remove')} onPress={() => update($, confirm, () => 'setup:remove')} />,
    )
  }

  const pmText = pmFile?.pmId ? (pmFile.pmId === self?.id ? 'settings.pmSelf' : 'settings.pmOther') : self && wrong[self.projectKey]?.blocked ? 'settings.pmUnread' : 'settings.pmNone'
  const rows = [
    setting('settings:auto', t('settings.auto'), switchButton('setup:auto', t('settings.auto'), isAuto, () => (isAuto ? pressAuto($, false) : update($, confirm, () => 'setup:auto')))),
    asking === 'setup:auto' && !isAuto ? autoAsk() : null,
    line('settings:line:1'),
    setting('settings:power', t('settings.power'), switchButton('power:switch', t('settings.power'), isSaving, () => pressPower($, !isSaving))),
    small('settings:power-why', t(`power.why.${powerWhy()}`)),
    line('settings:line:2'),
    setting('settings:new-version', t('settings.newVersion'), switchButton('version:switch', t('settings.newVersion'), isNotice, () => pressNewVersion($, !isNotice))),
    line('settings:line:new-year'),
    setting('settings:new-year', t('settings.newYear'), switchButton('new-year:switch', t('settings.newYear'), isNewYearOn(), () => pressNewYear($, !isNewYearOn()))),
    small('settings:new-year-what', t('newYear.what')),
    line('settings:line:3'),
    isAll ? null : setting('settings:pm', t('settings.pm'), small('settings:pm-who', t(pmText))),
    isCompactSet ? setting('settings:autocompact', t('context.buttonDone'), <Button key="autocompact:undo" plain dimColor label={t('context.buttonUndo')} onPress={() => pressAutoCompact($, true)} />) : null,
    isAll && !isCompactSet ? null : line('settings:line:4'),
    setting(
      'web',
      t('settings.web'),
      <Button
        key="web:open"
        variant="secondary"
        label={isWebOpening ? t('pane.webOpening') : t('settings.webOpen')}
        onPress={() => (isWebOpening ? undefined : openWebBoard($, self?.projectPath ?? shown[0]?.path ?? '', isAll ? null : (self?.projectKey ?? null)))}
      />,
    ),
    small('web-hint', t('pane.webHint')),
    isWebHelp ? (
      <Box key="web-help" flexDirection="column" rowGap="xs" borderStyle="round" borderDimColor paddingX="sm" paddingY="xs">
        <Text size="footnote" weight="semibold" wrap="wrap">
          {t('pane.webHelpTitle')}
        </Text>
        <Text size="footnote" wrap="wrap">
          {t('pane.webHelp')}
        </Text>
        <Box flexDirection="row">
          <Button key="web-help:close" plain label={t('pane.webHelpClose')} onPress={() => update($, webHelp, () => false)} />
        </Box>
      </Box>
    ) : null,
  ]
  const last = removal()

  return [
    heading('h:settings', 'Project PM', version ? `v${version}` : ''),
    isHere && (setup.phase === 'set' || setup.phase === 'removing') ? (
      <Box key="setup:set">
        <Text size="caption" dimColor wrap="wrap">
          {isAuto && setup.version ? t('auto.set', { version: setup.version }) : t('setup.set')}
        </Text>
      </Box>
    ) : null,
    setupCard($, e, { self, isAll, setupNow: setup, autoNow: auto, now }),
    hiddenCard(),
    <Box key="settings" flexDirection="column" rowGap="xs" marginTop="sm">
      {rows as never}
      {last ? line('settings:line:5') : null}
      {last}
      {isAll && small('settings:project', t('settings.onlyProject'))}
    </Box>,
  ]
}
