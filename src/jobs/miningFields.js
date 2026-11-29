// Pure mapping for the character-mining extract (docs/industry-flow/design.md
// section 3.1): ESI's mining ledger entries → character_mining rows.
//
// ESI sends one entry per (date, solar system, ore type) with the quantity
// mined that day. The table is keyed the same way, so one upsert row per key.
// Should ESI ever send a key twice in one listing, the quantities are summed:
// an upsert batch that names one key twice is refused by Postgres ("ON
// CONFLICT DO UPDATE command cannot affect row a second time").

import { groupBy, map, pipe, reduce, values } from 'ramda'

const keyOf = (e) => `${e.date}|${e.solar_system_id}|${e.type_id}`

const sumQuantities = reduce((total, e) => total + Number(e.quantity ?? 0), 0)

// (registration uuid, seen at ISO) → ESI entries → rows, one per key.
export const toMiningRows = (registration_id, seen_at) =>
  pipe(
    groupBy(keyOf),
    values,
    map((entries) => ({
      registration_id,
      date: entries[0].date,
      solar_system_id: entries[0].solar_system_id,
      type_id: entries[0].type_id,
      quantity: sumQuantities(entries),
      seen_at,
    }))
  )
