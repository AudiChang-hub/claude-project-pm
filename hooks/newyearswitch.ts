// The switch of the New Year picture (T-210): the `newYear` option, on until the person turns it off on the board's
// settings page or in `/config`. options.ts keeps where it is saved.

import type { EngineInterface } from 'claude-code'

import { t } from './messages'
import { saveOption, savedSwitch } from './options'

let isOn = true

/** The option as this copy of the module was loaded with it (the engine fills the default in). */
export function setNewYear(value: unknown) {
  isOn = value === true
}

/** Whether it is on, as last looked at: what the board's switch shows. */
export const isNewYearOn = () => isOn

/** Whether it is on by what is saved now: another window may have changed it. What cannot be read leaves it as it was. */
export async function isNewYearNowOn($: EngineInterface): Promise<boolean> {
  const saved = await savedSwitch($, 'newYear').catch(() => null)
  if (saved) isOn = saved.isOn

  return isOn
}

/** Turns it on or off: null, or why that was not saved. The band is drawn anew with it. */
export async function changeNewYear($: EngineInterface, value: boolean): Promise<string | null> {
  const failure = await saveOption($, 'newYear', value)
  if (failure !== null) return t('newYear.notSaved', { reason: failure })
  setNewYear(value)
  $.ui.invalidate('ui.render')

  return null
}
