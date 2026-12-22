// Start the discord-notification-send workflow at once, from the extract that
// just enqueued alerts (docs/discord-bot/05-notification-sender.md status note,
// docs/discord-bot/08-configurable-alerts.md "Delivery"). The outbox is not
// polled: the hourly cron is only a backstop for retries.
//
// Best-effort. start() works only in a workflow step on Vercel; from the CLI
// (plain node) or a failed start it logs and returns false, and the backstop
// cron sends the rows within the hour. The sweep is idempotent per row, so two
// extracts that kick at once only cost a second, empty sweep.
export const kickDiscordSender = async (tag) => {
  try {
    const { start } = await import('workflow/api')
    const { discordNotificationSendWorkflow } = await import('../workflows/discordNotificationSend')
    const run = await start(discordNotificationSendWorkflow, [])
    console.log(`[${tag}] started discord-notification-send run=${run.runId}`)
    return true
  } catch (error) {
    console.log(
      `[${tag}] could not start discord-notification-send (${error?.message ?? error}); the hourly cron sends it`
    )
    return false
  }
}
