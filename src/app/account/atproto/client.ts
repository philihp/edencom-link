import 'server-only'

import { JoseKey, NodeOAuthClient, type NodeSavedSession, type NodeSavedState } from '@atproto/oauth-client-node'

import { createServiceClient } from '@/utils/supabase/service'

// The one atproto OAuth client of this deployment (docs/atproto-auth.md).
//
// atproto OAuth is not something Supabase Auth can do, even with its custom
// OAuth/OIDC providers: every atproto authorization server requires pushed
// authorization requests and DPoP, the client_id is the URL of our metadata
// document, and the server is a different one for each user (their PDS or its
// entryway). So, like GICE, it is our own client, and a verified callback mints
// a Supabase session with mintSession().
//
// A confidential client (private_key_jwt, one ES256 key in
// ATPROTO_PRIVATE_KEY): an untrusted public client is held to two-week
// sessions, and the stored session is what a later stage writes the user's
// encrypted data to their PDS with (docs/pds-storage/plan.md).

export const SCOPE = 'atproto'
export const CALLBACK_PATH = '/account/atproto/callback'
export const METADATA_PATH = '/account/atproto/client-metadata.json'
export const JWKS_PATH = '/account/atproto/jwks.json'
export const NONCE_COOKIE = 'atproto_oauth_nonce'
export const OAUTH_COOKIE_PATH = '/account/atproto'

// The deployment's public https origin, without a trailing slash. The
// client_id must be exactly the URL the authorization server fetches, so it is
// configured rather than read off the request (a preview URL or a proxy would
// give a different answer).
const publicUrl = () => (process.env.ATPROTO_PUBLIC_URL ?? '').replace(/\/+$/, '')

export const atprotoConfigured = () => publicUrl().startsWith('https://') && !!process.env.ATPROTO_PRIVATE_KEY

const clientMetadata = () => {
  const origin = publicUrl()
  return {
    client_id: `${origin}${METADATA_PATH}`,
    client_name: 'Edencom Link',
    client_uri: origin,
    redirect_uris: [`${origin}${CALLBACK_PATH}`] as [string],
    grant_types: ['authorization_code', 'refresh_token'] as ['authorization_code', 'refresh_token'],
    response_types: ['code'] as ['code'],
    scope: SCOPE,
    application_type: 'web' as const,
    token_endpoint_auth_method: 'private_key_jwt' as const,
    token_endpoint_auth_signing_alg: 'ES256',
    dpop_bound_access_tokens: true,
    jwks_uri: `${origin}${JWKS_PATH}` as `https://${string}`,
  }
}

// An abandoned flow leaves its state row behind; anything older than this is
// swept on the next write. The authorization server's own request expires
// well before.
const STATE_TTL_MS = 60 * 60 * 1000

const stateStore = {
  async set(key: string, value: NodeSavedState) {
    const db = createServiceClient()
    await db
      .from('atproto_oauth_state')
      .delete()
      .lt('created_at', new Date(Date.now() - STATE_TTL_MS).toISOString())
    const { error } = await db.from('atproto_oauth_state').upsert({ key, value })
    if (error) throw new Error(`atproto state store: ${error.message}`)
  },
  async get(key: string) {
    const { data, error } = await createServiceClient()
      .from('atproto_oauth_state')
      .select('value')
      .eq('key', key)
      .maybeSingle()
    if (error) throw new Error(`atproto state store: ${error.message}`)
    return (data?.value as NodeSavedState | undefined) ?? undefined
  },
  async del(key: string) {
    await createServiceClient().from('atproto_oauth_state').delete().eq('key', key)
  },
}

const sessionStore = {
  async set(did: string, value: NodeSavedSession) {
    const { error } = await createServiceClient()
      .from('atproto_oauth_session')
      .upsert({ did, value, updated_at: new Date().toISOString() })
    if (error) throw new Error(`atproto session store: ${error.message}`)
  },
  async get(did: string) {
    const { data, error } = await createServiceClient()
      .from('atproto_oauth_session')
      .select('value')
      .eq('did', did)
      .maybeSingle()
    if (error) throw new Error(`atproto session store: ${error.message}`)
    return (data?.value as NodeSavedSession | undefined) ?? undefined
  },
  async del(did: string) {
    await createServiceClient().from('atproto_oauth_session').delete().eq('did', did)
  },
}

// Sign-in only restores a session once, inside the request that made it, so a
// lock across instances is not needed yet. The storage stage refreshes
// sessions from jobs and must add one (docs/pds-storage/plan.md).
const requestLock = async <T>(_name: string, fn: () => T | PromiseLike<T>) => fn()

let client: Promise<NodeOAuthClient> | null = null

export const atprotoClient = (): Promise<NodeOAuthClient> => {
  client ??= (async () =>
    new NodeOAuthClient({
      clientMetadata: clientMetadata(),
      keyset: [await JoseKey.fromImportable(process.env.ATPROTO_PRIVATE_KEY!, 'edencom-1')],
      stateStore,
      sessionStore,
      requestLock,
    }))()
  client.catch(() => {
    client = null
  })
  return client
}
