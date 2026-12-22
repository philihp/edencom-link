import { redirect } from 'next/navigation'

import { createServiceClient } from '@/utils/supabase/service'
import { createClient } from '@/utils/supabase/server'

import { establishedUser } from '../../../lib/establishedUser'
import { isChancellor } from '../chancellor'
import GrowthView from './growthView'
import type { GrowthData } from './metrics'

// Growth metrics for Chancellors: accounts, the characters they link, how they
// sign in and which ESI grants the characters carry. One service-role call to
// growth_metrics(), which answers counts and days, never a user or character.
const GrowthPage = async () => {
  const supabase = await createClient()
  const user = await establishedUser(supabase)
  if (!user) redirect('/account/login')
  if (!(await isChancellor(user.id))) redirect('/account/settings')

  const { data, error } = await createServiceClient().rpc('growth_metrics')
  if (error) throw new Error(`growth_metrics failed: ${error.message}`)

  return <GrowthView growth={data as GrowthData} today={new Date().toISOString().slice(0, 10)} />
}

export default GrowthPage
