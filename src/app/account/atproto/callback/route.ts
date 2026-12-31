// /account/atproto/callback — finish Sign in with Bluesky (docs/atproto-auth.md).
//
// The library verifies the rest of the round trip — PAR state, DPoP, the token
// exchange, and that the DID it was issued for really is hosted by the
// authorization server that issued it. What is left is ours: which account
// the DID lands on.
//
// - A signed-in member links Bluesky to their account (back to settings).
// - A DID already linked signs its account in.
// - Anyone else is registered on the spot, with no further page: registration
//   is open (docs/open-registration.md) and Bluesky gives no invite code to
//   record. An anonymous session is converted in place, a caller with no
//   session gets a new account (giceCompletionPlan's rule, keyed on the DID).

import { cookies } from 'next/headers'
import { NextRequest, NextResponse } from 'next/server'

import { createClient } from '@/utils/supabase/server'
import { createServiceClient } from '@/utils/supabase/service'

import { establishedUser } from '../../lib/establishedUser'
import { mintSession } from '../../lib/mintSession'
import { ensurePlaceholderEmail } from '../../lib/recoveryEmail'
import { giceCompletionPlan } from '../../lib/signupFlow'
import { SSO_EMAIL_DOMAIN } from '../../lib/ssoEmail'
import { atprotoClient, NONCE_COOKIE, OAUTH_COOKIE_PATH } from '../client'
import { atprotoEmail, handleAndPds } from '../identity'

const redirectTo = (request: NextRequest, pathname: string, search = '') => {
  const url = request.nextUrl.clone()
  url.pathname = pathname
  url.search = search
  return NextResponse.redirect(url)
}

// The handle and PDS are display fields only, so a failure here costs nothing
// but the label in settings.
const describe = async (pdsUrl: string, did: string) => {
  try {
    const url = new URL('/xrpc/com.atproto.repo.describeRepo', pdsUrl)
    url.searchParams.set('repo', did)
    const response = await fetch(url, { signal: AbortSignal.timeout(5000) })
    return handleAndPds(response.ok ? await response.json() : null)
  } catch {
    return { handle: null, pdsUrl: null }
  }
}

export const GET = async (request: NextRequest) => {
  const cookieStore = await cookies()
  const nonce = cookieStore.get(NONCE_COOKIE)?.value
  cookieStore.delete({ name: NONCE_COOKIE, path: OAUTH_COOKIE_PATH })

  // The visitor said no at the authorization server.
  if (request.nextUrl.searchParams.get('error')) return redirectTo(request, '/account/login', '?bluesky=denied')

  let did: string
  let audience: string
  try {
    const client = await atprotoClient()
    const { session, state } = await client.callback(request.nextUrl.searchParams)
    if (!nonce || state !== nonce) {
      // Not the browser that started the flow: drop the session it would make.
      await session.signOut().catch(() => undefined)
      console.warn('/account/atproto/callback: nonce mismatch')
      return redirectTo(request, '/error')
    }
    did = session.did
    audience = (await session.getTokenInfo(false)).aud
  } catch (e) {
    console.warn(`/account/atproto/callback: ${(e as Error)?.message}`)
    return redirectTo(request, '/error')
  }

  const { handle, pdsUrl } = await describe(audience, did)
  const display = { handle, pds_url: pdsUrl ?? audience, updated_at: new Date().toISOString() }

  const service = createServiceClient()
  const { data: existing } = await service.from('atproto_account').select('user_id').eq('did', did).maybeSingle()

  const supabase = await createClient()
  const user = await establishedUser(supabase)

  if (user) {
    if (existing && existing.user_id !== user.id) {
      return redirectTo(request, '/account/settings', '?bluesky=conflict')
    }
    const { error } = existing
      ? await service.from('atproto_account').update(display).eq('did', did)
      : await service.from('atproto_account').insert({ did, user_id: user.id, ...display })
    if (error) {
      console.warn(`/account/atproto/callback: link failed: ${error.message}`)
      return redirectTo(request, '/error')
    }
    return redirectTo(request, '/account/settings')
  }

  const {
    data: { user: sessionUser },
  } = await supabase.auth.getUser()
  const plan = giceCompletionPlan({
    caller: sessionUser ? { userId: sessionUser.id } : null,
    existingLinkUserId: existing?.user_id ?? null,
  })
  const email = atprotoEmail(did, SSO_EMAIL_DOMAIN)

  let userId: string
  if (plan === 'sign-in-existing') {
    userId = existing!.user_id
    await service.from('atproto_account').update(display).eq('did', did)
  } else {
    if (plan === 'create') {
      const { data: created, error } = await service.auth.admin.createUser({
        email,
        email_confirm: true,
        user_metadata: { atproto_did: did, atproto_handle: handle },
      })
      if (error || !created?.user) {
        console.warn(`/account/atproto/callback: create failed: ${error?.message}`)
        return redirectTo(request, '/error')
      }
      userId = created.user.id
    } else {
      userId = sessionUser!.id
    }
    const { error } = await service.from('atproto_account').insert({ did, user_id: userId, ...display })
    if (error) {
      console.warn(`/account/atproto/callback: link insert failed: ${error.message}`)
      return redirectTo(request, '/error')
    }
    // An anonymous account converted in place has no address of its own; the
    // placeholder is what makes it permanent and reachable again.
    if (plan === 'link-in-place') await ensurePlaceholderEmail(service, userId, email)
  }

  if (plan !== 'link-in-place') {
    const error = await mintSession(userId)
    if (error) {
      console.warn(`/account/atproto/callback: sign-in failed: ${error}`)
      return redirectTo(request, '/error')
    }
  }
  return redirectTo(request, '/')
}
