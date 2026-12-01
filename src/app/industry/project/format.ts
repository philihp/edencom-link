// How the project pages write a count, a percent and an ISK amount.
//
// Pure: no I/O.

// "2,160"
export const formatUnits = (n: number): string => n.toLocaleString('en-US', { maximumFractionDigits: 0 })

// A fraction as "57.3%". A whole number shows no decimal: "0%", "100%".
export const formatPercent = (fraction: number): string => {
  const percent = Math.round(fraction * 1000) / 10
  return `${Number.isInteger(percent) ? percent.toFixed(0) : percent.toFixed(1)}%`
}

// An ISK total in a short form: "10.4 bISK", "86.2 mISK", "950 kISK".
export const formatIskShort = (isk: number): string => {
  const v = Math.abs(isk)
  const sign = isk < 0 ? '−' : ''
  if (v >= 1e9) return `${sign}${(v / 1e9).toFixed(1)} bISK`
  if (v >= 1e6) return `${sign}${(v / 1e6).toFixed(1)} mISK`
  return `${sign}${(v / 1e3).toFixed(0)} kISK`
}

// "2 types have no price", or nothing when every type has one.
export const unpricedNote = (count: number): string | null =>
  count === 0 ? null : count === 1 ? '1 type has no price' : `${formatUnits(count)} types have no price`

// The UTC day of a timestamp: "2026-11-12".
export const formatDay = (iso: string): string => iso.slice(0, 10)
