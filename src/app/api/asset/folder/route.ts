import { NextResponse } from 'next/server'

import { withServerTiming } from '@/serverTiming'
import { createClient } from '@/utils/supabase/server'

import { establishedUser } from '../../../account/lib/establishedUser'
import { loadFigures, loadFolder } from '../../../asset/browser/load'
import { ROOT, type FolderRef } from '../../../asset/browser/model'

// The asset browser's folder reads (docs/asset-browser.md), for a folder the
// browser opens without a page load: a column, a folder expanded in the list.
// `part=figures` is the slow half (value and contents), asked for after the
// rows are drawn. Cookie session, so RLS scopes everything; private, so never
// cached by a CDN.
const fail = (status: number, error: string) => NextResponse.json({ error }, { status })

const handler = async (request: Request) => {
  const url = new URL(request.url)
  const id = url.searchParams.get('id') ?? ''
  const hangar = url.searchParams.get('hangar')
  if (id !== ROOT && !/^\d+$/.test(id)) return fail(400, 'A numeric folder id is required.')
  if (hangar != null && !/^[A-Za-z0-9]{1,40}$/.test(hangar)) return fail(400, 'Not a hangar.')

  const supabase = await createClient()
  if (!(await establishedUser(supabase))) return fail(401, 'Sign in to browse assets.')

  const ref: FolderRef = { id, hangar }
  const body =
    url.searchParams.get('part') === 'figures' ? await loadFigures(supabase, ref) : await loadFolder(supabase, ref)
  return NextResponse.json(body, { headers: { 'Cache-Control': 'private, no-store' } })
}

export const GET = withServerTiming(handler)
