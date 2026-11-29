import { characterMining } from '../esi.js'
import { sudoSupabase } from '../supabase.js'
import { cli, fetchAllPages, forEachCharacter } from './lib.js'
import { toMiningRows } from './miningFields.js'

const TAG = 'character-mining'
export const SCOPE = 'esi-industry.read_character_mining.v1'

// GET /characters/{id}/mining/ → character_mining (docs/industry-flow/design.md
// section 3.1). ESI keeps 30 days. A day's quantity grows while the day is
// still open, so each run overwrites the rows it sees; a day that left ESI's
// window keeps its last figure, and nothing is ever deleted. Paged, so
// unconditional (no ETag — see the conditional-request note in src/esi.js).
export const runCharacterMining = ({ registrationIds } = {}) =>
  forEachCharacter(
    TAG,
    { scope: SCOPE, registrationIds },
    async ({ access_token, characterID, registration_id, name }) => {
      const entries = await fetchAllPages((page) => characterMining(access_token, characterID, page))
      const rows = toMiningRows(registration_id, new Date().toISOString())(entries)
      if (rows.length > 0) {
        const { error } = await sudoSupabase
          .from('character_mining')
          .upsert(rows, { onConflict: 'registration_id,date,solar_system_id,type_id' })
        if (error) throw error
      }
      console.log(`[${TAG}] ${name} ${registration_id} (${characterID}): ${rows.length} ledger rows`)
    }
  )

cli(import.meta.url, TAG, runCharacterMining)
