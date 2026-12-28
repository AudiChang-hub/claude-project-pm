// The board's cards about the plugin itself: one-click setup with its updates (T-51), and a newer version (T-169).

import { atom, update } from 'claude-code'
import type { EngineInterface, RenderInputOf, RenderSurface } from 'claude-code'

import type { AutoUpdate, Me, NewVersion, Notice, Setup, UpdateSteps } from '../types'
import { t } from './messages'
import { INSTALL_MS, NO_SETUP, REPO, applySetup, changeCard, checkSetup, notesOf, removeSetup, saidIn, withoutAsks } from './setup'
import { MAX_TRIES, isAutoUpdateOn, saveAutoUpdate } from './autoupdate'
import { UPDATE_COMMANDS, copySteps, hideNewVersion, releasePage, toggleUpdateSteps, updateAsk } from './newversion'
import { isAllPutBack } from './coreversion'

// The engine reads each module's state refs from its own source: these name the same values as the other modules'.
const confirm = atom({ plugin: 'project-pm', key: 'confirm' } as const, null as string | null)
const notice = atom({ plugin: 'project-pm', key: 'notice' } as const, null as Notice | null)

type PaneInput = RenderInputOf<'Pane', RenderSurface>
/** What the setup card is drawn from. */
type SetupFacts = { self: Me | null; isAll: boolean; setupNow: Setup; asking: string | null; autoNow: AutoUpdate | null; now: number }

// ── One-click setup (T-51) ──
/** A size in MB, as the card says it: about 100 when the release does not say. */
const megabytes = (bytes: number | null) => (bytes ? Math.max(1, Math.round(bytes / (1024 * 1024))) : 100)

/** One of init's changes, with what it says of it below (T-150): only the text it adds to a file (`+ …`) is left out. */
const changeText = (change: string) => {
  const [first, ...below] = change.split('\n')

  return [first, ...below.flatMap(line => (/^ {4}(?!\+ )\S/.test(line) ? [line.trim()] : []))].join('\n')
}

/**
 * The card that sets this project up: one sentence, init's own list of changes, and 設定; a plain message and 再試一次
 * when it stopped; 移除設定 once it is set up (asked once more before anything is undone).
 */
