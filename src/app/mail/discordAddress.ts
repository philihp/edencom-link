// The made-up EVE address that means "Discord" (docs/discord-bot/09-mail-router.md).
//
// A question asked in the Edencom Discord server lands in a mailbox as an EVE
// mail from character id 0, which no real character has. A reply addressed to
// id 0 is taken off the EVE send path by the Discord route of the mail router
// (src/app/mail/discordRouter.ts) and posted to Discord instead. Pure, no
// imports, so the MCP shaping seam and the CLI can both read it.

/** The character id a Discord question comes from, and a reply to Discord goes to. */
export const DISCORD_CHARACTER_ID = 0

/** The name every reader shows for id 0. */
export const DISCORD_NAME = 'Discord'

/**
 * The first mail id of a Discord question. ESI's mail ids are int32, so an id
 * at or above this can never be a real EVE mail, and stays a safe JS integer.
 */
export const DISCORD_MAIL_ID_BASE = 1_000_000_000_000

/** The one Discord server the bot takes questions in (philihp, 2026-12-29). */
export const DISCORD_MAIL_GUILD_ID = '1534493674669473802'

export const isDiscordId = (id: number | string | null | undefined): boolean =>
  id != null && Number(id) === DISCORD_CHARACTER_ID

export const isDiscordMailId = (id: number | string | null | undefined): boolean =>
  id != null && Number(id) >= DISCORD_MAIL_ID_BASE
