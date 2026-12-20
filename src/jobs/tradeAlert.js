// Pure side of trade alerts (docs/discord-bot/08-configurable-alerts.md
// "Trades"): the message text, and the outbox rows for one run's matches with
// the rate limit. Which trades match is SQL (notification_trade_matches());
// the I/O is tradeAlertNotification.js.
import { groupBy, map, splitAt, sum, values } from 'ramda'

// Individual alerts a rule may make in one hour; the rest of a run's matches
// fold into one digest.
export const MAX_TRADE_ALERTS_PER_HOUR = 5

// 4.12 b, 276 m, 950 k, 12 — the compact ISK figure players write.
export const formatIsk = (isk) => {
  const value = Number(isk)
  const abs = Math.abs(value)
  if (abs >= 1e12) return `${(value / 1e12).toFixed(2)} t`
  if (abs >= 1e9) return `${(value / 1e9).toFixed(2)} b`
  if (abs >= 1e6) return `${(value / 1e6).toFixed(1)} m`
  if (abs >= 1e3) return `${(value / 1e3).toFixed(0)} k`
  return value.toFixed(0)
}

// "top 5 %": the part of the window worth as much or more, rounded up so the
// largest trade never reads "top 0 %".
export const topPercent = (share) => (share == null ? null : Math.max(1, Math.ceil(Number(share) * 100)))

export const tradeSource = (transactionId) => `trade:${transactionId}`
export const tradeDigestSource = (ruleId, now) => `trade-digest:${ruleId}:${Math.floor(now.getTime() / 1000)}`

/**
 * @param {{
 *   match: { is_buy: boolean, quantity: number, value: number | string, top_share: number | string | null },
 *   typeName: string | null, typeId: number, placeName: string | null, ownerName: string | null,
 * }} args
 */
export const composeTradeAlert = ({ match, typeName, typeId, placeName, ownerName }) => {
  const verb = match.is_buy ? 'Bought' : 'Sold'
  const side = match.is_buy ? 'buys' : 'sells'
  const top = topPercent(match.top_share)
  const parts = [
    `${verb} ${Number(match.quantity).toLocaleString('en-US')} × ${typeName ?? `type ${typeId}`} for ${formatIsk(match.value)} ISK`,
    placeName ? ` at ${placeName}` : '',
    top === null ? '' : ` — top ${top} % of your ${side} (90 days)`,
    ownerName ? ` · ${ownerName}` : '',
  ]
  return { subject: match.is_buy ? 'Large buy' : 'Large sell', body: parts.join('') }
}

export const composeTradeDigest = (matches) =>
  `…and ${matches.length} more large trade${matches.length === 1 ? '' : 's'}, ${formatIsk(
    sum(map((m) => Number(m.value), matches))
  )} ISK in all`

// The outbox rows of one run. `matches` come from notification_trade_matches(),
// each rule's matches largest first; `targetsByRule` maps a rule id to its
// channels; `compose` gives a match its { subject, body }. Per rule, the first
// (5 − alerts it already made this hour) matches get a row each on each
// channel; the rest fold into one digest row per channel.
/**
 * @param {{
 *   matches: { transaction_id: number, rule_id: string, user_id: string, value: number | string, recent_alerts: number }[],
 *   targetsByRule: Map<string, { id: string, user_id: string }[]>,
 *   compose: (match: any) => { subject: string, body: string },
 *   now?: Date,
 * }} args
 */
export const planTradeAlerts = ({ matches, targetsByRule, compose, now = new Date() }) => {
  const scheduledAt = now.toISOString()
  const rowsFor = (rule_id, targets, source, subject, body) =>
    map(
      (target) => ({
        user_id: target.user_id,
        source,
        transport: 'discord',
        discord_channel_id: target.id,
        rule_id,
        subject,
        body,
        scheduled_at: scheduledAt,
      }),
      targets
    )

  return values(groupBy((m) => m.rule_id, matches)).flatMap((ruleMatches) => {
    const ruleId = ruleMatches[0].rule_id
    const targets = targetsByRule.get(ruleId) ?? []
    if (targets.length === 0) return []
    const room = Math.max(0, MAX_TRADE_ALERTS_PER_HOUR - (ruleMatches[0].recent_alerts ?? 0))
    const [single, rest] = splitAt(room, ruleMatches)
    const singles = single.flatMap((match) => {
      const { subject, body } = compose(match)
      return rowsFor(ruleId, targets, tradeSource(match.transaction_id), subject, body)
    })
    const digest =
      rest.length === 0
        ? []
        : rowsFor(ruleId, targets, tradeDigestSource(ruleId, now), 'Large trades', composeTradeDigest(rest))
    return [...singles, ...digest]
  })
}
