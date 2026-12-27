// What this computer spends (T-159): its battery, and how much of the processor Claude's own processes used, as each
// system's own tools say it, and the power-saving mode's rule. Pure: meter.ts runs the commands. What cannot be read is
// null, never 0; and no system says how many watts a program draws, so nothing here claims it.

/** Power-saving mode holds new dispatches below this charge (percent) while the computer is not plugged in … */
export const HOLD_BELOW = 50
/** … and lets them go again from this charge on. */
export const RESUME_AT = 75
/** A hold that no look at the battery confirmed for longer than this counts no more: the computer may have been charged since. */
export const HOLD_KEPT_MS = 30 * 60_000

export type Battery = {
  /** Its charge, 0 to 100. */
  percent: number
  /** Whether the computer is plugged in; null where the system does not say. */
  isPluggedIn: boolean | null
}

/** One look at the computer: `cpu` is how long each of Claude's processes has run on the processor so far, ms. */
export type Reading = { battery: Battery | null; cores: number | null; cpu: Record<string, number> }

export type System = 'windows' | 'macos' | 'linux'

// ── Asking the system ──

/**
 * Windows: everything in one PowerShell, for starting it is what costs. No double quotes in it (they do not pass through
 * a command line unharmed), and whole numbers alone (a decimal comma is some languages').
 */
const WINDOWS = [
  "$ErrorActionPreference='SilentlyContinue'",
  "Get-CimInstance Win32_Battery|%{'battery {0} {1}' -f $_.EstimatedChargeRemaining,$_.BatteryStatus}",
  "'cores {0}' -f [Environment]::ProcessorCount",
  "Get-Process claude|%{'cpu {0}@{1} {2}' -f $_.Id,$_.StartTime.Ticks,[int64]$_.TotalProcessorTime.TotalMilliseconds}",
].join(';')

/** The processes whose own name begins with claude, with when they started and their processor time. */
const PS = (all: string) => `LC_ALL=C ps ${all} -o pid= -o lstart= -o time= -o comm= | grep -i claude`
const MACOS = `pmset -g batt; echo "cores $(sysctl -n hw.ncpu)"; ${PS('-A')}; true`
const LINUX = [
  'for d in /sys/class/power_supply/*; do [ -r "$d/type" ] && echo "supply|$(cat "$d/type")|$(cat "$d/scope")|$(cat "$d/online")|$(cat "$d/capacity")|$(cat "$d/status")"; done 2>/dev/null',
  'echo "cores $(getconf _NPROCESSORS_ONLN)"',
  PS('-e'),
  'true',
].join('; ')

/** The command that takes one look; `systemRoot` is Windows' folder, for its own PowerShell by its full path. */
export function commandFor(system: System, systemRoot = 'C:\\Windows'): string[] {
  if (system === 'windows') return [`${systemRoot.replace(/[\\/]+$/, '')}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`, '-NoProfile', '-NonInteractive', '-Command', WINDOWS]

  return ['/bin/sh', '-c', system === 'macos' ? MACOS : LINUX]
}

// ── Reading its answer ──

const percentOf = (word: string | undefined) => (word && /^\d+$/.test(word.trim()) && Number(word) <= 100 ? Number(word) : null)

/** Several batteries as one: their mean charge; plugged in or not where one of them says. Null for none. */
function together(list: readonly Battery[]): Battery | null {
  if (!list.length) return null
  const known = list.map(one => one.isPluggedIn).filter(one => one !== null)

  return { percent: Math.round(list.reduce((n, one) => n + one.percent, 0) / list.length), isPluggedIn: known.length ? known.some(Boolean) : null }
}

/**
 * Win32_Battery's BatteryStatus: 1 (discharging), 4 (low) and 5 (critical) run on the battery; 2 (on AC), 3 (full) and
 * 6 to 9 (charging) are plugged in; 10 and 11 say neither.
 */
function windowsBattery(text: string): Battery | null {
  return together(
    [...text.matchAll(/^battery (\d+) (\d*)\s*$/gm)].flatMap(m => {
      const percent = percentOf(m[1])
      const status = Number(m[2] || NaN)

      return percent === null ? [] : [{ percent, isPluggedIn: [1, 4, 5].includes(status) ? false : [2, 3, 6, 7, 8, 9].includes(status) ? true : null }]
    }),
  )
}

/** `pmset -g batt`: "Now drawing from 'AC Power'", then a line for each battery; a Mac without one has the first line alone. */
function macBattery(text: string): Battery | null {
  const from = /Now drawing from '([^']+)'/.exec(text)?.[1]
  const isPluggedIn = from === 'AC Power' ? true : from === 'Battery Power' ? false : null

  return together(
    [...text.matchAll(/^\s*-InternalBattery-\S+.*?\t?\s*(\d+)%/gm)].flatMap(m => {
      const percent = percentOf(m[1])

      return percent === null ? [] : [{ percent, isPluggedIn }]
    }),
  )
}

