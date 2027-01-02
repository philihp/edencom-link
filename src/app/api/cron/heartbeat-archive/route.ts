import { NextRequest, NextResponse } from 'next/server'

import { requireCronSecret } from '@/utils/cron'

// Vercel Cron trigger for heartbeat-archive: moves heartbeat runs older than 8
// days (but the latest of each job and owner) to heartbeat_archive. Thin
// trigger — it start()s the workflow (src/workflows/heartbeatArchive.ts), which
// owns retries and records the heartbeat pair.
export const runtime = 'nodejs'
export const maxDuration = 60

export async function GET(request: NextRequest) {
  const denied = requireCronSecret(request)
  if (denied) return denied

  const { start } = await import('workflow/api')
  const { heartbeatArchiveWorkflow } = await import('@/workflows/heartbeatArchive')
  const run = await start(heartbeatArchiveWorkflow, [])
  console.log(`[cron/heartbeat-archive] started workflow run=${run.runId}`)

  return NextResponse.json({ ok: true, runId: run.runId })
}
