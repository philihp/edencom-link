// I/O side of the alert rules (docs/discord-bot/08-configurable-alerts.md):
// the channels that hear an alert of one kind for some accounts, from their
// enabled rules of that kind and their live channels. The pure expansion is
// ruleTargets (ruleChannels.js).
//
// Best-effort, like the alerts themselves: a failed read logs and answers no
// targets, so an extract never fails on its alerts.
import { sudoSupabase } from '../supabase.js'
import { ruleTargets } from './ruleChannels.js'

/** @returns {Promise<{ id: string, user_id: string, rule_id: string }[]>} */
export const selectRuleTargets = async (kind, userIds) => {
  if (userIds.length === 0) return []

  const { data: rules, error: ruleError } = await sudoSupabase
    .from('notification_rule')
    .select('id, user_id, discord_channel_id')
    .eq('kind', kind)
    .eq('enabled', true)
    .in('user_id', userIds)
  if (ruleError) {
    console.log(`[notification-rules] ${kind}: reading rules failed (${ruleError.message}); no alert`)
    return []
  }
  if ((rules ?? []).length === 0) return []

  const { data: channels, error: channelError } = await sudoSupabase
    .from('discord_channel')
    .select('id, user_id')
    .in('user_id', userIds)
    .is('disabled_at', null)
  if (channelError) {
    console.log(`[notification-rules] ${kind}: reading channels failed (${channelError.message}); no alert`)
    return []
  }

  return ruleTargets(rules, channels ?? [])
}
