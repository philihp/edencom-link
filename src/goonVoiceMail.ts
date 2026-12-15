// `pnpm run goon-voice-mail -- <out folder>` — the first step of the weekly
// goon-voice workflow (.github/workflows/goon-voice.yml). Writes, into the
// given folder (the runner's temp folder, never the repository):
//
//   members.md — the members' goon voice as stored now (private_doc), if any
//   mail.md    — the mail the owner's characters received since it last
//                changed (or the last 7 days), newest first, at most 200
//
// The owner is the account GOON_VOICE_USER_ID. Mail is the most private data
// here: this prints counts only, so nothing of it reaches the public run log.
//
// Runs on the service role: SUPABASE_URL + SUPABASE_SERVICE_KEY.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { map, pluck, uniq } from 'ramda'

import { digest, pickMails, windowStart, type MailRow } from './goonVoice/mailDigest.ts'
import { sudoSupabase } from './supabase.js'

const die = (message: string): never => {
  console.error(`goon-voice-mail: ${message}`)
  process.exit(1)
}

const outDir = process.argv[2] ?? die('usage: pnpm run goon-voice-mail -- <out folder>')
const userId = process.env.GOON_VOICE_USER_ID || die('GOON_VOICE_USER_ID is not set')
mkdirSync(resolve(outDir), { recursive: true })

const { data: doc, error: docError } = await sudoSupabase
  .from('private_doc')
  .select('body, updated_at')
  .eq('name', 'goon-voice')
  .maybeSingle()
if (docError) die(`reading the members' text failed: ${docError.message}`)
if (doc) writeFileSync(join(outDir, 'members.md'), doc.body)

const { data: registrations, error: regError } = await sudoSupabase
  .from('registration')
  .select('id')
  .eq('user_id', userId)
if (regError) die(`reading the owner's characters failed: ${regError.message}`)
const registrationIds = pluck('id', registrations ?? [])
if (registrationIds.length === 0) die('the owner has no characters')

const since = windowStart(doc?.updated_at ?? null, new Date())
const { data: rows, error: mailError } = await sudoSupabase
  .from('character_mail')
  .select('mail_id, from_id, subject, sent_at, body')
  .in('registration_id', registrationIds)
  .gt('sent_at', since)
  .not('body', 'is', null)
  .order('sent_at', { ascending: false })
  .limit(1000)
if (mailError) die(`reading mail failed: ${mailError.message}`)
const mails = pickMails((rows ?? []) as MailRow[])

const senderIds = uniq(map((m: MailRow) => m.from_id, mails))
const { data: names, error: nameError } = senderIds.length
  ? await sudoSupabase.from('universe_name').select('id, name').in('id', senderIds)
  : { data: [], error: null }
if (nameError) die(`reading sender names failed: ${nameError.message}`)
const nameMap = new Map<number, string>(
  map((n: { id: number; name: string }): [number, string] => [Number(n.id), n.name], names ?? [])
)

writeFileSync(join(outDir, 'mail.md'), digest(mails, nameMap))
console.log(`goon-voice-mail: ${mails.length} mails since ${since}; members' text ${doc ? 'found' : 'not loaded'}`)
