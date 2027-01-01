// `pnpm run wrapped-export` — measure one year of the members' forum archive and write the
// "Posting Wrapped" documents as JSON, for `pnpm run wrapped-import` to load
// (docs/posting-wrapped.md). Run by the owner on the machine that holds the archive:
//
//   pnpm run wrapped-export -- ~/wrapped-export/2026 [--year 2026] [--min-posts 10] [--db <forum.db>]
//
// The archive (~/.gsf-index/forum.db, or GSF_DB / GSF_HOME) is opened READ-ONLY and nothing is
// fetched from the forum. The output is members-only content: it goes in a folder OUTSIDE this
// repository (a folder inside it is refused), one `posters/<slug>.json` per poster with
// --min-posts or more posts in the year, plus `index.json`. Two steps rather than one so the
// files can be read, and trimmed, before anything is loaded.
//
// The folder is emptied first, and only if this script made it (it carries a marker file).
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import { loadArchive } from './wrapped/archive.ts'
import { scriptArgs } from './wrapped/cliArgs.ts'
import { measureYear } from './wrapped/measure.ts'

const MARKER = '.wrapped-export'

const die = (message: string): never => {
  console.error(`wrapped-export: ${message}`)
  process.exit(1)
}

const { values, positionals } = parseArgs({
  args: scriptArgs(process.argv.slice(2)),
  allowPositionals: true,
  options: {
    year: { type: 'string', default: '2026' },
    'min-posts': { type: 'string', default: '10' },
    db: { type: 'string' },
  },
})

const expandHome = (path: string): string => path.replace(/^~(?=$|\/)/, homedir())

if (positionals.length !== 1)
  die('usage: pnpm run wrapped-export -- <output folder> [--year 2026] [--min-posts 10] [--db <forum.db>]')
if (!/^\d{4}$/.test(values.year)) die(`--year must be a year such as 2026; got ${values.year}`)
const year = Number(values.year)
const minPosts = Math.max(1, Number(values['min-posts']) || 10)
const db = resolve(
  expandHome(values.db ?? process.env.GSF_DB ?? join(process.env.GSF_HOME ?? join(homedir(), '.gsf-index'), 'forum.db'))
)
const out = resolve(expandHome(positionals[0]))

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..')
if (!relative(repo, out).startsWith('..'))
  die(`${out} is inside the repository. The export is members-only content: write it somewhere else.`)
if (!existsSync(db)) die(`no archive at ${db}`)
if (existsSync(out) && readdirSync(out).length > 0 && !existsSync(join(out, MARKER)))
  die(`${out} exists and was not made by this script; refusing to empty it`)

const started = Date.now()
console.log(`archive  ${db} (opened read-only)\nyear     ${year}\noutput   ${out}\n`)

const { posters, index, stats } = measureYear(loadArchive(db), year, minPosts, new Date())

rmSync(out, { recursive: true, force: true })
mkdirSync(join(out, 'posters'), { recursive: true })
writeFileSync(join(out, MARKER), 'Made by `pnpm run wrapped-export`. Members-only content. Safe to delete.\n')
writeFileSync(join(out, 'index.json'), `${JSON.stringify(index, null, 1)}\n`)
for (const poster of posters)
  writeFileSync(join(out, 'posters', `${poster.slug}.json`), `${JSON.stringify(poster, null, 1)}\n`)

console.log(`posts            ${stats.posts}
posters          ${stats.posters} (${posters.length} with ${minPosts} or more posts have a page)
quotes matched   ${stats.quoteBlocksMatched} of ${stats.quoteBlocks} (${index.doc.matched})
files            ${posters.length + 1}
time             ${((Date.now() - started) / 1000).toFixed(1)}s
next             pnpm run wrapped-import -- ${out} --dry-run`)
