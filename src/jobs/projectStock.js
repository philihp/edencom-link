import { sudoSupabase } from '../supabase.js'

// The stock of the industry projects, after an asset pull of one holder
// (docs/industry-project/design.md, section 10 "Stock"): the SQL function
// follows each allocated stack to its place now, and gives the units that
// pilots delivered a stack. It returns at once for a holder with no project
// and no stock row, which is almost every holder.
//
// Best-effort, like recordAssetValue: the reconcile has committed, and the
// next pull runs the function again. `owner` names one holder:
// { corporation_id } or { registration_id }.
export const recordProjectStock = async (tag, { corporation_id = null, registration_id = null }) => {
  const holder = corporation_id ?? registration_id
  try {
    const { data, error } = await sudoSupabase.rpc('industry_project_stock_reconcile', {
      p_corporation_id: corporation_id,
      p_registration_id: registration_id,
    })
    if (error) throw error
    if (Number(data) > 0) console.log(`[${tag}] project stock of ${holder}: ${data} row(s) changed`)
  } catch (e) {
    console.error(`[${tag}] project stock of ${holder} failed:`, e?.message ?? e)
  }
}
