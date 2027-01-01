// The atproto OAuth client metadata document. Its URL is our client_id, so
// every authorization server fetches it from here (docs/atproto-auth.md).

import { NextResponse } from 'next/server'

import { atprotoClient, atprotoConfigured } from '../client'

export const GET = async () => {
  if (!atprotoConfigured()) return new NextResponse('Not found', { status: 404 })
  const client = await atprotoClient()
  return NextResponse.json(client.clientMetadata, {
    headers: { 'Cache-Control': 'public, max-age=600' },
  })
}
