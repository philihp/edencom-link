'use server'

import { randomBytes } from 'node:crypto'

import { redirect } from 'next/navigation'

import { establishedUser } from '@/app/account/lib/establishedUser'
import { createClient } from '@/utils/supabase/server'

import { callbackUrl, validCallback, validState } from './connect'

// Allow: send the account's api_token to the extension, minting one only when
// the account has none, so a token Sheets already use keeps working.
export const allowMissionControl = async (formData: FormData) => {
  const callback = validCallback(formData.get('redirect_uri') as string | null)
  const state = validState(formData.get('state') as string | null)
  if (!callback || state == null) return

  const supabase = await createClient()
  const user = await establishedUser(supabase)
  if (!user) return

  const { data: settings, error } = await supabase.from('user_settings').select('api_token').maybeSingle()
  if (error) throw new Error('Lookup failed')

  const token = settings?.api_token ?? randomBytes(24).toString('hex')
  if (!settings?.api_token) {
    const { error: upsertError } = await supabase
      .from('user_settings')
      .upsert({ user_id: user.id, api_token: token, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
    if (upsertError) throw new Error('Could not make a token')
  }

  redirect(callbackUrl(callback, { token, state }))
}

export const denyMissionControl = async (formData: FormData) => {
  const callback = validCallback(formData.get('redirect_uri') as string | null)
  const state = validState(formData.get('state') as string | null)
  if (!callback || state == null) return
  redirect(callbackUrl(callback, { error: 'access_denied', state }))
}
