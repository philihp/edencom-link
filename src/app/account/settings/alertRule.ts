// Pure rules of the alert-rule controls in settings
// (docs/discord-bot/08-configurable-alerts.md "Settings UI"): the short label
// of a rule, the ISK a player types, and the check of a new trade rule before
// it is written. The database checks the same shape again
// (notification_rule_params).

export type RuleParams = {
  kind: string
  side: string | null
  percentile: number | string | null
  min_isk: number | string | null
  include_corp: boolean
  contract_events?: string[] | null
}

const UNITS: Record<string, number> = { k: 1e3, m: 1e6, b: 1e9, t: 1e12 }

// "100m", "2.5b", "1,500,000", "750 k" → ISK; '' → null; anything else → NaN.
export const parseIsk = (text: string): number | null => {
  const clean = text.trim().toLowerCase().replaceAll(',', '').replaceAll(' ', '')
  if (clean === '') return null
  const match = /^(\d+(?:\.\d+)?)([kmbt]?)$/.exec(clean)
  if (!match) return Number.NaN
  return Number(match[1]) * (match[2] ? UNITS[match[2]] : 1)
}

const compact = (isk: number) => {
  const [div, unit] =
    isk >= 1e12 ? [1e12, 't'] : isk >= 1e9 ? [1e9, 'b'] : isk >= 1e6 ? [1e6, 'm'] : isk >= 1e3 ? [1e3, 'k'] : [1, '']
  return `${Number((isk / div).toFixed(2))}${unit ? ` ${unit}` : ''}`
}

const SIDE_LABEL: Record<string, string> = { sell: 'sells', buy: 'buys', both: 'buys and sells' }

const KIND_LABEL: Record<string, string> = {
  'mercenary-den': 'den reinforced',
  'structure-fuel': 'structure fuel under 7 days',
}

// "sells · 95th pct · ≥ 100 m · corp"
export const ruleLabel = (rule: RuleParams): string => {
  if (rule.kind === 'contract') {
    return [
      `contracts ${(rule.contract_events ?? []).join(', ')}`,
      Number(rule.min_isk ?? 0) > 0 ? `≥ ${compact(Number(rule.min_isk))}` : null,
      rule.include_corp ? 'corp' : null,
    ]
      .filter((part) => part !== null)
      .join(' · ')
  }
  if (rule.kind !== 'trade') return KIND_LABEL[rule.kind] ?? rule.kind
  return [
    SIDE_LABEL[rule.side ?? ''] ?? rule.side,
    rule.percentile == null ? null : `${Number(rule.percentile)}th pct`,
    rule.min_isk == null ? null : `≥ ${compact(Number(rule.min_isk))}`,
    rule.include_corp ? 'corp' : null,
  ]
    .filter((part) => part !== null)
    .join(' · ')
}

export type TradeRuleInput = {
  side: string
  percentile: string
  minIsk: string
  includeCorp: boolean
  channelId: string | null
}

export type TradeRuleRow = {
  kind: 'trade'
  side: 'buy' | 'sell' | 'both'
  percentile: number | null
  min_isk: number | null
  include_corp: boolean
  discord_channel_id: string | null
}

// A new trade rule from the form, or the reason it is refused.
export const tradeRuleOf = (input: TradeRuleInput): { row: TradeRuleRow } | { error: string } => {
  if (input.side !== 'buy' && input.side !== 'sell' && input.side !== 'both')
    return { error: 'Pick buys, sells or both' }
  const percentile = input.percentile.trim() === '' ? null : Number(input.percentile)
  if (percentile !== null && !(percentile >= 50 && percentile < 100)) {
    return { error: 'Percentile must be from 50 to 99.9' }
  }
  const minIsk = parseIsk(input.minIsk)
  if (minIsk !== null && !(minIsk >= 0)) return { error: 'ISK must be a number such as 100m or 2.5b' }
  if (percentile === null && minIsk === null) return { error: 'Set a percentile, an ISK floor or both' }
  return {
    row: {
      kind: 'trade',
      side: input.side,
      percentile: percentile === null ? null : Math.round(percentile * 10) / 10,
      min_isk: minIsk,
      include_corp: input.includeCorp,
      discord_channel_id: input.channelId,
    },
  }
}

export const CONTRACT_EVENTS = ['delivered', 'completed', 'failed'] as const

export type ContractRuleInput = {
  events: string[]
  minIsk: string
  includeCorp: boolean
  channelId: string | null
}

export type ContractRuleRow = {
  kind: 'contract'
  contract_events: string[]
  min_isk: number
  include_corp: boolean
  discord_channel_id: string | null
}

// A new contract rule from the form, or the reason it is refused. No ISK limit
// means every contract (0).
export const contractRuleOf = (input: ContractRuleInput): { row: ContractRuleRow } | { error: string } => {
  const events = CONTRACT_EVENTS.filter((event) => input.events.includes(event))
  if (events.length === 0) return { error: 'Pick delivered, completed or failed' }
  const minIsk = parseIsk(input.minIsk)
  if (minIsk !== null && !(minIsk >= 0)) return { error: 'ISK must be a number such as 100m or 2.5b' }
  return {
    row: {
      kind: 'contract',
      contract_events: events,
      min_isk: minIsk ?? 0,
      include_corp: input.includeCorp,
      discord_channel_id: input.channelId,
    },
  }
}
