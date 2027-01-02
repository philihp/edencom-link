// heartbeat-archive as a Vercel Workflow. Housekeeping with no character
// scope — it moves heartbeat runs older than 8 days to heartbeat_archive — so it
// takes the single-step shape of anon-sweep: runJobWithHeartbeat wraps
// runHeartbeatArchive in the start/end heartbeat pair (source:
// 'vercel-workflow'). Never dispatched on demand.
//
// The value imports live inside the step body on purpose: the workflow compiler
// bans Node modules in workflow context. See src/workflows/lib.ts.

async function runStep() {
  'use step'
  const { runJobWithHeartbeat } = await import('./lib')
  await runJobWithHeartbeat(
    'heartbeat-archive',
    async () => (await import('@/jobs/heartbeatArchive.js')).runHeartbeatArchive
  )
}

export async function heartbeatArchiveWorkflow() {
  'use workflow'
  await runStep()
}
