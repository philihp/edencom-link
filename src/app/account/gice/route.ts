// /account/gice — start the GICE (Goonfleet SSO) authorization code flow.
// Works signed-out (log in / register) and signed-in (link GICE to the
// current account); the callback tells the cases apart.
//
// `?next=<path>` names the page to come back to afterwards (the Posting
// Wrapped pages send their visitors here). It is kept in a cookie rather than
// in `state`, and only if it is a path on this site.

import { cookies } from 'next/headers'
import { NextRequest, NextResponse } from 'next/server'

import { safeNextPath } from '../lib/safeNext'
import { giceAuthorizeUrl, giceConfig, NEXT_COOKIE, newOauthState, OAUTH_COOKIE_PATH, STATE_COOKIE } from './oidc'

export const GET = async (request: NextRequest) => {
  if (!process.env.GICE_CLIENT_ID || !process.env.GICE_SECRET_KEY || !process.env.GICE_CALLBACK_URL) {
    return new NextResponse('GICE login is not configured on this deployment.', { status: 503 })
  }

  const config = await giceConfig()
  const { state, verifier } = newOauthState()

  const cookieStore = await cookies()
  cookieStore.set(STATE_COOKIE, `${state}:${verifier}`, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 600,
    path: OAUTH_COOKIE_PATH,
  })

  // Always set or cleared, so a `next` left over from an abandoned attempt
  // never decides where a later sign-in lands.
  const next = safeNextPath(request.nextUrl.searchParams.get('next'))
  if (next) {
    cookieStore.set(NEXT_COOKIE, next, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: 600,
      path: OAUTH_COOKIE_PATH,
    })
  } else {
    cookieStore.delete({ name: NEXT_COOKIE, path: OAUTH_COOKIE_PATH })
  }

  return NextResponse.redirect(giceAuthorizeUrl(config, state, verifier))
}
