import { NextRequest, NextResponse } from 'next/server'

import { MAX_ATTEMPTS } from '@/jobs/discordDelivery.js'
import { createServiceClient } from '@/utils/supabase/service'
import { requireCronSecret } from '@/utils/cron'

// Vercel Cron trigger for discord-notification-send (hourly at :47): posts
// pending notification outbox rows to their linked Discord channels. Only the
// retry backstop: the extract that enqueues an alert starts the workflow itself
// (src/jobs/discordSenderKick.js), so the outbox is not polled. With nothing
// due it returns before starting anything: one count over the partial
// `notification_due_idx`, no workflow run, on almost every tick. Otherwise it
// start()s the workflow (src/workflows/discordNotificationSend.ts), whose step
// records the heartbeat pair (source: 'vercel-workflow').
export const runtime = 'nodejs'
export const maxDuration = 60

export async function GET(request: NextRequest) {
  const denied = requireCronSecret(request)
  if (denied) return denied

  const { count, error } = await createServiceClient()
    .from('notification')
    .select('id', { count: 'exact', head: true })
    .eq('transport', 'discord')
    .is('sent_at', null)
    .lte('scheduled_at', new Date().toISOString())
    .lt('attempts', MAX_ATTEMPTS)
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 })
  if (!count) return NextResponse.json({ ok: true, skipped: 'nothing due' })

  const { start } = await import('workflow/api')
  const { discordNotificationSendWorkflow } = await import('@/workflows/discordNotificationSend')
  const run = await start(discordNotificationSendWorkflow, [])
  console.log(`[cron/discord-notification-send] started workflow run=${run.runId} for ${count} due`)

  return NextResponse.json({ ok: true, runId: run.runId, due: count })
}
