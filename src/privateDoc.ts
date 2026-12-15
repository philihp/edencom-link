// `pnpm run private-doc -- <name> <file> [--dry-run]` — store a text that must
// not live in the public repository in private_doc, under <name>. Run by the
// owner on their own machine. Today the one name is `goon-voice`: the members'
// full goon voice, which MCP get_goon_voice serves to members of Goonswarm
// Federation (src/app/api/mcp/goonVoice.ts).
//
// Idempotent: an unchanged text writes nothing. --dry-run says what it would
// do and writes nothing.
//
// Runs on the service role: SUPABASE_URL + SUPABASE_SERVICE_KEY, read from
// the environment or from .env in the repo root.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'

import { sudoSupabase } from './supabase.js'

const die = (message: string): never => {
  console.error(`private-doc: ${message}`)
  process.exit(1)
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { 'dry-run': { type: 'boolean', default: false } },
})

const [name, file] = positionals
if (!name || !file) die('usage: pnpm run private-doc -- <name> <file> [--dry-run]')
if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) die(`"${name}" is not a document name (a-z, 0-9, -)`)

const path = resolve(file.replace(/^~(?=$|\/)/, process.env.HOME ?? '~'))
const body = readFileSync(path, 'utf-8')
if (body.trim().length === 0) die(`${path} is empty`)

const { data: stored, error: readError } = await sudoSupabase
  .from('private_doc')
  .select('body')
  .eq('name', name)
  .maybeSingle()
if (readError) die(`reading ${name} failed: ${readError.message}`)

if (stored?.body === body) {
  console.log(`private-doc: ${name} is unchanged (${body.length} characters); nothing written`)
} else if (values['dry-run']) {
  console.log(`private-doc: would ${stored ? 'update' : 'insert'} ${name} (${body.length} characters)`)
} else {
  const { error } = await sudoSupabase
    .from('private_doc')
    .upsert({ name, body, updated_at: new Date().toISOString() }, { onConflict: 'name' })
  if (error) die(`writing ${name} failed: ${error.message}`)
  console.log(`private-doc: ${stored ? 'updated' : 'inserted'} ${name} (${body.length} characters)`)
}
