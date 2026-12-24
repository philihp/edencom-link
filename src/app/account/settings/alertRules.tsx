'use client'

import { useState } from 'react'

import { Switch } from '@/app/switch'

import { createContractRule, createTradeRule, deleteNotificationRule, updateNotificationRule } from './actions'
import { CONTRACT_EVENTS, ruleLabel } from './alertRule'
import type { DiscordChannel } from './discord'
import Dot from './dot'
import styles from './settings.module.css'

export type NotificationRule = {
  id: string
  kind: string
  enabled: boolean
  discord_channel_id: string | null
  side: string | null
  percentile: number | string | null
  min_isk: number | string | null
  include_corp: boolean
  contract_events: string[] | null
}

const ALL = ''

const channelName = (channel: DiscordChannel) =>
  channel.channel_name ? `#${channel.channel_name}` : `channel ${channel.channel_id}`

const ChannelSelect = ({
  value,
  channels,
  disabled,
  onChange,
}: {
  value: string | null
  channels: DiscordChannel[]
  disabled?: boolean
  onChange: (channelId: string | null) => void
}) => (
  <select
    value={value ?? ALL}
    disabled={disabled}
    aria-label="channel"
    onChange={(event) => onChange(event.target.value || null)}
  >
    <option value={ALL}>all channels</option>
    {channels.map((channel) => (
      <option key={channel.id} value={channel.id}>
        {channelName(channel)}
      </option>
    ))}
  </select>
)

// The form for a new trade rule: side, percentile, ISK floor, corp wallets,
// channel.
const AddTradeRule = ({ channels, onError }: { channels: DiscordChannel[]; onError: (error: string) => void }) => {
  const [side, setSide] = useState('sell')
  const [percentile, setPercentile] = useState('95')
  const [minIsk, setMinIsk] = useState('')
  const [includeCorp, setIncludeCorp] = useState(false)
  const [channelId, setChannelId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const add = async () => {
    setBusy(true)
    onError('')
    const result = await createTradeRule({ side, percentile, minIsk, includeCorp, channelId })
    setBusy(false)
    if (result.error) onError(result.error)
  }

  return (
    <div className={`${styles.row} ${styles.rowWide}`}>
      <span className={styles.ruleForm}>
        <span className={styles.label}>large trade</span>
        <select value={side} aria-label="side" onChange={(event) => setSide(event.target.value)}>
          <option value="sell">sells</option>
          <option value="buy">buys</option>
          <option value="both">buys and sells</option>
        </select>
        <label>
          pct{' '}
          <input
            className={styles.ruleNumber}
            inputMode="decimal"
            value={percentile}
            onChange={(event) => setPercentile(event.target.value)}
          />
        </label>
        <label>
          ≥ ISK{' '}
          <input
            className={styles.ruleNumber}
            placeholder="100m"
            value={minIsk}
            onChange={(event) => setMinIsk(event.target.value)}
          />
        </label>
        <label>
          <input type="checkbox" checked={includeCorp} onChange={(event) => setIncludeCorp(event.target.checked)} />{' '}
          corp
        </label>
        <ChannelSelect value={channelId} channels={channels} onChange={setChannelId} />
        <button type="button" disabled={busy} onClick={add}>
          add
        </button>
      </span>
    </div>
  )
}

// The form for a new contract rule: events, ISK limit, corp contracts, channel.
const AddContractRule = ({ channels, onError }: { channels: DiscordChannel[]; onError: (error: string) => void }) => {
  const [events, setEvents] = useState<string[]>(['delivered'])
  const [minIsk, setMinIsk] = useState('')
  const [includeCorp, setIncludeCorp] = useState(false)
  const [channelId, setChannelId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const toggle = (event: string) =>
    setEvents((current) => (current.includes(event) ? current.filter((e) => e !== event) : [...current, event]))

  const add = async () => {
    setBusy(true)
    onError('')
    const result = await createContractRule({ events, minIsk, includeCorp, channelId })
    setBusy(false)
    if (result.error) onError(result.error)
  }

  return (
    <div className={`${styles.row} ${styles.rowWide}`}>
      <span className={styles.ruleForm}>
        <span className={styles.label}>contract</span>
        {CONTRACT_EVENTS.map((event) => (
          <label key={event}>
            <input type="checkbox" checked={events.includes(event)} onChange={() => toggle(event)} /> {event}
          </label>
        ))}
        <label>
          ≥ ISK{' '}
          <input
            className={styles.ruleNumber}
            placeholder="any"
            value={minIsk}
            onChange={(event) => setMinIsk(event.target.value)}
          />
        </label>
        <label>
          <input type="checkbox" checked={includeCorp} onChange={(event) => setIncludeCorp(event.target.checked)} />{' '}
          corp
        </label>
        <ChannelSelect value={channelId} channels={channels} onChange={setChannelId} />
        <button type="button" disabled={busy} onClick={add}>
          add
        </button>
      </span>
    </div>
  )
}

// The alert rules in the Discord panel (docs/discord-bot/08-configurable-alerts.md):
// one row per rule with its channel and a switch, then the form for a trade rule.
const AlertRules = ({ rules, channels }: { rules: NotificationRule[]; channels: DiscordChannel[] }) => {
  const [pending, setPending] = useState<string | null>(null)
  const [error, setError] = useState('')

  const run = async (id: string, action: () => Promise<{ error?: string }>) => {
    setPending(id)
    setError('')
    const result = await action()
    setPending(null)
    if (result.error) setError(result.error)
  }

  const live = channels.filter((channel) => !channel.disabled_at)

  return (
    <>
      {rules.map((rule) => (
        <div key={rule.id} className={`${styles.row} ${styles.rowSplit}`}>
          <span className={styles.value}>{ruleLabel(rule)}</span>
          <span className={styles.ruleControls}>
            <ChannelSelect
              value={rule.discord_channel_id}
              channels={live}
              disabled={pending === rule.id}
              onChange={(channelId) =>
                run(rule.id, () => updateNotificationRule(rule.id, { discord_channel_id: channelId }))
              }
            />
            <Switch
              on={rule.enabled}
              label={ruleLabel(rule)}
              pending={pending === rule.id}
              onToggle={() => run(rule.id, () => updateNotificationRule(rule.id, { enabled: !rule.enabled }))}
            />
            {(rule.kind === 'trade' || rule.kind === 'contract') && (
              <button
                type="button"
                className={`${styles.actButton} ${styles.dangerAct}`}
                disabled={pending === rule.id}
                onClick={() => run(rule.id, () => deleteNotificationRule(rule.id))}
              >
                remove
              </button>
            )}
          </span>
        </div>
      ))}
      <AddTradeRule channels={live} onError={setError} />
      <AddContractRule channels={live} onError={setError} />
      {error && (
        <div className={styles.feedback}>
          <Dot color="var(--danger)" response={error} />
        </div>
      )}
    </>
  )
}

export default AlertRules
