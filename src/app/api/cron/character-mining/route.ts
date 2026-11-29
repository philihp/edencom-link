import { NextRequest, NextResponse } from 'next/server'

import { requireCronSecret } from '@/utils/cron'

// Vercel Cron trigger for character-mining: start()s the like-named
// Vercel Workflow (src/workflows/characterMining.ts), which enumerates the
// scoped characters itself and runs one step per character across a few lanes.
export const runtime = 'nodejs'
export const maxDuration = 60

export async function GET(request: NextRequest) {
  const denied = requireCronSecret(request)
  if (denied) return denied

  const { start } = await import('workflow/api')
  const { characterMiningWorkflow } = await import('@/workflows/characterMining')
  const run = await start(characterMiningWorkflow, [])
  console.log(`[cron/character-mining] started workflow run=${run.runId}`)

  return NextResponse.json({ ok: true, runId: run.runId })
}