export function setupCard($: EngineInterface, e: PaneInput, { self, isAll, setupNow, asking, autoNow, now }: SetupFacts) {
  const { Box, Text, Button } = $.ui.resolve(e)
  if (!self || self.isScratch || isAll || setupNow.project !== self.projectKey) return null
  const path = self.projectPath
  const key = self.projectKey
  const phase: Setup['phase'] = setupNow.phase
  const isAskingRemove = asking === 'setup:remove'
  if (phase === 'unknown' || (setupNow.isHidden && (phase === 'ready' || phase === 'fetching' || phase === 'removed'))) return null
  // 移除設定, asked once more before anything is undone.
  const removeControls = () =>
    phase === 'removing' ? (
      <Text size="caption" dimColor>
        {t('setup.removing')}
      </Text>
    ) : isAskingRemove ? (
      <Box flexDirection="row" flexWrap="wrap" columnGap="sm" alignItems="center">
        <Button
          key="setup:remove-yes"
          variant="secondary"
          label={t('setup.removeYes')}
          onPress={async () => {
            await update($, confirm, () => null)
            await removeSetup($, path, key)
          }}
        />
        <Button key="setup:remove-no" plain label={t('setup.removeNo')} onPress={() => update($, confirm, () => null)} />
      </Box>
    ) : (
      <Button key="setup:remove" plain dimColor label={t('setup.remove')} onPress={() => update($, confirm, () => 'setup:remove')} />
    )
  // Automatic updates (T-125): turning them on is asked once more, with what it does; off again takes one press.
  const isAuto = isAutoUpdateOn()
  const isAskingAuto = asking === 'setup:auto'
  const turnAuto = async (value: boolean) => {
    const failure = await saveAutoUpdate($, value)
    if (failure !== null) await update($, notice, () => ({ tone: 'bad' as const, text: t('auto.notSaved', { reason: failure }) }))
    await update($, confirm, () => null)
  }
  const autoControls = () =>
    isAskingAuto ? (
      <Box key="setup-auto-ask" flexDirection="column" rowGap="xs">
        <Text size="caption" wrap="wrap">
          {t('auto.ask')}
        </Text>
        <Box flexDirection="row" flexWrap="wrap" columnGap="sm" alignItems="center">
          <Button key="setup:auto-yes" variant="secondary" label={t('auto.yes')} onPress={() => turnAuto(true)} />
          <Button key="setup:auto-no" plain label={t('setup.removeNo')} onPress={() => update($, confirm, () => null)} />
        </Box>
      </Box>
    ) : (
      <Button key="setup:auto" plain dimColor label={t(isAuto ? 'auto.off' : 'auto.on')} onPress={() => (isAuto ? turnAuto(false) : update($, confirm, () => 'setup:auto'))} />
    )
  if (phase === 'set' || phase === 'removing') {
    return (
      <Box key="setup" flexDirection="row" flexWrap="wrap" columnGap="sm" rowGap="xs" alignItems="center" marginTop="sm">
        <Text size="caption" dimColor wrap="wrap">
          {isAskingRemove ? t('setup.removeAsk') : isAuto && setupNow.version ? t('auto.set', { version: setupNow.version }) : t('setup.set')}
        </Text>
        {!isAskingAuto && removeControls()}
        {phase === 'set' && !isAskingRemove && autoControls()}
      </Box>
    )
  }
  const isFailed = phase === 'failed'
  const canRetry = isFailed && setupNow.error !== 'platform'
  // Set up by an older core (T-74): the card offers 更新 instead, and downloads only once it is pressed.
  const upgrade = setupNow.upgrade
  // What a press of 更新 found the person has to agree to first (T-137): the card is about that alone until it is answered.
  // Before a first setup, what of the person's own it writes over (T-141), above the rest of its list.
  const asks = phase === 'ready' ? setupNow.asks : undefined
  // Where its automatic update stands. One cut off while it was applied is said as such once it can no longer be at it.
  // Where a press did not work, what it said stays, and this is below it.
  const own = isAuto && autoNow?.project === key && (isFailed || (upgrade && autoNow.to === upgrade.to)) ? autoNow : null
  const isApplying = own?.state === 'applying' && now - own.at < INSTALL_MS
  const hasNews = isFailed && !!own && !isApplying && (own.state === 'ask' || own.state === 'failed' || own.state === 'applying')
  // Where something of the person's is kept, as the card said it before (T-137), but for what it says as a failure now:
  // written once (T-144), so where the automatic update's words are drawn, among those.
  const said = saidIn(setupNow.notes).filter(line => !isFailed || !setupNow.failed.includes(line))
  const before = said.length > 1 ? said : []
  const isBesideOwn = !!own && !asks && (isFailed || phase === 'ready')
  const autoLines = (): { text: string; isBad?: boolean }[] => {
    if (!isAuto || asks || (isFailed ? !own : !upgrade || phase !== 'ready')) return []
    if (!own) return [{ text: t('auto.soon') }]
    const more = (before.length ? notesOf(own.lines.filter(line => !isFailed || !setupNow.failed.includes(line)), before) : own.lines).map(text => ({ text }))
    if (own.state === 'downloading') return [{ text: t('setup.downloading', { version: own.to, mb: megabytes(own.bytes) }) }, ...more]
    if (own.state === 'waiting') return [{ text: t('auto.waiting') }, ...more]
    if (isApplying) return [{ text: t('setup.upgrading') }, ...more]
    if (own.state === 'ask') return [{ text: t('auto.askFirst'), isBad: true }, ...more]
    // It ran, and the project is older all the same (autoupdate.ts isStillOlder).
    if (own.state === 'failed' && own.error === null) return [{ text: t('auto.stillOlder', { from: own.from, version: own.to }), isBad: true }, ...more, { text: t('auto.stopped') }]
    const why = own.state === 'applying' ? t('auto.noAnswer') : own.error === 'init' ? null : t(`setup.error.${own.error ?? 'download'}`)
    const next = own.tries >= MAX_TRIES ? t('auto.stopped') : t('auto.again', { hours: Math.max(1, Math.ceil((own.nextAt - now) / 3_600_000)) })

    return [{ text: t('auto.failed', { version: own.to }), isBad: true }, ...(why ? [{ text: why }] : []), ...more, { text: next }]
  }
  const autoTexts = () =>
    autoLines().map((line, i) => (
      <Text key={`setup-auto:${i}`} size="caption" color={line.isBad ? 'error' : undefined} wrap="wrap">
        {line.text}
      </Text>
    ))
  /** What a press here agrees to: what this card, as it is drawn now, asks about (T-137). */
  const listed = asks ?? (own?.state === 'ask' ? own.lines : [])
  const notes = isBesideOwn ? setupNow.notes.slice(0, setupNow.notes.length - saidIn(setupNow.notes).length) : setupNow.notes
  const readyText = () => {
    if (phase === 'removed') return t('setup.again')
    if (!upgrade) return t(asks ? 'setup.introAsk' : 'setup.intro')
    if (asks) return t('setup.upgradeAsk', upgrade)
    if (phase === 'applying' && setupNow.download) return t('setup.downloading', { version: setupNow.download.version, mb: megabytes(setupNow.download.bytes) })

    return t('setup.upgradeIntro', upgrade)
  }

  return (
    <Box key="setup" flexDirection="column" rowGap="xs" borderStyle="round" borderColor={isFailed ? 'error' : phase === 'done' ? 'success' : undefined} borderDimColor={!isFailed && phase !== 'done'} paddingX="sm" paddingY="xs" marginTop="sm">
      <Text size="footnote" bold>
        {t('setup.title')}
      </Text>
      {phase === 'done' ? (
        <Text size="footnote" wrap="wrap">
          {isAskingRemove ? t('setup.removeAsk') : upgrade ? t(setupNow.isAuto ? 'auto.upgraded' : 'setup.upgraded', { version: upgrade.to }) : t('setup.done')}
        </Text>
      ) : isFailed ? (
        <Text size="footnote" color="error" wrap="wrap">
          {upgrade && setupNow.error === 'init' ? t(isAllPutBack(setupNow.failed) ? 'setup.error.upgradeInit' : 'setup.error.upgradeLeft') : t(`setup.error.${setupNow.error ?? 'download'}`)}
        </Text>
      ) : phase === 'fetching' ? (
        <Text size="footnote" dimColor wrap="wrap">
          {setupNow.download ? t('setup.downloading', { version: setupNow.download.version, mb: megabytes(setupNow.download.bytes) }) : t('setup.fetching')}
        </Text>
      ) : (
        <Text size="footnote" wrap="wrap">
          {readyText()}
        </Text>
      )}
      {asks?.map((line, i) => (
        <Text key={`setup-ask:${i}`} size="caption" wrap="wrap">
          {line}
        </Text>
      ))}
      {!isFailed && autoTexts()}
      {(phase === 'ready' || phase === 'applying') && setupNow.checked && (
        <Text key="setup-checked" size="caption" dimColor wrap="wrap">
          {t('setup.checked', { version: setupNow.checked.version, mb: megabytes(setupNow.checked.bytes) })}
        </Text>
      )}
      {(phase === 'ready' || phase === 'applying') &&
        setupNow.changes.map((line, i) => (
          <Text key={`setup-change:${i}`} size="caption" wrap="wrap">
            {changeText(line)}
          </Text>
        ))}
      {(phase === 'ready' || phase === 'applying' || phase === 'done' || phase === 'removed') && notes.length > 0 && (
        <Text key="setup-notes" size="caption" dimColor wrap="wrap">
          {[t('setup.notes'), ...notes].join('\n')}
        </Text>
      )}
      {isFailed && (setupNow.error === 'offline' || setupNow.error === 'blocked') && (
        <Text key="setup-manual" size="caption" dimColor wrap="wrap">
          {t('setup.manual', { url: `https://github.com/${REPO}/releases` })}
        </Text>
      )}
      {isFailed &&
        (setupNow.failed.length || !upgrade || setupNow.error !== 'init' ? setupNow.failed : [t('auto.noAnswer')]).map((line, i) => (
          <Text key={`setup-failed:${i}`} size="caption" wrap="wrap">
            {line}
          </Text>
        ))}
      {isFailed && !isBesideOwn && before.length > 0 && (
        <Text key="setup-before" size="caption" wrap="wrap">
          {before.join('\n')}
        </Text>
      )}
      {isFailed && autoTexts()}
      {(phase === 'ready' || phase === 'applying' || phase === 'removed' || canRetry || hasNews) && (
        <Box flexDirection="row" flexWrap="wrap" columnGap="sm" alignItems="center">
          {(phase === 'ready' || hasNews) && !isApplying && (
            <Button key="setup:apply" variant="primary" label={asks ? t(upgrade ? 'setup.upgradeAnyway' : 'setup.anyway') : upgrade || hasNews ? t('setup.upgradeButton') : t('setup.button')} onPress={() => applySetup($, path, key, hasNews ? { from: own!.from, to: own!.to } : undefined, listed)} />
          )}
          {phase === 'applying' && (
            <Text size="footnote" dimColor>
              {upgrade ? t('setup.upgrading') : t('setup.applying')}
            </Text>
          )}
          {phase === 'removed' && <Button key="setup:apply" variant="primary" label={t('setup.button')} onPress={() => checkSetup($, path, key, true)} />}
          {canRetry && !hasNews && <Button key="setup:retry" variant="primary" label={t('setup.retry')} onPress={() => checkSetup($, path, key, true)} />}
          {(phase === 'ready' || phase === 'removed' || hasNews) && <Button key="setup:hide" plain dimColor label={t('setup.hide')} onPress={() => changeCard($, v => (v.phase === 'failed' && own ? { ...NO_SETUP, phase: 'ready' as const, project: key, upgrade: { from: own.from, to: own.to }, isHidden: true } : { ...withoutAsks(v), isHidden: true }))} />}
        </Box>
      )}
      {phase === 'done' && !isAskingAuto && removeControls()}
      {(phase === 'done' || (phase === 'ready' && upgrade) || hasNews) && !isAskingRemove && autoControls()}
    </Box>
  )
}

