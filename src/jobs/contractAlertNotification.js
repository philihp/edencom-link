// I/O side of contract alerts (docs/discord-bot/08-configurable-alerts.md
// "Contracts"): from the status moves a run of character-contracts or
// corp-contracts just wrote, find the enabled contract rules that hear them,
// name the places and the owner, plan the rows via the pure seam
// (contractAlert.js) and insert them into the outbox.
//
// Best-effort: any failure logs and answers 0, so an extract never fails on
// its alerts.
import { uniq } from 'ramda'

import { sudoSupabase } from '../supabase.js'
import {
  contractEvent,
  contractValue,
  matchContractRules,
  planContractAlerts,
  composeContractAlert,
} from './contractAlert.js'
import { forEachSequential } from './lib.js'
import { ruleChannelTargets } from './ruleChannels.js'
import { sdeAnon } from './sdeAnon.js'

const mapOf = (rows, key, value) => new Map((rows ?? []).map((row) => [String(row[key]), row[value]]))

const must = ({ data, error }) => {
  if (error) throw error
  return data ?? []
}

// The accounts that hear an owner's contracts: the account of a registration,
// or every account with a character in the corporation.
const selectAudience = async (scope, ownerId) =>
  uniq(
    must(
      scope === 'corp'
        ? await sudoSupabase.from('registration').select('user_id').eq('corporation_id', ownerId)
        : await sudoSupabase.from('registration').select('user_id').eq('id', ownerId)
    )
      .map((row) => row.user_id)
      .filter(Boolean)
  )

const selectNames = async (contracts, scope, ownerId) => {
  const sde = sdeAnon()
  const placeIds = uniq(contracts.flatMap((c) => [c.start_location_id, c.end_location_id]).filter((id) => id != null))
  const [stations, structures, owner] = await Promise.all([
    sde && placeIds.length
      ? sde.from('sde_station').select('station_id, name').in('station_id', placeIds)
      : { data: [] },
    placeIds.length
      ? sudoSupabase.from('universe_structure').select('structure_id, name').in('structure_id', placeIds)
      : { data: [] },
    scope === 'corp'
      ? sudoSupabase.from('corporation').select('name').eq('corporation_id', ownerId).maybeSingle()
      : sudoSupabase.from('registration').select('name').eq('id', ownerId).maybeSingle(),
  ])
  return {
    places: new Map([...mapOf(stations.data, 'station_id', 'name'), ...mapOf(structures.data, 'structure_id', 'name')]),
    ownerName: owner.data?.name ?? null,
  }
}

/**
 * @param {string} tag
 * @param {'character' | 'corp'} scope
 * @param {string | number} ownerId registration uuid, or corporation id
 * @param {{ contract_id: number, from_status: string, to_status: string, at: string }[]} moves
 */
export const enqueueContractAlerts = async (tag, scope, ownerId, moves, now = new Date()) => {
  if (!moves?.length) return 0
  try {
    const table = scope === 'corp' ? 'corp_contract' : 'character_contract'
    const ownerColumn = scope === 'corp' ? 'corporation_id' : 'registration_id'
    const contracts = must(
      await sudoSupabase
        .from(table)
        .select('contract_id, type, title, price, reward, collateral, start_location_id, end_location_id')
        .eq(ownerColumn, ownerId)
        .in(
          'contract_id',
          moves.map((m) => m.contract_id)
        )
    )
    const byId = new Map(contracts.map((c) => [String(c.contract_id), c]))
    const alerts = moves.flatMap((move) => {
      const contract = byId.get(String(move.contract_id))
      const event = contract ? contractEvent(contract.type, move.to_status) : null
      return event
        ? [{ contract_id: move.contract_id, event, at: move.at, value: contractValue(contract), contract }]
        : []
    })
    if (alerts.length === 0) return 0

    const userIds = await selectAudience(scope, ownerId)
    if (userIds.length === 0) return 0
    const rules = must(
      await sudoSupabase
        .from('notification_rule')
        .select('id, user_id, discord_channel_id, contract_events, min_isk, include_corp, created_at')
        .eq('kind', 'contract')
        .eq('enabled', true)
        .in('user_id', userIds)
    )
    const matches = matchContractRules(rules, alerts, scope, now)
    if (matches.length === 0) return 0

    const ruleIds = uniq(matches.map((m) => m.rule_id))
    const hourAgo = new Date(now.getTime() - 60 * 60 * 1000).toISOString()
    const [channels, recent, earlier, names] = await Promise.all([
      sudoSupabase
        .from('discord_channel')
        .select('id, user_id')
        .in('user_id', userIds)
        .is('disabled_at', null)
        .then(must),
      sudoSupabase
        .from('notification')
        .select('rule_id, source')
        .in('rule_id', ruleIds)
        .gte('created_at', hourAgo)
        .then(must),
      sudoSupabase
        .from('notification')
        .select('user_id, source')
        .in('user_id', userIds)
        .in('source', uniq(matches.map((m) => m.source)))
        .then(must),
      selectNames(contracts, scope, ownerId),
    ])

    const targetsByRule = new Map(rules.map((rule) => [rule.id, ruleChannelTargets(rule, channels)]))
    // Count alerts, not rows: one alert on two channels is two rows.
    const recentByRule = new Map(
      ruleIds.map((id) => [id, uniq(recent.filter((r) => r.rule_id === id).map((r) => r.source)).length])
    )
    const seen = new Set(earlier.map((row) => `${row.user_id}:${row.source}`))
    const compose = (alert) =>
      composeContractAlert({
        alert,
        startName: names.places.get(String(alert.contract.start_location_id)) ?? null,
        endName: names.places.get(String(alert.contract.end_location_id)) ?? null,
        ownerName: names.ownerName,
      })
    const rows = planContractAlerts({ matches, targetsByRule, recentByRule, seen, compose, now })

    // Per-row inserts: a 23505 (the pending unique index) is success.
    let inserted = 0
    await forEachSequential(rows, async (row) => {
      const { error } = await sudoSupabase.from('notification').insert(row)
      if (error && error.code !== '23505') throw error
      if (!error) inserted += 1
    })
    return inserted
  } catch (error) {
    console.log(`[${tag}] contract alerts failed (${error?.message ?? error}); no alert`)
    return 0
  }
}