/** /sys/class/power_supply, a line each: `supply|type|scope|online|capacity|status`. A mouse's or a phone's battery has the scope Device. */
function linuxBattery(text: string): Battery | null {
  const supplies = [...text.matchAll(/^supply\|(.*)$/gm)].map(m => m[1]!.split('|').map(word => word.trim())).filter(([, scope]) => scope !== 'Device')
  const adapters = supplies.filter(([type]) => type !== 'Battery' && type !== 'UPS').map(([, , online]) => online)

  return together(
    supplies.flatMap(([type, , , capacity, status]) => {
      const percent = type === 'Battery' ? percentOf(capacity) : null
      if (percent === null) return []
      const isPluggedIn = adapters.includes('1') || ['Charging', 'Full', 'Not charging'].includes(status ?? '') ? true : status === 'Discharging' || adapters.includes('0') ? false : null

      return [{ percent, isPluggedIn }]
    }),
  )
}

/** ps's processor time (`1-02:03:04`, `02:03:04`, `3:04.55`) in ms. */
function psTime(word: string): number | null {
  const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)$/.exec(word)
  if (!m) return null

  return Math.round((Number(m[1] ?? 0) * 86_400 + Number(m[2] ?? 0) * 3_600 + Number(m[3]) * 60 + Number(m[4])) * 1_000)
}

/** Each of Claude's processes by its id and when it started (an id is used again), with its processor time. */
function cpuOf(system: System, text: string): Record<string, number> {
  const out: Record<string, number> = {}
  if (system === 'windows') {
    for (const m of text.matchAll(/^cpu (\d+@\d*) (\d+)\s*$/gm)) out[m[1]!] = Number(m[2])

    return out
  }
  for (const m of text.matchAll(/^\s*(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]+\s+\d{4})\s+(\S+)\s+(.+?)\s*$/gm)) {
    const ms = psTime(m[3]!)
    // The program's own name, not a folder it is in.
    if (ms !== null && /^claude/i.test(m[4]!.split('/').at(-1)!)) out[`${m[1]}@${m[2]!.replace(/\s+/g, ' ')}`] = ms
  }

  return out
}

/** What a look's answer says; each part is null or empty where it does not say. */
export function readingOf(system: System, stdout: string): Reading {
  const text = stdout.replace(/\r\n/g, '\n')
  const cores = Number(/^cores (\d+)\s*$/m.exec(text)?.[1] ?? 0)
  const battery = system === 'windows' ? windowsBattery(text) : system === 'macos' ? macBattery(text) : linuxBattery(text)

  return { battery, cores: cores > 0 ? cores : null, cpu: cpuOf(system, text) }
}

/** Two looks closer than this say little: ps counts whole seconds. */
export const CPU_APART_MS = 5_000

/**
 * How much of the whole processor Claude's processes used between two looks, 0 to 100; null where that cannot be told.
 * One started since counts with all its time; one that ended since took its count with it.
 */
export function cpuShare(before: { at: number; reading: Reading } | null, now: { at: number; reading: Reading }): number | null {
  const { cores, cpu } = now.reading
  const elapsed = before ? now.at - before.at : 0
  if (!before || !cores || elapsed < CPU_APART_MS || !Object.keys(cpu).length || !Object.keys(before.reading.cpu).length) return null
  const used = Object.entries(cpu).reduce((n, [id, ms]) => n + Math.max(0, ms - (before.reading.cpu[id] ?? 0)), 0)

  return Math.min(100, (used / (elapsed * cores)) * 100)
}

// ── Power-saving mode ──

/** How far ahead of `now` a time may be that another window, or the look under way, has just written. */
const SKEW_MS = 60_000

/** Whether less than `ms` went by since `at`. A time still to come is none ago: the computer's clock was set back since. */
export const isWithin = (at: number, now: number, ms: number): boolean => now >= at && now - at < ms

/**
 * Whether what a look at the battery said at `at` (ms) still counts `now`. When in doubt it does not, and nothing is
 * held for it: neither after a while, nor where the clock was set back.
 */
export const isRecent = (at: number | null, now: number): boolean => at !== null && at - now <= SKEW_MS && now - at <= HOLD_KEPT_MS

/**
 * Whether a charge is one to warn of, on the board and in the band alike: below HOLD_BELOW, unless the computer is
 * plugged in, for then it is on its way up.
 */
export const isBatteryLow = (battery: Battery): boolean => battery.percent < HOLD_BELOW && battery.isPluggedIn !== true

/**
 * Whether new dispatches are held after a look at the battery, `wasHeld` before it (a hold still counting: isRecent).
 * The hold begins below HOLD_BELOW and only while the computer is known not to be plugged in; it ends at RESUME_AT:
 * plugging in does not end it by itself, for a computer at work may take more than its charger gives. Plugged in and
 * never held, any charge will do.
 */
export function holdAfter(wasHeld: boolean, battery: Battery): boolean {
  if (battery.percent >= RESUME_AT) return false

  return wasHeld || (battery.percent < HOLD_BELOW && battery.isPluggedIn === false)
}
