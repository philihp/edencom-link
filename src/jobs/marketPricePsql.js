// The few shell calls of the market price export and load. Both commands talk
// to Postgres through `psql` and not through the API, because COPY is the one
// way to move 11 M rows in a single sequential pass.
//
// The connection string is the owner's: MARKET_PRICE_DB_URL, or `--db <url>`.
// It is NOT DATABASE_URL, which `pnpm run test:sql` points at a throwaway
// database.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const arg = (name) => {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : null
}

export const numberArg = (name, fallback) => (arg(name) === null ? fallback : Number(arg(name)))

export const databaseUrl = () => {
  const url = arg('--db') ?? process.env.MARKET_PRICE_DB_URL
  if (!url) throw new Error('give the Postgres connection string: MARKET_PRICE_DB_URL or --db <url>')
  return url
}

// UTC, so a timestamp prints the same on every computer, and no statement
// timeout, since the export is one long statement.
const psqlEnv = (db, extra = {}) => ({
  ...process.env,
  ...extra,
  MARKET_PRICE_DB: db,
  PGTZ: 'UTC',
  PGOPTIONS: '-c statement_timeout=0',
})

// One bash pipeline, values handed over in the environment and never pasted
// into the command text. Throws when any part of the pipeline fails.
export const bash = (db, script, extra = {}, options = {}) => {
  const result = spawnSync('bash', ['-c', `set -euo pipefail; ${script}`], {
    env: psqlEnv(db, extra),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
    maxBuffer: 16 * 1024 * 1024,
    ...options,
  })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`the command stopped with status ${result.status}`)
  return (result.stdout ?? '').trim()
}

// One statement, its answer as bare text.
export const query = (db, sql) =>
  bash(db, 'psql -d "$MARKET_PRICE_DB" -X -q -At -v ON_ERROR_STOP=1 -c "$MARKET_PRICE_SQL"', { MARKET_PRICE_SQL: sql })

export const sha256Of = (path) =>
  new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    createReadStream(path)
      .on('data', (part) => hash.update(part))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')))
  })

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// Run `run` when the module is the command itself, not when a test imports it.
export const command = (moduleUrl, tag, run) => {
  if (process.argv[1] && fileURLToPath(moduleUrl) === process.argv[1]) {
    run().catch((e) => {
      console.error(`[${tag}] FAILED`, e.message ?? e)
      process.exit(1)
    })
  }
}
