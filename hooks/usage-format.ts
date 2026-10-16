// Pure helpers: how a usage figure reads on the band.

const BAR_CELLS = 10
const WARN_AT = 70
export const ALERT_AT = 90
// Korea keeps no daylight saving time, so KST is always UTC+9.
const KST_OFFSET_MS = 9 * 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000

const NAMES: Record<string, string> = { five_hour: '5h', seven_day: '7d' }

export const label = (kind: string) => NAMES[kind] ?? kind

export const bar = (percent: number) => {
  const filled = Math.min(BAR_CELLS, Math.max(0, Math.floor(percent / BAR_CELLS)))

  return '█'.repeat(filled) + '░'.repeat(BAR_CELLS - filled)
}

export const tone = (percent: number) =>
  percent >= ALERT_AT ? 'error' : percent >= WARN_AT ? 'warning' : 'success'

const pad = (n: number) => String(n).padStart(2, '0')

// within a day: the KST clock time; further off: the KST month/day
export const formatReset = (iso: string, now: number) => {
  const at = Date.parse(iso)
  if (Number.isNaN(at)) return undefined
  const kst = new Date(at + KST_OFFSET_MS)

  return at - now < DAY_MS
    ? `${pad(kst.getUTCHours())}:${pad(kst.getUTCMinutes())}`
    : `${pad(kst.getUTCMonth() + 1)}/${pad(kst.getUTCDate())}`
}

// one stacked line: name, bar and percent in fixed columns so the lines align
export const row = (name: string, percent: number) =>
  `${name.padEnd(3)} ${bar(percent)} ${String(Math.round(percent)).padStart(3)}%`
