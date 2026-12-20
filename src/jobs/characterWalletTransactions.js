import { transactions } from '../esi.js'
import { recordEsiConditional } from '../observability.js'
import { getEsiEtag, putEsiEtag, sudoSupabase } from '../supabase.js'
import { kickDiscordSender } from './discordSenderKick.js'
import { cli, forEachCharacter } from './lib.js'
import { enqueueTradeAlerts } from './tradeAlertNotification.js'

const TAG = 'character-wallet-transactions'
const SCOPE = 'esi-wallet.read_character_wallet.v1'

// GET /characters/{id}/wallet/transactions/ → character_wallet_transaction.
// transaction_id is globally unique in EVE, so the upsert dedupes re-fetches of
// the same recent history. Conditional: a 304 means no new transactions since
// last run, so the upsert is skipped.
export const runCharacterWalletTransactions = ({ registrationIds } = {}) =>
  forEachCharacter(
    TAG,
    { scope: SCOPE, registrationIds },
    async ({ access_token, characterID, registration_id, name }) => {
      const cacheKey = `${TAG}:${registration_id}`
      const priorEtag = await getEsiEtag(cacheKey)
      const t0 = Date.now()
      const { status, json: txns, etag } = await transactions(access_token, characterID, priorEtag)
      const durationMs = Date.now() - t0
      if (status === 304) {
        recordEsiConditional({
          job: TAG,
          characterId: registration_id,
          characterName: name,
          outcome: 'not_modified',
          conditional: true,
          durationMs,
        })
        console.log(`[${TAG}] ${name} ${registration_id} (${characterID}): not modified`)
        return
      }
      // The trades this run inserted — ignoreDuplicates answers only those —
      // are the ones a trade alert may be about.
      let insertedIds = []
      if (txns.length > 0) {
        const rows = txns.map((t) => ({
          transaction_id: t.transaction_id,
          registration_id,
          date: t.date,
          type_id: t.type_id,
          quantity: t.quantity,
          unit_price: t.unit_price,
          is_buy: t.is_buy,
          is_personal: t.is_personal,
          client_id: t.client_id,
          location_id: t.location_id,
          journal_ref_id: t.journal_ref_id,
        }))
        const { data, error } = await sudoSupabase
          .from('character_wallet_transaction')
          .upsert(rows, { onConflict: 'transaction_id', ignoreDuplicates: true })
          .select('transaction_id')
        if (error) throw error
        insertedIds = (data ?? []).map((row) => row.transaction_id)
      }
      // Store the ETag only after the upsert committed (see characterOrders.js).
      await putEsiEtag(cacheKey, etag)
      recordEsiConditional({
        job: TAG,
        characterId: registration_id,
        characterName: name,
        outcome: 'modified',
        conditional: priorEtag != null,
        rows: txns.length,
        durationMs,
      })
      const alerts = await enqueueTradeAlerts(TAG, 'character', insertedIds)
      if (alerts > 0) await kickDiscordSender(TAG)
      console.log(
        `[${TAG}] ${name} ${registration_id} (${characterID}): ${txns.length} fetched${alerts > 0 ? `, ${alerts} trade alert(s)` : ''}`
      )
    }
  )

cli(import.meta.url, TAG, runCharacterWalletTransactions)
