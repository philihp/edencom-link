'use client'

import { useState } from 'react'

import { Switch } from '@/app/switch'

import { updateNotificationRule } from './actions'
import type { DiscordChannel } from './discord'
import Dot from './dot'
import styles from './settings.module.css'

export type NotificationRule = {
  id: string
  kind: string
  enabled: boolean
  discord_channel_id: string | null
}

const KIND_LABEL: Record<string, string> = {
  'mercenary-den': 'den reinforced',
  'structure-fuel': 'structure fuel under 7 days',
}

const ALL = ''

const channelName = (channel: DiscordChannel) =>
  channel.channel_name ? `#${channel.channel_name}` : `channel ${channel.channel_id}`

// The alert rules in the Discord panel (docs/discord-bot/08-configurable-alerts.md):
// one row per rule with its channel and a switch.
const AlertRules = ({ rules, channels }: { rules: NotificationRule[]; channels: DiscordChannel[] }) => {
  const [pending, setPending] = useState<string | null>(null)
  const [error, setError] = useState('')

  const update = async (id: string, change: { enabled?: boolean; discord_channel_id?: string | null }) => {
    setPending(id)
    setError('')
    const result = await updateNotificationRule(id, change)
    setPending(null)
    if (result.error) setError(result.error)
  }

  const live = channels.filter((channel) => !channel.disabled_at)

  return (
    <>
      {rules.map((rule) => (
        <div key={rule.id} className={`${styles.row} ${styles.rowSplit}`}>
          <span className={styles.value}>{KIND_LABEL[rule.kind] ?? rule.kind}</span>
          <span className={styles.ruleControls}>
            <select
              value={rule.discord_channel_id ?? ALL}
              disabled={pending === rule.id}
              aria-label="channel"
              onChange={(event) => update(rule.id, { discord_channel_id: event.target.value || null })}
            >
              <option value={ALL}>all channels</option>
              {live.map((channel) => (
                <option key={channel.id} value={channel.id}>
                  {channelName(channel)}
                </option>
              ))}
            </select>
            <Switch
              on={rule.enabled}
              label={KIND_LABEL[rule.kind] ?? rule.kind}
              pending={pending === rule.id}
              onToggle={() => update(rule.id, { enabled: !rule.enabled })}
            />
          </span>
        </div>
      ))}
      {error && (
        <div className={styles.feedback}>
          <Dot color="var(--danger)" response={error} />
        </div>
      )}
    </>
  )
}

export default AlertRules
