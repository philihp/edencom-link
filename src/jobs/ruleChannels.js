// Pure: which channels hear an alert of one kind, given the enabled rules of
// that kind and the live channels of their accounts
// (docs/discord-bot/08-configurable-alerts.md). A rule with no channel goes to
// every live channel of its account; a rule on one channel goes there only
// while that channel is live. One target per (account, channel), carrying the
// rule that put it there, so detection can stamp `notification.rule_id`.
import { filter, uniqBy } from 'ramda'

/**
 * @typedef {{ id: string, user_id: string, discord_channel_id: string | null }} Rule
 * @typedef {{ id: string, user_id: string }} Channel
 * @typedef {{ id: string, user_id: string, rule_id: string }} Target
 */

/** @type {(rule: Rule, channels: Channel[]) => Target[]} */
export const ruleChannelTargets = (rule, channels) =>
  filter(
    (channel) =>
      channel.user_id === rule.user_id && (rule.discord_channel_id === null || rule.discord_channel_id === channel.id),
    channels
  ).map((channel) => ({ id: channel.id, user_id: channel.user_id, rule_id: rule.id }))

/** @type {(rules: Rule[], channels: Channel[]) => Target[]} */
export const ruleTargets = (rules, channels) =>
  uniqBy(
    (target) => `${target.user_id}:${target.id}`,
    rules.flatMap((rule) => ruleChannelTargets(rule, channels))
  )
