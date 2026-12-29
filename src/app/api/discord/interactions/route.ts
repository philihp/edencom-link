// The one route Discord calls into us. Discord signs every interaction with
// Ed25519; we verify the signature (over the raw body, before parsing) and
// answer by interaction type: PING→PONG (the developer portal's endpoint
// validation), application commands via the /edencom router in ../commands,
// and questions (/ask, "Ask Edencom") via ../ask.
//
// Node runtime: node:crypto Ed25519 verification and the service-role
// Supabase client aren't available on the edge runtime.
import { NextResponse } from 'next/server'

import { recordDiscordInteraction } from '@/observability'

import { handleAsk } from '../ask'
import { type AskInteraction, isAskCommand } from '../askQuestion'
import { handleCommand, type CommandInteraction } from '../commands'
import { EPHEMERAL, InteractionResponseType, InteractionType, verifyDiscordSignature } from '../lib'

export const runtime = 'nodejs'

export async function POST(request: Request) {
  // Verification needs the exact bytes Discord signed, so read the raw text and
  // parse it ourselves — never let the framework consume the body as JSON first.
  const rawBody = await request.text()

  const verified = verifyDiscordSignature({
    rawBody,
    signature: request.headers.get('x-signature-ed25519'),
    timestamp: request.headers.get('x-signature-timestamp'),
    publicKey: process.env.DISCORD_PUBLIC_KEY,
  })
  if (!verified) {
    recordDiscordInteraction({ type: null, outcome: 'bad_signature' })
    return new NextResponse('invalid request signature', { status: 401 })
  }

  // A verified body came from Discord and is always valid JSON; guard anyway so
  // a malformed one is a clean 400 rather than a logged 500.
  let interaction: CommandInteraction & AskInteraction & { type?: number; token?: string }
  try {
    interaction = JSON.parse(rawBody)
  } catch {
    return new NextResponse('invalid request body', { status: 400 })
  }

  switch (interaction.type) {
    case InteractionType.PING:
      recordDiscordInteraction({ type: interaction.type, outcome: 'pong' })
      return NextResponse.json({ type: InteractionResponseType.PONG })

    case InteractionType.APPLICATION_COMMAND: {
      // /ask and the "Ask Edencom" message menu: a question that becomes an
      // EVE mail (docs/discord-bot/09-mail-router.md).
      const response = isAskCommand(interaction.data?.name)
        ? await handleAsk(interaction)
        : await handleCommand(interaction)
      recordDiscordInteraction({ type: interaction.type, outcome: 'command' })
      return NextResponse.json(response)
    }

    default:
      recordDiscordInteraction({ type: interaction.type ?? null, outcome: 'unhandled' })
      return NextResponse.json({
        type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
        data: { flags: EPHEMERAL, content: 'Unsupported interaction.' },
      })
  }
}
