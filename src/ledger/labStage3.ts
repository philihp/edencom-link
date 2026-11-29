// The ledger stage 3 lab (docs/ledger/stage-3.md, protocol step 2;
// docs/ledger/lab.md "Stage 3").
//
//   pnpm run ledger-lab-stage3 -- setup [--dir lab/ledger-copy]   make the lab database and load a copy
//   pnpm run ledger-lab-stage3 -- measure                         print the stage 3 measurements
//
// The stage 2 lab (src/ledger/labStage2.ts), with the shapes that stage 3
// reads too: the two transaction tables and the order versions, cut from
// schema.sql with their indexes and policies, and the stage 3 migration on
// top. The same guard: the database is on this computer (C8) and its name
// starts with `ledger_` (LAB_STAGE3_DATABASE_URL, else `ledger_stage3` on
// the Supabase local stack).
import { resolve } from 'node:path'

import { runMeasure, runSetup, setupSql, stage2Url } from './labStage2.ts'

const LOCAL_STAGE3 = 'postgresql://postgres:postgres@127.0.0.1:54322/ledger_stage3'

export const MIGRATION = 'supabase/migrations/20261129054623_ledger_trade_link.sql'

// The production tables stage 3 reads beyond those of stage 2.
export const STAGE3_SHAPES = [
  'character_wallet_transaction',
  'corp_wallet_transaction',
  'character_order_over_time',
] as const

const args = process.argv.slice(2)
const flag = (name: string): string | undefined => {
  const i = args.indexOf(name)
  return i === -1 ? undefined : args[i + 1]
}

const csv = (dir: string, name: string) => `'${resolve(dir, `${name}.csv`).replace(/'/g, "''")}'`

// The production `character_order` view is part of the shape the table
// statements leave out; the stage 3 objects do not read it.
export const stage3Extra = (dir: string) => ({
  shapes: STAGE3_SHAPES,
  after: [
    `\\copy public.character_wallet_transaction (transaction_id, registration_id, date, type_id, quantity, unit_price, is_buy, client_id, location_id, journal_ref_id, seen_at, is_personal) from ${csv(dir, 'character_wallet_transaction')} with (format csv, header true)`,
    `\\copy public.corp_wallet_transaction (transaction_id, registration_id, date, type_id, quantity, unit_price, is_buy, client_id, location_id, journal_ref_id, seen_at, corporation_id, division) from ${csv(dir, 'corp_wallet_transaction')} with (format csv, header true)`,
    `insert into public.character_order_over_time overriding system value select * from ledger_lab.character_order_over_time;`,
    `\\i ${MIGRATION}`,
  ],
})

const commands: Record<string, (url: string) => void> = {
  setup: (url) => {
    const dir = flag('--dir') ?? 'lab/ledger-copy'
    runSetup(url, setupSql(dir, stage3Extra(dir)))
  },
  measure: (url) => runMeasure(url, 'docs/ledger/lab/stage-3-measure.sql'),
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const command = commands[args[0] ?? '']
  if (command === undefined) {
    console.error('usage: pnpm run ledger-lab-stage3 -- setup [--dir <copy>] | measure')
    process.exit(1)
  }
  command(stage2Url(process.env.LAB_STAGE3_DATABASE_URL ?? LOCAL_STAGE3))
}
