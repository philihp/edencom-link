// I/O side of trade alerts (docs/discord-bot/08-configurable-alerts.md
// "Trades"): ask notification_trade_matches() which of the trades a run just
// inserted an enabled trade rule matches, name them, plan the rows via the pure
// seam (tradeAlert.js) and insert them into the outbox. Called by the two
// wallet-transaction extracts after their upsert.
//
// Best-effort: any failure logs and answers 0, so an extract never fails on
// its alerts.
import { uniq } from 'ramda'

import { sudoSupabase } from '../supabase.js'
import { forEachSequential } from './lib.js'
import { ruleChannelTargets } from './ruleChannels.js'
import { sdeAnon } from './sdeAnon.js'
import { composeTradeAlert, planTradeAlerts } from './tradeAlert.js'

const mapOf = (rows, key, value) => new Map((rows ?? []).map((row) => [String(row[key]), row[value]]))

// Names for the message. A failed lookup leaves the id; an alert with a raw id
// beats no alert.
const selectNames = async (matches, scope) => {
  const sde = sdeAnon()
  const typeIds = uniq(matches.map((m) => m.type_id))
  const placeIds = uniq(matches.map((m) => m.location_id))
  const [types, stations, structures, owners] = await Promise.all([
    sde ? sde.from('sde_named_type').select('type_id, name').in('type_id', typeIds) : { data: [] },
    sde ? sde.from('sde_station').select('station_id, name').in('station_id', placeIds) : { data: [] },
    sudoSupabase.from('universe_structure').select('structure_id, name').in('structure_id', placeIds),
    scope === 'corp'
      ? sudoSupabase
          .from('corporation')
          .select('corporation_id, name')
          .in('corporation_id', uniq(matches.map((m) => m.corporation_id)))
      : sudoSupabase
          .from('registration')
          .select('id, name')
          .in('id', uniq(matches.map((m) => m.registration_id))),
  ])
  return {
    types: mapOf(types.data, 'type_id', 'name'),
    places: new Map([...mapOf(stations.data, 'station_id', 'name'), ...mapOf(structures.data, 'structure_id', 'name')]),
    owners: scope === 'corp' ? mapOf(owners.data, 'corporation_id', 'name') : mapOf(owners.data, 'id', 'name'),
  }
}

// Each matched rule's live channels.
const selectTargetsByRule = async (matches) => {
  const ruleIds = uniq(matches.map((m) => m.rule_id))
  const userIds = uniq(matches.map((m) => m.user_id))
  const [{ data: rules, error: ruleError }, { data: channels, error: channelError }] = await Promise.all([
    sudoSupabase.from('notification_rule').select('id, user_id, discord_channel_id').in('id', ruleIds),
    sudoSupabase.from('discord_channel').select('id, user_id').in('user_id', userIds).is('disabled_at', null),
  ])
  if (ruleError) throw ruleError
  if (channelError) throw channelError
  return new Map((rules ?? []).map((rule) => [rule.id, ruleChannelTargets(rule, channels ?? [])]))
}

/** @param {'character' | 'corp'} scope */
export const enqueueTradeAlerts = async (tag, scope, transactionIds, now = new Date()) => {
  if (transactionIds.length === 0) return 0
  try {
    const { data: matches, error } = await sudoSupabase.rpc('notification_trade_matches', {
      p_scope: scope,
      p_transaction_ids: transactionIds,
    })
    if (error) throw error
    if (!matches || matches.length === 0) return 0

    const [names, targetsByRule] = await Promise.all([selectNames(matches, scope), selectTargetsByRule(matches)])
    const compose = (match) =>
      composeTradeAlert({
        match,
        typeId: match.type_id,
        typeName: names.types.get(String(match.type_id)) ?? null,
        placeName: names.places.get(String(match.location_id)) ?? null,
        ownerName: names.owners.get(String(scope === 'corp' ? match.corporation_id : match.registration_id)) ?? null,
      })
    const rows = planTradeAlerts({ matches, targetsByRule, compose, now })

    // Per-row inserts: a 23505 (the pending unique index — this trade is
    // already queued on that channel) is success, as for dens and fuel.
    let inserted = 0
    await forEachSequential(rows, async (row) => {
      const { error: insertError } = await sudoSupabase.from('notification').insert(row)
      if (insertError && insertError.code !== '23505') throw insertError
      if (!insertError) inserted += 1
    })
    return inserted
  } catch (error) {
    console.log(`[${tag}] trade alerts failed (${error?.message ?? error}); no alert`)
    return 0
  }
}
