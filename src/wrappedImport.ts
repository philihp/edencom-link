// `pnpm run wrapped-import` — load a folder written by `pnpm run wrapped-export` into
// wrapped_poster and wrapped_index, for the /2026wrapped pages (docs/posting-wrapped.md).
//
//   pnpm run wrapped-import -- ~/wrapped-export/2026 [--dry-run] [--allow-mass-delete]
//                              [--allow-unverified-identity]
//
// Before it writes anything it checks the one assumption the access rules rest on: a page
// belongs to the account whose GICE number is the page's forum member number. Where a linked
// GICE account's number is also a page's member number, the two names must be the same for at
// least 80% of them (src/wrapped/exportFile.ts). If they are not, or if no linked account has
// a page at all, the run refuses: loading pages under wrong numbers would show members each
// other's pages. --allow-unverified-identity is for a local stack with no GICE accounts, never
// for production.
//
// Idempotent: every file is upserted on (year, slug), and a stored page of that year whose
// file is gone is deleted (so is its owner's access, since the page no longer exists). A run
// that would delete more than half the stored pages needs --allow-mass-delete. --dry-run
// prints the plan and the identity check and writes nothing.
//
// Runs on the service role: SUPABASE_URL + SUPABASE_SERVICE_KEY, read from the environment or
// from .env in the repo root.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

import { splitEvery } from 'ramda'

import { scriptArgs } from './wrapped/cliArgs.ts'
import type { WrappedPosterFile } from './wrapped/doc.ts'
import {
  identityEvidence,
  identityRefusal,
  parseIndexFile,
  parsePosterFile,
  setProblems,
  type GiceRow,
} from './wrapped/exportFile.ts'
import { sudoSupabase } from './supabase.js'

const PAGE_SIZE = 1000
// A page's two documents run to about 30 KB together.
const WRITE_CHUNK = 50
const DELETE_CHUNK = 200

const die = (message: string): never => {
  console.error(`wrapped-import: ${message}`)
  process.exit(1)
}

const { values, positionals } = parseArgs({
  args: scriptArgs(process.argv.slice(2)),
  allowPositionals: true,
  options: {
    'dry-run': { type: 'boolean', default: false },
    'allow-mass-delete': { type: 'boolean', default: false },
    'allow-unverified-identity': { type: 'boolean', default: false },
  },
})

const readJson = (path: string): unknown => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch (e) {
    return die(`${path}: ${(e as Error).message}`)
  }
}

const readAll = async <T>(table: string, columns: string, year?: number, from = 0, acc: T[] = []): Promise<T[]> => {
  const query = sudoSupabase.from(table).select(columns)
  const { data, error } = await (year === undefined ? query : query.eq('year', year))
    .order(columns.split(',')[0].trim())
    .range(from, from + PAGE_SIZE - 1)
  if (error) throw new Error(`reading ${table} failed: ${error.message}`)
  const rows = (data ?? []) as T[]
  acc.push(...rows)
  return rows.length < PAGE_SIZE ? acc : readAll(table, columns, year, from + PAGE_SIZE, acc)
}

const sequential = <T>(items: T[], fn: (item: T) => Promise<void>): Promise<void> =>
  items.reduce((chain: Promise<void>, item) => chain.then(() => fn(item)), Promise.resolve())

const rowOf = (p: WrappedPosterFile, at: string) => ({
  year: p.year,
  slug: p.slug,
  forum_member_id: p.memberId,
  name: p.name,
  place: p.place,
  posts: p.posts,
  doc: p.doc,
  owner_doc: p.ownerDoc,
  updated_at: at,
})