// ── A newer version of the plugin itself (T-169, newversion.ts) ──

export function newVersionCard($: EngineInterface, e: PaneInput, news: NewVersion | null, stepsNow: UpdateSteps | null) {
  const { Box, Text, Button, Link } = $.ui.resolve(e)
  if (!news) return null
  const copyRow = (what: 'ask' | 'commands') => (
    <Box key={`version:row-${what}`} flexDirection="row" flexWrap="wrap" columnGap="sm" rowGap="xs" alignItems="center">
      <Button key={`version:copy-${what}`} variant={what === 'ask' ? 'primary' : 'secondary'} label={t(what === 'ask' ? 'version.askCopy' : 'version.commandsCopy')} onPress={press => copySteps($, what, press.surface)} />
      {stepsNow?.copied === what && (
        <Text size="caption" color={stepsNow.isCopied ? 'success' : 'warning'} wrap="wrap">
          {t(stepsNow.isCopied ? 'version.copied' : 'version.copyFailed')}
        </Text>
      )}
    </Box>
  )
  /** One of the steps: what it is, how, and the text to take along, which stays there to be selected. */
  const step = (key: string, title: string, how: string, what?: 'ask' | 'commands') => (
    <Box key={key} flexDirection="column" rowGap="xs">
      <Text size="footnote" weight="semibold" wrap="wrap">
        {title}
      </Text>
      <Text size="footnote" wrap="wrap">
        {how}
      </Text>
      {what && (
        <Box key={`version:text-${what}`} flexDirection="column" borderStyle="round" borderDimColor paddingX="sm" paddingY="xs">
          <Text size="caption" mono={what === 'commands'} wrap="wrap">
            {what === 'ask' ? updateAsk() : UPDATE_COMMANDS}
          </Text>
        </Box>
      )}
      {what && copyRow(what)}
    </Box>
  )

  return (
    <Box key="new-version" flexDirection="column" rowGap="sm" borderStyle="round" borderColor="suggestion" paddingX="md" paddingY="sm" marginBottom="sm">
      <Box flexDirection="column">
        <Text weight="semibold" color="suggestion" wrap="wrap">
          {t(stepsNow ? 'version.stepsTitle' : 'version.title', { latest: news.latest })}
        </Text>
        {!stepsNow && (
          <Text size="footnote" wrap="wrap">
            {t('version.text', { current: news.current })}
          </Text>
        )}
      </Box>
      {stepsNow && step('version:ask', t('version.askTitle'), t('version.askHow'), 'ask')}
      {stepsNow && step('version:commands', t('version.commandsTitle'), t('version.commandsHow'), 'commands')}
      {stepsNow && step('version:after', t('version.afterTitle'), t('version.after'))}
      <Box flexDirection="row" flexWrap="wrap" columnGap="md" rowGap="xs" alignItems="center">
        {!stepsNow && <Button key="version:how" variant="primary" label={t('version.how')} onPress={() => toggleUpdateSteps($, true)} />}
        <Text size="footnote">
          <Link href={releasePage(news.latest)}>{t('version.changes')}</Link>
        </Text>
        {stepsNow ? (
          <Button key="version:close" plain dimColor label={t('version.close')} onPress={() => toggleUpdateSteps($, false)} />
        ) : (
          <Button key="version:hide" plain dimColor label={t('version.hide')} onPress={() => hideNewVersion($, news.latest)} />
        )}
      </Box>
    </Box>
  )
}
