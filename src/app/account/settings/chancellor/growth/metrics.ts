import { countBy, filter, findIndex, length, map, pluck, prop, propEq, reduce, sortBy, sum, times } from 'ramda'

// The pure fold behind /account/settings/chancellor/growth, over what the
// service-role-only growth_metrics() answers. Days are UTC 'YYYY-MM-DD'.

export type SignInWay = 'email' | 'eve' | 'gice' | 'discord'

export type GrowthAccount = {
  created: string
  last_sign_in: string | null
  characters: number
  via: SignInWay
}

export type GrowthScope = { scope: string; characters: number; accounts: number }

export type GrowthData = {
  accounts: GrowthAccount[]
  characters: { day: string; n: number }[]
  tokens: number
  scopes: GrowthScope[]
}

const DAY_MS = 86_400_000

const toDay = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const dayMs = (day: string) => Date.parse(`${day}T00:00:00Z`)

export const addDays = (day: string, n: number) => toDay(dayMs(day) + n * DAY_MS)

/** The Monday that starts the UTC week holding `day`. */
export const weekOf = (day: string) => addDays(day, -((new Date(dayMs(day)).getUTCDay() + 6) % 7))

export type Summary = {
  accounts: number
  characters: number
  withCharacters: number
  meanCharacters: number
  medianCharacters: number
  new30: number
  active30: number
}

const median = (xs: number[]) => {
  const sorted = sortBy((x) => x, xs)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length === 0 ? 0 : sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

/** Head counts. Mean and median count only accounts that link a character. */
export const summarize = (accounts: GrowthAccount[], today: string): Summary => {
  const since = addDays(today, -29)
  const linked = filter((n: number) => n > 0, pluck('characters', accounts))
  return {
    accounts: accounts.length,
    characters: sum(pluck('characters', accounts)),
    withCharacters: linked.length,
    meanCharacters: linked.length ? sum(linked) / linked.length : 0,
    medianCharacters: median(linked),
    new30: length(filter((a: GrowthAccount) => a.created >= since, accounts)),
    active30: length(filter((a: GrowthAccount) => a.last_sign_in != null && a.last_sign_in >= since, accounts)),
  }
}

export type Week = { week: string; accounts: number; characters: number; totalAccounts: number }

/**
 * New accounts and new characters in each of the last `weeks` UTC weeks, the
 * last one being the week of `today`, with the running account total at the
 * end of each week (accounts made before the window included).
 */
export const weekly = (data: Pick<GrowthData, 'accounts' | 'characters'>, today: string, weeks: number): Week[] => {
  const first = addDays(weekOf(today), -7 * (weeks - 1))
  const accountsBy = countBy(weekOf, pluck('created', data.accounts))
  const charactersBy = reduce(
    (acc, { day, n }) => ({ ...acc, [weekOf(day)]: (acc[weekOf(day)] ?? 0) + n }),
    {} as Record<string, number>,
    data.characters
  )
  const before = length(filter((a: GrowthAccount) => a.created < first, data.accounts))
  return reduce(
    (acc: Week[], i: number) => {
      const week = addDays(first, 7 * i)
      const added = accountsBy[week] ?? 0
      const prior = acc.length ? acc[acc.length - 1].totalAccounts : before
      return [...acc, { week, accounts: added, characters: charactersBy[week] ?? 0, totalAccounts: prior + added }]
    },
    [],
    times((i) => i, weeks)
  )
}

export type Bucket = { label: string; accounts: number }

const BUCKETS: { label: string; min: number; max: number }[] = [
  { label: '0', min: 0, max: 0 },
  { label: '1', min: 1, max: 1 },
  { label: '2', min: 2, max: 2 },
  { label: '3', min: 3, max: 3 },
  { label: '4–5', min: 4, max: 5 },
  { label: '6–9', min: 6, max: 9 },
  { label: '10–19', min: 10, max: 19 },
  { label: '20+', min: 20, max: Infinity },
]

/** Accounts by how many characters each links. */
export const characterBuckets = (accounts: GrowthAccount[]): Bucket[] =>
  map(
    ({ label, min, max }) => ({
      label,
      accounts: length(filter((a: GrowthAccount) => a.characters >= min && a.characters <= max, accounts)),
    }),
    BUCKETS
  )

export const SIGN_IN_WAYS: { via: SignInWay; label: string }[] = [
  { via: 'email', label: 'Email' },
  { via: 'eve', label: 'EVE SSO' },
  { via: 'gice', label: 'GICE' },
  { via: 'discord', label: 'Discord' },
]

/** Accounts by how they sign in, in SIGN_IN_WAYS order. */
export const signInWays = (accounts: GrowthAccount[]) => {
  const counts = countBy(prop('via'), accounts) as Record<string, number>
  return map(({ via, label }) => ({ via, label, accounts: counts[via] ?? 0 }), SIGN_IN_WAYS)
}

export type ScopeRow = GrowthScope & { name: string; share: number; optIn: boolean; known: boolean }

/**
 * One row per scope: the scopes the app asks for in their catalogue order
 * (zero rows kept, so a scope nobody grants shows), then any scope a token
 * carries that the catalogue no longer lists. `share` is of all tokens.
 */
export const scopeRows = (
  scopes: GrowthScope[],
  catalogue: { scope: string; name: string; optIn?: boolean }[],
  tokens: number
): ScopeRow[] => {
  const found = (scope: string) => scopes.find(propEq(scope, 'scope'))
  const share = (n: number) => (tokens ? n / tokens : 0)
  const listed = map(({ scope, name, optIn }) => {
    const hit = found(scope)
    const characters = hit?.characters ?? 0
    return {
      scope,
      name,
      characters,
      accounts: hit?.accounts ?? 0,
      share: share(characters),
      optIn: !!optIn,
      known: true,
    }
  }, catalogue)
  const unknown = map(
    (s: GrowthScope) => ({ ...s, name: s.scope, share: share(s.characters), optIn: false, known: false }),
    filter((s: GrowthScope) => findIndex(propEq(s.scope, 'scope'), catalogue) < 0, scopes)
  )
  return [...listed, ...unknown]
}
