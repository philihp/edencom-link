import { NextRequest, NextResponse } from 'next/server'

import { requireCronSecret } from '@/utils/cron'
import { createServiceClient } from '@/utils/supabase/service'

// Vercel Cron trigger for corp-freelance-jobs (every 5 minutes): start()s the
// corp-freelance-jobs Vercel Workflow (src/workflows/corpFreelanceJobs.ts),
// which finds the corporations that have an open industry project and runs
// one step for each. The refresh button of a project page starts the same
// workflow with a target.
//
// With no open project of a corporation there is nothing to pull, so it
// returns before it starts anything: one count over a small table and no
// workflow run (the shape of the mail-queue-send route).
export const runtime = 'nodejs'
export const maxDuration = 60

export async function GET(request: NextRequest) {
  const denied = requireCronSecret(request)
  if (denied) return denied

  const { count, error } = await createServiceClient()
    .from('industry_project')
    .select('id', { count: 'exact', head: true })
    .eq('status', 'open')
    .not('corporation_id', 'is', null)
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 })
  if (!count) return NextResponse.json({ ok: true, skipped: 'no open project' })

  const { start } = await import('workflow/api')
  const { corpFreelanceJobsWorkflow } = await import('@/workflows/corpFreelanceJobs')
  const run = await start(corpFreelanceJobsWorkflow, [])
  console.log(`[cron/corp-freelance-jobs] started workflow run=${run.runId}`)

  return NextResponse.json({ ok: true, runId: run.runId })
}
