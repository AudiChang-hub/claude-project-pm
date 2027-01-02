// The setup card of the board's settings page: one-click setup (T-51), with its updates (T-74, T-125).

import type { EngineInterface } from 'claude-code'

import type { AutoUpdate, Me, Setup } from '../types'
import { t } from './messages'
import { INSTALL_MS, NO_SETUP, REPO, applySetup, changeCard, checkRelease, checkSetup, isWithin, notesOf, saidIn, seeUpdate, withoutAsks } from './setup'
import { MAX_TRIES, isAutoUpdateAtWork } from './autoupdate'
import { isAllPutBack } from './coreversion'
import type { PaneInput } from './paneparts'

/** What the setup card is drawn from. */
type SetupFacts = { self: Me | null; isAll: boolean; setupNow: Setup; autoNow: AutoUpdate | null; now: number }

/** A size in MB, as the card says it: about 100 when the release does not say. */
const megabytes = (bytes: number | null) => (bytes ? Math.max(1, Math.round(bytes / (1024 * 1024))) : 100)

/** One of init's changes, with what it says of it below (T-150): only the text it adds to a file (`+ …`) is left out. */
const changeText = (change: string) => {
  const [first, ...below] = change.split('\n')

  return [first, ...below.flatMap(line => (/^ {4}(?!\+ )\S/.test(line) ? [line.trim()] : []))].join('\n')
}

/**
 * What is said while a release's files are not there (T-206), in one place for the card and for 要你處理, whose rows are
 * also the words above the input. Null where it is about something else. `needsYou`: nothing goes on by itself any more.
 */
export function waitOf(s: Setup, autoNow: AutoUpdate | null): { text: string; more?: string; title: string; sub?: string; needsYou: boolean; isGivenUp: boolean } | null {
  if (s.phase !== 'failed' || (s.error !== 'notReady' && s.error !== 'notReadyRemove')) return null
  const { upgrade } = s
  const version = s.notReady?.version ?? upgrade?.to ?? ''
  const isGivenUp = !!s.notReady?.isGivenUp
  if (s.error === 'notReadyRemove')
    return { text: t(isGivenUp ? 'setup.notReady.removeGivenUp' : 'setup.notReady.remove', { version }), title: t('ask.notReadyRemove'), sub: t(isGivenUp ? 'ask.notReadyRemoveGivenUp' : 'ask.notReadyRemoveText', { version }), needsYou: true, isGivenUp }
  const own = upgrade && autoNow?.project === s.project && autoNow.to === upgrade.to ? autoNow : null
  // The automatic update gets it, unless it has given this version up (autoupdate.ts isGotByItself).
  const isByItself = isAutoUpdateAtWork() && !!upgrade && !(own && own.tries >= MAX_TRIES)
  if (!isGivenUp) return { text: t(!upgrade ? 'setup.notReady.first' : isByItself ? 'setup.notReady.auto' : 'setup.notReady.press', { version }), title: t('ask.preparing', { version }), needsYou: false, isGivenUp }

  return { text: t(upgrade ? 'setup.notReady.givenUp' : 'setup.notReady.givenUpFirst', { version }), ...(isByItself ? { more: t('setup.notReady.daily') } : {}), title: t('ask.notReady', { version }), sub: t('ask.notReadyText'), needsYou: !isByItself, isGivenUp }
}

/**
 * The card that sets this project up: one sentence, init's own list of changes, and 設定; a plain message and 再試一次
 * when it stopped. The list of what would be changed always stands above 設定.
 */
