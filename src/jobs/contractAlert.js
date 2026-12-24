// Pure side of contract alerts (docs/discord-bot/08-configurable-alerts.md
// "Contracts"): which status moves are events, what a contract is worth,
// which rules an event matches, the message text and the outbox rows with the
// rate limit. The I/O is contractAlertNotification.js.
import { groupBy, includes, map, splitAt, values } from 'ramda'

import { formatIsk, MAX_TRADE_ALERTS_PER_HOUR } from './tradeAlert.js'

// The same limit as trade alerts: 5 single alerts per rule per hour, then one
// digest.
export const MAX_CONTRACT_ALERTS_PER_HOUR = MAX_TRADE_ALERTS_PER_HOUR

// A rule never alerts for an event older than this ("Backfill").
export const MAX_EVENT_AGE_MS = 24 * 60 * 60 * 1000

const FINISHED = ['finished', 'finished_issuer', 'finished_contractor']
const TRADED = ['item_exchange', 'auction']

// The event of a move to `toStatus`, or null. The "from" status does not
// matter: a courier accepted and delivered between two pulls goes straight
// from outstanding to finished.
/** @type {(type: string, toStatus: string) => 'delivered' | 'completed' | 'failed' | null} */
export const contractEvent = (type, toStatus) => {
  if (type === 'courier' && includes(toStatus, FINISHED)) return 'delivered'
  if (type === 'courier' && toStatus === 'failed') return 'failed'
  if (includes(type, TRADED) && includes(toStatus, FINISHED)) return 'completed'
  return null
}

// What a contract is worth: a courier's collateral (about the value of the
// cargo; the reward is small), else the ISK that changed hands.
export const contractValue = (contract) =>
  contract.type === 'courier'
    ? Number(contract.collateral ?? 0)
    : Number(contract.price ?? 0) + Number(contract.reward ?? 0)

export const contractSource = (contractId, event) => `contract:${contractId}:${event}`
export const contractDigestSource = (ruleId, now) => `contract-digest:${ruleId}:${Math.floor(now.getTime() / 1000)}`

// Does this enabled contract rule of the account hear this event? Its events
// name it, the value reaches its limit, the event is after the rule was made
// and not older than a day, and a corporation's contract needs include_corp.
/**
 * @param {{ contract_events: string[], min_isk: number | string, include_corp: boolean, created_at: string }} rule
 * @param {{ event: string, value: number, at: string }} alert
 * @param {'character' | 'corp'} scope
 */
export const ruleHears = (rule, alert, scope, now = new Date()) => {
  const at = new Date(alert.at).getTime()
  return (
    includes(alert.event, rule.contract_events ?? []) &&
    alert.value >= Number(rule.min_isk ?? 0) &&
    at >= new Date(rule.created_at).getTime() &&
    at >= now.getTime() - MAX_EVENT_AGE_MS &&
    (scope === 'character' || rule.include_corp === true)
  )
}

const SUBJECT = { delivered: 'Courier delivered', failed: 'Courier failed', completed: 'Contract completed' }

/**
 * @param {{
 *   alert: { event: 'delivered' | 'completed' | 'failed', value: number, contract: { type: string, title: string | null, reward: number | string | null } },
 *   startName: string | null, endName: string | null, ownerName: string | null,
 * }} args
 */
export const composeContractAlert = ({ alert, startName, endName, ownerName }) => {
  const { contract, event, value } = alert
  const title = contract.title?.trim() ? ` "${contract.title.trim()}"` : ''
  const owner = ownerName ? ` · ${ownerName}` : ''
  if (contract.type === 'courier') {
    const route = startName || endName ? ` ${startName ?? '?'} → ${endName ?? '?'}` : ''
    const reward = contract.reward == null ? '' : `, reward ${formatIsk(contract.reward)} ISK`
    return {
      subject: SUBJECT[event],
      body: `${SUBJECT[event]}${title}:${route}, collateral ${formatIsk(value)} ISK${reward}${owner}`,
    }
  }
  const kind = contract.type === 'auction' ? 'auction' : 'item exchange'
  const place = startName ? ` at ${startName}` : ''
  return {
    subject: SUBJECT[event],
    body: `${SUBJECT[event]}${title}: ${kind} for ${formatIsk(value)} ISK${place}${owner}`,
  }
}

export const composeContractDigest = (count) => `…and ${count} more contract alert${count === 1 ? '' : 's'} this hour`

// The outbox rows of one run. `matches` = [{ rule_id, user_id, source, alert }]
// (each rule's matches largest first); `targetsByRule` maps a rule id to its
// channels; `recentByRule` to the alerts it made in the last hour; `seen`
// holds `<user_id>:<source>` already in the outbox (sent or not), so a
// contract between two of the account's characters, seen by both, alerts once.
/**
 * @param {{
 *   matches: { rule_id: string, user_id: string, source: string, alert: any }[],
 *   targetsByRule: Map<string, { id: string, user_id: string }[]>,
 *   recentByRule?: Map<string, number>,
 *   seen?: Set<string>,
 *   compose: (alert: any) => { subject: string, body: string },
 *   now?: Date,
 * }} args
 */
export const planContractAlerts = ({
  matches,
  targetsByRule,
  recentByRule = new Map(),
  seen = new Set(),
  compose,
  now = new Date(),
}) => {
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

  const fresh = matches.filter((m) => !seen.has(`${m.user_id}:${m.source}`))
  return values(groupBy((m) => m.rule_id, fresh)).flatMap((ruleMatches) => {
    const ruleId = ruleMatches[0].rule_id
    const targets = targetsByRule.get(ruleId) ?? []
    if (targets.length === 0) return []
    const room = Math.max(0, MAX_CONTRACT_ALERTS_PER_HOUR - (recentByRule.get(ruleId) ?? 0))
    const [single, rest] = splitAt(room, ruleMatches)
    const singles = single.flatMap((match) => {
      const { subject, body } = compose(match.alert)
      return rowsFor(ruleId, targets, match.source, subject, body)
    })
    const digest =
      rest.length === 0
        ? []
        : rowsFor(ruleId, targets, contractDigestSource(ruleId, now), 'Contracts', composeContractDigest(rest.length))
    return [...singles, ...digest]
  })
}

// Each rule's matches among one run's alerts, largest first.
/**
 * @param {{ id: string, user_id: string }[] & any[]} rules
 * @param {{ contract_id: number, event: string, value: number, at: string }[] & any[]} alerts
 * @param {'character' | 'corp'} scope
 */
export const matchContractRules = (rules, alerts, scope, now = new Date()) =>
  rules.flatMap((rule) =>
    alerts
      .filter((alert) => ruleHears(rule, alert, scope, now))
      .sort((a, b) => b.value - a.value)
      .map((alert) => ({
        rule_id: rule.id,
        user_id: rule.user_id,
        source: contractSource(alert.contract_id, alert.event),
        alert,
      }))
  )