const run = async () => {
  if (positionals.length !== 1)
    die(
      'usage: pnpm run wrapped-import -- <export folder> [--dry-run] [--allow-mass-delete] [--allow-unverified-identity]'
    )
  const folder = resolve(positionals[0].replace(/^~(?=$|\/)/, homedir()))
  const postersFolder = join(folder, 'posters')
  try {
    if (!statSync(postersFolder).isDirectory()) throw new Error('not a folder')
  } catch {
    die(`${folder} is not a folder written by wrapped-export (no posters/ in it)`)
  }

  const index = parseIndexFile(readJson(join(folder, 'index.json')))
  if (typeof index === 'string') return die(index)

  const names = readdirSync(postersFolder).sort()
  const strays = names.filter((n) => !n.endsWith('.json'))
  if (strays.length) die(`files that are not pages are in ${postersFolder}:\n  ${strays.join('\n  ')}`)
  const parsed = names.map((n) => parsePosterFile(n, readJson(join(postersFolder, n))))
  const bad = parsed.filter((p): p is string => typeof p === 'string')
  if (bad.length) die(`these files are not pages:\n  ${bad.join('\n  ')}`)
  const posters = parsed.filter((p): p is WrappedPosterFile => typeof p !== 'string')
  if (posters.length === 0) die(`${postersFolder} has no pages`)
  const problems = setProblems(index, posters)
  if (problems.length) die(`the export does not agree with itself:\n  ${problems.join('\n  ')}`)

  // The identity check. Only counts and the disagreeing pairs are printed.
  const evidence = identityEvidence(await readAll<GiceRow>('gice_account', 'gice_id, name'), posters)
  console.log(
    `identity: ${evidence.overlap} linked GICE accounts have a page; ${evidence.agree} carry the page's name` +
      (evidence.disagree.length
        ? `\n  not the same name (a renamed member, or the wrong number):\n${evidence.disagree
            .map((d) => `    ${d.memberId}: GICE "${d.giceName ?? ''}", forum "${d.forumName}"`)
            .join('\n')}`
        : '')
  )
  const refusal = identityRefusal(evidence)
  if (refusal && !values['allow-unverified-identity'])
    die(
      `${refusal}.\n  Pages are opened by GICE number = forum member number; without evidence for that, loading them risks ` +
        `showing a member someone else's page. Nothing was written.`
    )
  if (refusal) console.log(`identity: NOT VERIFIED (${refusal}); going on because --allow-unverified-identity is set`)

  const stored = await readAll<{ slug: string }>('wrapped_poster', 'slug', index.year)
  const kept = new Set(posters.map((p) => p.slug))
  const gone = stored.map((s) => s.slug).filter((slug) => !kept.has(slug))
  const fresh = posters.filter((p) => !stored.some((s) => s.slug === p.slug)).length
  console.log(
    `${index.year}: ${posters.length} pages in the folder (${fresh} new, ${posters.length - fresh} to write again), ` +
      `${gone.length} stored pages to delete`
  )
  if (gone.length > stored.length / 2 && !values['allow-mass-delete'])
    die(`that would delete ${gone.length} of ${stored.length} stored pages; pass --allow-mass-delete if that is meant`)

  if (values['dry-run']) return console.log('dry run: nothing written')

  const at = new Date().toISOString()
  await sequential(splitEvery(WRITE_CHUNK, posters), async (chunk) => {
    const { error } = await sudoSupabase.from('wrapped_poster').upsert(
      chunk.map((p) => rowOf(p, at)),
      { onConflict: 'year,slug' }
    )
    if (error) throw new Error(`writing wrapped_poster failed: ${error.message}`)
  })
  await sequential(splitEvery(DELETE_CHUNK, gone), async (chunk) => {
    const { error } = await sudoSupabase.from('wrapped_poster').delete().eq('year', index.year).in('slug', chunk)
    if (error) throw new Error(`deleting from wrapped_poster failed: ${error.message}`)
  })
  const { error } = await sudoSupabase
    .from('wrapped_index')
    .upsert({ year: index.year, doc: index.doc, updated_at: at }, { onConflict: 'year' })
  if (error) throw new Error(`writing wrapped_index failed: ${error.message}`)

  console.log(`done: ${posters.length} pages and the index written, ${gone.length} deleted`)
}

run().catch((e) => die((e as Error).message))
