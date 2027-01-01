// /account/atproto — start Sign in with Bluesky (docs/atproto-auth.md).
//
// ?handle= is what the visitor typed: a handle, a DID or a PDS URL, or nothing
// for the Bluesky entryway's own account picker. Works signed-out (log in or
// register) and signed-in (link Bluesky to the current account); the callback
// tells the cases apart.

import { randomBytes } from 'node:crypto'

import { cookies } from 'next/headers'
import { NextRequest, NextResponse } from 'next/server'

import { atprotoClient, atprotoConfigured, NONCE_COOKIE, OAUTH_COOKIE_PATH, SCOPE } from './client'
import { authorizeInput } from './identity'

export const GET = async (request: NextRequest) => {
  if (!atprotoConfigured()) {
    return new NextResponse('Bluesky sign-in is not configured on this deployment.', { status: 503 })
  }

  const input = authorizeInput(request.nextUrl.searchParams.get('handle'))
  const back = request.nextUrl.searchParams.get('from') === 'settings' ? '/account/settings' : '/account/login'
  const fail = (reason: string) => {
    const url = request.nextUrl.clone()
    url.pathname = back
    url.search = `?bluesky=${reason}`
    return NextResponse.redirect(url)
  }
  if (!input) return fail('handle')

  // The library checks that the state came back to a flow it started; the
  // nonce cookie also checks that it came back to the browser that started it,
  // so a callback link cannot sign somebody else in.
  const nonce = randomBytes(16).toString('hex')
  let url: URL
  try {
    const client = await atprotoClient()
    url = await client.authorize(input, { scope: SCOPE, state: nonce })
  } catch (e) {
    console.warn(`/account/atproto: ${(e as Error)?.message}`)
    return fail('unreachable')
  }

  const cookieStore = await cookies()
  cookieStore.set(NONCE_COOKIE, nonce, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 600,
    path: OAUTH_COOKIE_PATH,
  })
  return NextResponse.redirect(url)
}
