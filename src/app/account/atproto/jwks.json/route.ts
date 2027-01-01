// The public half of the key our atproto OAuth client signs its token-endpoint
// assertions with (private_key_jwt). Named by jwks_uri in the client metadata.

import { NextResponse } from 'next/server'

import { atprotoClient, atprotoConfigured } from '../client'

export const GET = async () => {
  if (!atprotoConfigured()) return new NextResponse('Not found', { status: 404 })
  const client = await atprotoClient()
  return NextResponse.json(client.jwks, {
    headers: { 'Cache-Control': 'public, max-age=600' },
  })
}
