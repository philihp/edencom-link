import { createServiceClient } from '@/utils/supabase/service'

type Resolved =
  | { ok: true; supabase: ReturnType<typeof createServiceClient>; userId: string; registrationIds: string[] }
  | { ok: false; status: number; error: string }

// Resolve a per-user api_token (from the IMPORTDATA query string) to the owner's
// registration ids. The request carries no Supabase session, so this uses the
// service role and scopes by the resolved user_id. Returns a discriminated result
// the caller turns straight into a JSON response. Shared by the /api/* endpoints.
export const resolvePlayer = async (token: string | undefined): Promise<Resolved> => {
  if (!token) {
    return { ok: false, status: 401, error: 'Missing api token' }
  }

  const supabase = createServiceClient()

  const { data: settings, error: settingsError } = await supabase
    .from('user_settings')
    .select('user_id')
    .eq('api_token', token)
    .maybeSingle()
  if (settingsError) {
    return { ok: false, status: 500, error: 'Lookup failed' }
  }
  if (!settings) {
    return { ok: false, status: 401, error: 'Invalid api token' }
  }

  return playerOf(supabase, settings.user_id)
}

// The same answer for a user id already proved some other way (a verified
// session cookie). Service role, scoped by that user_id.
export const resolvePlayerByUserId = (userId: string): Promise<Resolved> => playerOf(createServiceClient(), userId)

const playerOf = async (supabase: ReturnType<typeof createServiceClient>, userId: string): Promise<Resolved> => {
  const { data: characters, error: charactersError } = await supabase
    .from('registration')
    .select('id')
    .eq('user_id', userId)
  if (charactersError) {
    return { ok: false, status: 500, error: 'Lookup failed' }
  }

  return { ok: true, supabase, userId, registrationIds: (characters ?? []).map((c) => c.id) }
}
