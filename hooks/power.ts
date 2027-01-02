// What this computer spends (T-159): its battery, and how much of the processor Claude's own processes used, as each
// system's own tools say it, and the power-saving mode's rule. Pure: meter.ts runs the commands. What cannot be read is
// null, never 0; and no system says how many watts a program draws, so nothing here claims it.

/** Power-saving mode holds new dispatches below this charge (percent) while the computer is not plugged in, or loses charge though it is (T-181) … */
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
 * a command line unharmed), and whole numbers alone (a decimal comma is some languages'). No command of a module either,
 * but .NET alone, and none is loaded by a name: where PowerShell has no list of the modules yet, it looks through every
 * one for a command, which can take longer than a look may (T-279).
 */
const WINDOWS = [
  "$PSModuleAutoLoadingPreference='None'",
  "$ErrorActionPreference='SilentlyContinue'",
  "([wmisearcher]'SELECT EstimatedChargeRemaining,BatteryStatus FROM Win32_Battery').Get()|%{'battery {0} {1}' -f $_.EstimatedChargeRemaining,$_.BatteryStatus}",
  "'cores {0}' -f [Environment]::ProcessorCount",
  "[Diagnostics.Process]::GetProcessesByName('claude')|%{'cpu {0}@{1} {2}' -f $_.Id,$_.StartTime.Ticks,[int64]$_.TotalProcessorTime.TotalMilliseconds}",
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

/** A folder written in full on a disk of this computer's: no share, and nothing read from where a program stands. */
const FOLDER = /^[A-Za-z]:(\\(?!\.\.?(\\|$))[^\\/:*?"<>|\u0000-\u001f]+)*\\?$/

/**
 * The command that takes one look; `systemRoot` is Windows' folder, for its own PowerShell by its full path, and
 * C:\Windows where it is not a plain one. PowerShell loads a command's module from wherever PSModulePath names (T-279),
 * and `$.process.run` can set a variable but take none away: the command itself names Windows' own modules first.
 */
export function commandFor(system: System, systemRoot = 'C:\\Windows'): string[] {
  if (system !== 'windows') return ['/bin/sh', '-c', system === 'macos' ? MACOS : LINUX]
  const home = `${(FOLDER.test(systemRoot) ? systemRoot : 'C:\\Windows').replace(/\\$/, '')}\\System32\\WindowsPowerShell\\v1.0`
  const own = `$env:PSModulePath='${`${home}\\Modules`.replaceAll("'", "''")}'`

  return [`${home}\\powershell.exe`, '-NoProfile', '-NonInteractive', '-Command', `${own};${WINDOWS}`]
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
 * plugged in and does not lose charge all the same.
 */
export const isBatteryLow = (battery: Battery, trend: Trend | null = null): boolean => battery.percent < HOLD_BELOW && (battery.isPluggedIn !== true || trend?.kind === 'falling')

/**
 * Whether new dispatches are held after a look at the battery, `wasHeld` before it (a hold still counting: isRecent).
 * The hold begins below HOLD_BELOW, while the computer is known not to be plugged in or its charge falls whatever the
 * plug says (T-181); it ends at RESUME_AT: plugging in does not end it by itself, for a computer at work may take more
 * than its charger gives. Plugged in, never held and not known to fall, any charge will do: the supply keeps up.
 */
export function holdAfter(wasHeld: boolean, battery: Battery, isFalling = false): boolean {
  if (battery.percent >= RESUME_AT) return false

  return wasHeld || (battery.percent < HOLD_BELOW && (battery.isPluggedIn === false || isFalling))
}

// ── Which way the charge goes (T-181) ──
//
// A supply too weak for the work lets the charge fall while the system says that it charges. So the charge itself is
// followed: a few readings are kept (meter.ts), and what they say is told here.

/** One reading that is kept. */
export type Charge = Battery & { at: number }
/** Which way the charge went over the last `minutes`, and by how many percent of a full battery (`change`, below 0: down). */
export type Trend = { kind: 'falling' | 'rising' | 'steady'; change: number; minutes: number }

const MINUTE = 60_000
/** A fall or a rise is this much, over this long at least; as measured, 9% in 32 minutes, it is known after some 11. */
const MOVE = 3
const MOVE_MS = 10 * MINUTE
/** A charge that keeps within this much for this long is steady; a move is looked for no further back than this first, where there are enough readings. */
const STEADY = 2
const BACK_MS = 30 * MINUTE
/** Then, for one too slow to show in that, as far back as readings are kept. */
const KEEP_MS = 3 * 60 * MINUTE
/** How far back a charge that is steady lately must not have drifted. */
const DRIFT_MS = 90 * MINUTE
/** A slow move takes so many readings: it is told by the mean of each third of them. */
const ENOUGH_SLOW = 6
/** From here on a computer that is plugged in is full: it loses a little until it is charged again, by design, which is no fall. */
const FULL = 95
/** Two readings further apart say nothing of what went on between them: the computer slept, or nobody looked. */
const GAP_MS = 60 * MINUTE
/** Fewer readings make no trend: one of them may be wrong. */
const ENOUGH = 3
/** More than this between two readings is no battery's doing, but a wrong one: so many percent, and so many more a minute. */
const isJump = (a: Charge, b: Charge) => Math.abs(a.percent - b.percent) > 5 + (1.5 * Math.abs(b.at - a.at)) / MINUTE

/** The readings without those that jump away from the ones before and after. Two that agree on the new charge are believed. */
function withoutJumps(list: readonly Charge[]): Charge[] {
  let kept: Charge[] = []
  list.forEach((one, i) => {
    const before = kept.at(-1)
    if (!before || !isJump(before, one)) kept.push(one)
    else if (list[i + 1] && !isJump(one, list[i + 1]!)) kept = [one]
  })

  return kept
}

/** The readings that speak of now, up to the last and `back` at most, if they are enough: with the plug as it is, and no long gap. One wrong word on the plug is passed over. */
function runOf(list: readonly Charge[], back: number): Charge[] {
  const last = list.at(-1)!
  const run = [last]
  for (let i = list.length - 2; i >= 0; i--) {
    let one = list[i]!
    if (one.isPluggedIn !== last.isPluggedIn) {
      one = list[--i]!
      if (!one || one.isPluggedIn !== last.isPluggedIn) break
    }
    if (run[0]!.at - one.at > GAP_MS || (last.at - run[0]!.at >= back && run.length > ENOUGH)) break
    run.unshift(one)
  }

  return run
}

const rangeOf = (run: readonly Charge[]) => Math.max(...run.map(one => one.percent)) - Math.min(...run.map(one => one.percent))
const meanOf = (run: readonly Charge[]) => run.reduce((n, one) => n + one.percent, 0) / run.length

/** Which way a run goes; null where that cannot be told. A move is nearly as much without its first reading, and without its last, and has not turned round. */
function kindOf(run: readonly Charge[]): Trend['kind'] | null {
  const elapsed = run.at(-1)!.at - run[0]!.at
  const all = run.map(one => one.percent)
  if (run.length < ENOUGH) return null
  if (elapsed >= BACK_MS && rangeOf(run) <= STEADY) return 'steady'
  /** `sign` 1 for a rise, -1 for a fall. */
  const isMove = (sign: 1 | -1) => {
    const up = all.map(percent => percent * sign)
    const last = up.at(-1)!

    return elapsed >= MOVE_MS && last - up[0]! >= MOVE && last - up[1]! >= MOVE - 1 && up.at(-2)! - up[0]! >= MOVE - 1 && last >= Math.max(...up) - 1
  }

  return isMove(-1) ? 'falling' : isMove(1) ? 'rising' : null
}

/** Each reading as the middle one of it and its two neighbours: one bad reading among them is gone. The first and the last stay as they are. */
const smoothed = (run: readonly Charge[]): Charge[] =>
  run.map((one, i) => (run[i - 1] && run[i + 1] ? { ...one, percent: [run[i - 1]!.percent, one.percent, run[i + 1]!.percent].sort((a, b) => a - b)[1]! } : one))

/**
 * A slow move that goes on, such as 3% an hour, over the shortest time that shows it; null for none. As much as any
 * other, neither its first reading nor its last makes it alone; and it goes on through each third of that time, by the
 * mean of the readings there: so neither one bad reading makes it, nor one that goes up and down by 1%, nor a move that
 * is over or has turned round.
 */
function slowMove(run: readonly Charge[]): Trend | null {
  const now = run.at(-1)!
  for (let i = run.length - ENOUGH_SLOW; i >= 0; i--) {
    const some = run.slice(i)
    const [first, second] = some as [Charge, Charge]
    const elapsed = now.at - first.at
    const change = now.percent - first.percent
    const sign = Math.sign(change)
    if (elapsed < BACK_MS || Math.abs(change) < MOVE) continue
    if (some.some(one => (now.percent - one.percent) * sign < -1)) continue
    if ((now.percent - second.percent) * sign < MOVE - 1 || (some.at(-2)!.percent - first.percent) * sign < MOVE - 1) continue
    const thirds = [0, 1, 2].map(k => some.filter(one => Math.min(2, Math.floor((3 * (one.at - first.at)) / elapsed)) === k))
    if (thirds.some(third => third.length < 2)) continue
    const [a, b, c] = thirds.map(meanOf) as [number, number, number]
    const [early, late] = [(b - a) * sign, (c - b) * sign]
    if (early < 0.5 || late < 0.5 || early + late < 2 || late < early / 3) continue

    return { kind: sign < 0 ? 'falling' : 'rising', change, minutes: Math.round(elapsed / MINUTE) }
  }

  return null
}

/** Whether a charge that is steady lately drifts one way all the same: as long as it kept within that much, its second half is off its first. Then it is not known to be steady. */
function isDrifting(run: readonly Charge[]): boolean {
  let from = run.length - 1
  while (from > 0 && run.at(-1)!.at - run[from - 1]!.at <= DRIFT_MS && rangeOf(run.slice(from - 1)) <= STEADY) from--
  const flat = run.slice(from)
  const half = Math.floor(flat.length / 2)
  if (!half) return false
  const off = Math.abs(meanOf(flat.slice(-half)) - meanOf(flat.slice(0, half)))

  return off > 1 || (off >= 0.75 && Math.abs(flat.at(-1)!.percent - flat[0]!.percent) >= STEADY)
}

/**
 * Which way the charge goes `now`, by it and the readings kept before; null where that is not known. One bad reading
 * neither makes a trend nor takes it away: where all of them say nothing, all but one may. The reading of now is never
 * the one left out, and one that jumps says nothing until the next.
 */
export function trendOf(kept: readonly Charge[], now: Charge): Trend | null {
  const list = withoutJumps([...kept.filter(one => one.at < now.at).sort((a, b) => a.at - b.at), now])
  if (list.at(-1) !== now) return null
  const run = runOf(list, BACK_MS)
  const told = (some: readonly Charge[]): Trend | null => {
    const kind = kindOf(some)

    return kind && { kind, change: now.percent - some[0]!.percent, minutes: Math.round((now.at - some[0]!.at) / MINUTE) }
  }
  const lately = () => {
    const whole = told(run)
    if (whole || run.length <= ENOUGH) return whole
    const found = run.slice(0, -1).flatMap((_, i) => told(run.filter((_one, j) => j !== i)) ?? [])

    return found.every(one => one.kind === found[0]!.kind) ? (found[0] ?? null) : null
  }
  const long = smoothed(runOf(list, KEEP_MS))
  const found = lately()
  const move = found?.kind === 'steady' ? slowMove(long) : (found ?? slowMove(long))
  if (move) return move.kind === 'falling' && now.percent >= FULL && now.isPluggedIn !== false ? null : move

  return found && isDrifting(long) ? null : found
}

/** A kept reading at least this much after the last: a row of them is enough to tell the trend, and few are kept. */
const KEEP_APART_MS = 4 * MINUTE

/** What to keep once `now` was read; null where it stays as it is. Readings of a time still to come (the clock was set back) go. */
export function keptWith(kept: readonly Charge[], now: Charge): Charge[] | null {
  const last = kept.at(-1)
  if (last && last.at <= now.at && now.at - last.at < KEEP_APART_MS && last.isPluggedIn === now.isPluggedIn) return null

  return [...kept.filter(one => one.at < now.at && now.at - one.at <= KEEP_MS), now]
}
