// One-off utility (DB/token-utilities family, like connect/ping/refresh):
// registers the slash commands with Discord. Commands are data held by
// Discord, not code — run this once after changing the command shape below.
//
//   node src/discordRegisterCommands.js               # /edencom global (~1h to propagate),
//                                                     # the ask commands on the Edencom server
//   node src/discordRegisterCommands.js --guild <id>  # every command, instant, one test server
//
// The ask commands (/ask, the "Ask Edencom" message menu) turn a question into
// an EVE mail (docs/discord-bot/09-mail-router.md). They are taken only in the
// one server DISCORD_MAIL_GUILD_ID names, so they are registered there alone.
//
// Needs DISCORD_APP_ID and DISCORD_BOT_TOKEN in the environment. The handler
// answering these commands is src/app/api/discord/interactions/route.ts.
import { indexOf } from 'ramda'

// https://discord.com/developers/docs/interactions/application-commands#application-command-object-application-command-option-type
const SUB_COMMAND = 1
const STRING = 3
// https://discord.com/developers/docs/interactions/application-commands#application-command-object-application-command-types
const CHAT_INPUT = 1
const MESSAGE = 3

// Kept in step with src/app/mail/discordAddress.ts (a TS file this plain-node
// script cannot import).
const DISCORD_MAIL_GUILD_ID = '1534493674669473802'

const askCommands = [
  {
    type: CHAT_INPUT,
    name: 'ask',
    description: 'Ask Edencom a question; the answer is posted here',
    options: [
      {
        type: STRING,
        name: 'question',
        description: 'Your question',
        required: true,
        max_length: 4000,
      },
    ],
  },
  { type: MESSAGE, name: 'Ask Edencom' },
]

const commands = [
  {
    name: 'edencom',
    description: 'Edencom.link — query the SDE and your EVE Online ESI data',
    options: [
      {
        type: SUB_COMMAND,
        name: 'link',
        description: 'Send den alerts to this channel (get a code from Edencom.link settings)',
        options: [
          {
            type: STRING,
            name: 'code',
            description: 'Link code from your Edencom.link account settings',
            required: true,
          },
        ],
      },
      {
        type: SUB_COMMAND,
        name: 'unlink',
        description: 'Stop sending Edencom.link alerts to this channel',
      },
    ],
  },
]

const appId = process.env.DISCORD_APP_ID
const botToken = process.env.DISCORD_BOT_TOKEN
if (!appId || !botToken) {
  console.error('DISCORD_APP_ID and DISCORD_BOT_TOKEN must be set')
  process.exit(1)
}

const guildFlag = indexOf('--guild', process.argv)
const guildId = guildFlag === -1 ? undefined : process.argv[guildFlag + 1]
if (guildFlag !== -1 && !guildId) {
  console.error('--guild needs a guild id')
  process.exit(1)
}

const api = `https://discord.com/api/v10/applications/${appId}`

// PUT replaces the full command list, so removals propagate too.
const put = async (path, list, where) => {
  const response = await fetch(`${api}${path}`, {
    method: 'PUT',
    headers: {
      Authorization: `Bot ${botToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(list),
  })
  const body = await response.json()
  if (!response.ok) {
    console.error(`Discord rejected the command list (${response.status}):`, JSON.stringify(body, null, 2))
    process.exit(1)
  }
  console.log(`Registered ${body.length} command(s) ${where}`)
}

if (guildId) {
  await put(`/guilds/${guildId}/commands`, [...commands, ...askCommands], `on guild ${guildId} (instant)`)
} else {
  await put('/commands', commands, 'globally (may take ~1h to propagate)')
  await put(`/guilds/${DISCORD_MAIL_GUILD_ID}/commands`, askCommands, `on the Edencom server ${DISCORD_MAIL_GUILD_ID}`)
}
