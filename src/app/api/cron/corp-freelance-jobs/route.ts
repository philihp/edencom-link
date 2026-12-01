import { NextRequest, NextResponse } from 'next/server'

import { requireCronSecret } from '@/utils/cron'

// Vercel Cron trigger for corp-freelance-jobs: start()s the corp-freelance-jobs
// Vercel Workflow (src/workflows/corpFreelanceJobs.ts), which finds the
// corporations that have an open industry project and runs one step for each.
// The refresh button of a project page starts the same workflow with a target.
export const runtime = 'nodejs'
export const maxDuration = 60

export async function GET(request: NextRequest) {
  const denied = requireCronSecret(request)
  if (denied) return denied

  const { start } = await import('workflow/api')
  const { corpFreelanceJobsWorkflow } = await import('@/workflows/corpFreelanceJobs')
  const run = await start(corpFreelanceJobsWorkflow, [])
  console.log(`[cron/corp-freelance-jobs] started workflow run=${run.runId}`)

  return NextResponse.json({ ok: true, runId: run.runId })
}