export function setupCard($: EngineInterface, e: PaneInput, { self, isAll, setupNow, autoNow, now }: SetupFacts) {
  const { Box, Text, Button } = $.ui.resolve(e)
  if (!self || self.isScratch || isAll || setupNow.project !== self.projectKey) return null
  const path = self.projectPath
  const key = self.projectKey
  const phase: Setup['phase'] = setupNow.phase
  // Set up, it is a line of the settings page (settingspage.tsx), and no card.
  if (phase === 'unknown' || phase === 'set' || phase === 'removing') return null
  if (setupNow.isHidden && (phase === 'ready' || phase === 'fetching' || phase === 'removed')) return null
  const isAuto = isAutoUpdateAtWork()
  const isFailed = phase === 'failed'
  // A release that is not there yet (T-206): nothing went wrong, so no red, and nothing to press before it is given up on.
  const wait = waitOf(setupNow, autoNow)
  const isNotReady = isFailed && setupNow.error === 'notReady'
  if (isNotReady && setupNow.isHidden) return null
  const canRetry = isFailed && setupNow.error !== 'platform' && !isNotReady
  // Set up by an older core (T-74): the card offers 更新 instead, and downloads only once it is pressed.
  const upgrade = setupNow.upgrade
  // What a press of 更新 found the person has to agree to first (T-137): the card is about that alone until it is answered.
  // Before a first setup, what of the person's own it writes over (T-141), above the rest of its list.
  const asks = phase === 'ready' ? setupNow.asks : undefined
  // Where its automatic update stands. One cut off while it was applied is said as such once it can no longer be at it.
  // Where a press did not work, what it said stays, and this is below it.
  const own = isAuto && autoNow?.project === key && (isFailed || (upgrade && autoNow.to === upgrade.to)) ? autoNow : null
  const isApplying = own?.state === 'applying' && isWithin(now, own.at, INSTALL_MS)
  const hasNews = isFailed && !!own && !isApplying && (own.state === 'ask' || own.state === 'failed' || own.state === 'applying')
  // Where something of the person's is kept, as the card said it before (T-137), but for what it says as a failure now:
  // written once (T-144), so where the automatic update's words are drawn, among those.
  const said = saidIn(setupNow.notes).filter(line => !isFailed || !setupNow.failed.includes(line))
  const before = said.length > 1 ? said : []
  const isBesideOwn = !!own && !asks && (isFailed || phase === 'ready')
  // Why an update that was put off could not be had (T-251), where the automatic update does not say it itself.
  const trouble = phase === 'ready' && upgrade && !asks && !own ? setupNow.trouble : undefined
  const autoLines = (): { text: string; isBad?: boolean }[] => {
    if (!isAuto || asks || (isFailed ? !own : !upgrade || phase !== 'ready')) return []
    if (!own) return [{ text: t('auto.soon') }]
    const more = (before.length ? notesOf(own.lines.filter(line => !isFailed || !setupNow.failed.includes(line)), before) : own.lines).map(text => ({ text }))
    if (own.state === 'downloading') return [{ text: t('setup.downloading', { version: own.to, mb: megabytes(own.bytes) }) }, ...more]
    if (own.state === 'waiting') return [{ text: t(own.isPassing ? 'auto.passing' : own.isHeld ? 'auto.held' : 'auto.waiting') }, ...more]
    if (isApplying) return [{ text: t('setup.upgrading') }, ...more]
    if (own.state === 'ask') return [{ text: t('auto.askFirst'), isBad: true }, ...more]
    // It ran, and the project is older all the same (autoupdate.ts isStillOlder).
    if (own.state === 'failed' && own.error === null) return [{ text: t('auto.stillOlder', { from: own.from, version: own.to }), isBad: true }, ...more, { text: t('auto.stopped') }]
    const why = own.state === 'applying' ? t('auto.noAnswer') : own.error === 'init' ? null : t(`setup.error.${own.error ?? 'download'}`)
    const next = own.tries >= MAX_TRIES ? t('auto.stopped') : t('auto.again', { hours: Math.max(1, Math.ceil((own.nextAt - now) / 3_600_000)) })

    return [{ text: t('auto.failed', { version: own.to }), isBad: true }, ...(why ? [{ text: why }] : []), ...more, { text: next }]
  }
  const autoTexts = () =>
    (isNotReady ? [] : autoLines()).map((line, i) => (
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
    <Box key="setup" flexDirection="column" rowGap="xs" borderStyle="round" borderColor={isFailed && !wait ? 'error' : phase === 'done' ? 'success' : undefined} borderDimColor={(!isFailed || !!wait) && phase !== 'done'} paddingX="sm" paddingY="xs" marginTop="sm">
      <Text size="footnote" bold>
        {phase === 'done' && upgrade ? t('setup.upgraded', { version: upgrade.to }) : t('setup.title')}
      </Text>
      {isFailed && !wait && setupNow.isRemoval && setupNow.error !== 'remove' && (
        <Text key="setup-removal" size="footnote" color="error" wrap="wrap">
          {t('ask.removeFailed')}
        </Text>
      )}
      {phase === 'done' ? (
        // Of what an earlier update left, the notes below are all there is to say (T-285).
        (upgrade || setupNow.needsRestart) && (
          <Text size="footnote" wrap="wrap">
            {t(upgrade ? 'setup.upgradedText' : 'setup.done')}
          </Text>
        )
      ) : wait ? (
        <Text size="footnote" wrap="wrap">
          {wait.text}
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
      {wait?.more && (
        <Text key="setup-wait:more" size="caption" wrap="wrap">
          {wait.more}
        </Text>
      )}
      {wait && setupNow.notReady?.askedAt !== undefined && (
        <Text key="setup-wait:asked" size="caption" dimColor wrap="wrap">
          {t('setup.notReady.asked')}
        </Text>
      )}
      {asks?.map((line, i) => (
        <Text key={`setup-ask:${i}`} size="caption" wrap="wrap">
          {line}
        </Text>
      ))}
      {trouble && (
        <Text key="setup-trouble" size="caption" color="error" wrap="wrap">
          {t(`setup.error.${trouble}`)}
        </Text>
      )}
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
      {isFailed && !setupNow.isRemoval && (setupNow.error === 'offline' || setupNow.error === 'blocked') && (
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
      {phase === 'done' && !setupNow.needsRestart && (
        <Box flexDirection="row">
          <Button key="setup:seen" variant="secondary" label={t('setup.seen')} onPress={() => seeUpdate($, key)} />
        </Box>
      )}
      {(phase === 'ready' || phase === 'applying' || phase === 'removed' || canRetry || hasNews || wait?.isGivenUp) && (
        <Box flexDirection="row" flexWrap="wrap" columnGap="sm" alignItems="center">
          {(phase === 'ready' || hasNews) && !isApplying && !isNotReady && (
            <Button key="setup:apply" variant="primary" label={asks ? t(upgrade ? 'setup.upgradeAnyway' : 'setup.anyway') : upgrade || hasNews ? t('setup.upgradeButton') : t('setup.button')} onPress={() => applySetup($, path, key, hasNews ? { from: own!.from, to: own!.to } : undefined, listed)} />
          )}
          {phase === 'applying' && (
            <Text size="footnote" dimColor>
              {upgrade ? t('setup.upgrading') : t('setup.applying')}
            </Text>
          )}
          {phase === 'removed' && <Button key="setup:apply" variant="primary" label={t('setup.button')} onPress={() => checkSetup($, path, key, true)} />}
          {isNotReady && wait?.isGivenUp && <Button key="setup:check" variant="primary" label={t('setup.notReady.check')} onPress={() => checkRelease($, path, key)} />}
          {canRetry && !hasNews && <Button key="setup:retry" variant="primary" label={t('setup.retry')} onPress={() => (setupNow.error === 'notReadyRemove' ? checkRelease($, path, key) : checkSetup($, path, key, true))} />}
          {(phase === 'ready' || phase === 'removed' || hasNews || (isNotReady && wait?.needsYou)) && <Button key="setup:hide" plain dimColor label={t('setup.hide')} onPress={() => changeCard($, v => (v.phase === 'failed' && v.error !== 'notReady' && own ? { ...NO_SETUP, phase: 'ready' as const, project: key, upgrade: { from: own.from, to: own.to }, isHidden: true } : { ...withoutAsks(v), isHidden: true }))} />}
        </Box>
      )}
    </Box>
  )
}
