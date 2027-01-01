# Corp assets, one page at a time

Status: built 2026-12-30.

The `corp-assets` job (`src/jobs/corpAssets.js`) held each corporation's hangar
in memory two times: the whole ESI listing, and one compact entry for each open
row of `corp_asset_version`, to compare the two. The memory grew with the hangar.
Now the job holds one ESI page, and the database compares.

## The flow

1. The job makes a new `run_id` for the pull.
2. It asks ESI for a page (1,000 items) and inserts it in `corp_asset_stage`
   before it asks for the next one. It keeps only the count of rows sent and the
   rigs of the corporation's own structures.
3. After the last page, it calls `corp_asset_reconcile()` one time. In one
   transaction, the function compares the staged listing with the open rows,
   closes and opens what changed, and deletes the staged rows.
4. The steps after the reconcile (reassembly, asset value, project stock, the
   `/asset` summary, structure rigs) are as before.

## The rules

They are the rules that the job applied in memory. On the same listings, the old
job and this one give the same rows (see "How it was tested").

- An unchanged item gets no write in `corp_asset_version`.
- An item that ESI lists on two pages counts once, and the later sighting wins.
- One clock (`p_now`) stamps every close of a run.
- An item of another corporation or of a character closes there. The function
  opens versions through `corp_asset_claim()`, so this rule stays in one place.
- An item closes as vanished only when the whole listing is staged.

## What can go wrong, and what happens then

| Event                                              | Result                                                                                                                                                        |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A page fails                                       | No reconcile. The job deletes its staged rows. Nothing closes                                                                                                 |
| The process dies during the pull                   | Its rows stay, and no later run reads them, because each pull has its own `run_id`. The first reconcile after a day deletes them                              |
| Postgres restarts after a crash during the pull    | The staging table is unlogged, so it is empty then. The job sends the number of rows it staged, and the function refuses the run if the table does not have it |
| Two runs of one corporation at the same time       | Each reads its own rows. Two advisory locks put the reconciles one after the other                                                                            |
| The job runs before the migration                  | The first page fails after about 15 s of retries, the heartbeat shows the failure, and nothing changes                                                        |
| The job of the old deployment runs after the migration | It works as before: the migration only adds a table and a function                                                                                        |

The function takes the two advisory locks of the claim functions first, in their
order (character, then corp). A `character-assets` claim waits for that time, and
the compare is inside it: about 0.1 s for a 31,000-item hangar.

## The changes list

`recordReassembly` ([ship-memory.md](ship-memory.md), "Reassembly") needs the
vanished, new and changed items, and a first run opens every row. So the function
gives back only the rows that the step can use: those of a type that a pending
pack or a vanished item with a memory has, and the stacks that a pending pack
names. This list does not grow with the hangar. It is empty for almost every run,
also for a first run. Its limit is the number of items of those types.

## Measurements

Local Postgres 16 with the whole of `schema.sql`, generated listings, and the two
versions of the job on the same input. "Held" is the live heap after a full
garbage collection, at its highest point, above the 11.4 MB of loaded modules.

| Hangar        | Run           | Held before | Held now |
| ------------- | ------------- | ----------- | -------- |
| 31,000 items  | first         | 15.0 MB     | 2.4 MB   |
| 31,000 items  | 0.4% changed  | 17.6 MB     | 2.4 MB   |
| 100,000 items | first         | 44.5 MB     | 2.9 MB   |
| 100,000 items | 0.4% changed  | 53.4 MB     | 2.7 MB   |

The largest hangar in production has 30,798 open rows (2026-12-30).

**What this does not show.** The peak memory of the whole Node process (RSS) was
126 to 141 MB before and 128 to 132 MB now, with 72 to 77 MB of it there before the job
starts. Without a memory limit near it, Node lets garbage collect before it cleans
up, so this number does not follow the held data. The gain is that the
job cannot outgrow a limit: its need is now the same for each hangar size.

Time of the database work for one run:

| Hangar and run                | Before (all calls)    | Now: staging | Now: reconcile |
| ----------------------------- | --------------------- | ------------ | -------------- |
| 31,000 items, 0.4% changed    | 1.2 s (32 page reads) | 0.3 s        | 0.13 s         |
| 100,000 items, first          | not measured          | 0.7 s        | 2.4 s          |

### The write load of the staging table

The job made no write for an unchanged item. Now each listed item costs one insert
and one delete in `corp_asset_stage`, which has one index:

- A 31,000-item run fills 4.6 MB (3.3 MB of rows, 1.3 MB of index).
- Its WAL is about 1 KB, because the table is unlogged.
- In production, one daily run over the 17 corporations stages about 123,000 rows,
  near 18 MB. The history table gets about 2,500 new versions a day, as before.
- Against this, the job no longer reads each open row through PostgREST.

## Does the same design fit `character-assets`?

Yes, with three differences. It is not changed here.

- **Names.** The change signature has the player-given name of each singleton,
  from `POST /characters/{id}/assets/names/`. That endpoint takes 1,000 ids, so the
  job can ask for the names of one page and stage them with it (a `name` column).
- **Locks.** Its claims are for one character at a time, and many characters run
  side by side. The compare is inside the locks, so it would put 202 characters
  one after the other for that part, 4 times a day. Most hangars are small (half
  have fewer than 115 rows).
- **Gain.** The largest character hangar has 22,276 open rows, so the memory that
  it saves is less than for corporations. The staging load is more: about 219,000
  rows for each run, 4 runs a day.

## How it was tested

- `test/corpAssetPages.test.ts`: the pages, the staged rows, the rigs.
- `test/sql/corp_asset_stage.sql`: the function, with the cases in the table above
  that Postgres can show, and the grants.
- Old job against new job on a full local schema: a first run, then runs with 0.4%
  and 50% of the items changed. Every version row, place, rig, memory, pack
  and `/asset` summary row was the same. The input had items on two pages, items of
  another corporation and of a character, a parent that left while its contents
  stayed, a parent that ESI never lists, and absent fields.
