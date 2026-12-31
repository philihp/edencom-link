# Plan: keep each user's data encrypted on their own PDS

Status: research and plan, 2026-12-31. Step 1 (Sign in with Bluesky,
docs/atproto-auth.md) is built. Nothing below it is built.

## The goal (philihp, 2026-12-31)

Store Edencom data on the user's own atproto PDS instead of our Supabase
database, to stop a growing cost. The data is encrypted so that only the user
can read it. Our program can decrypt parts of it to republish them to other
people, under a sharing model that is not defined yet. For now: be able to
store it encrypted on a PDS.

## What exists today (checked 2026-12-31)

### Private data in atproto itself: Spaces (public beta)

atproto Spaces went to public beta on 2026-12-01
([launch post](https://atproto.com/blog/the-spaces-public-beta-is-now-live),
[spec](https://atproto.com/specs/space),
[guide](https://atproto.com/guides/spaces),
[data guide](https://atproto.com/guides/spaces-data)).

- A space is a set of records with a boundary of access. Records stay in each
  member's own PDS, and sync on a separate path, not the public firehose or
  relay.
- The `personalspace` policy gives access to the space authority (the user)
  only. A `literal:self` key gives one space of a type per account.
- An app asks for it with OAuth `space:` scopes, for example
  `space:link.edencom.hangar?authority=self`. `read_self` reads only the
  user's own records.
- The reference PDS, Bluesky's hosts and the large independent hosts updated
  on launch day.
- **Spaces are access control, not encryption.** The PDS operator and any
  sync service with a credential can read the records.
- TypeScript SDK: `@atproto/lex`.

This is the right home for our records: they are not in the public repo, and
the firehose does not carry them.

### Encryption on top of a PDS: Veil

[aubrika/veil](https://github.com/aubrika/veil) is the open-source "encrypted
PDS" project. It is a record format and a client library that keeps
ciphertext on an ordinary, unmodified PDS.

- Rust, version 1.0 (the first tagged release), about 60 commits, MPL-2.0.
- Post-quantum suite: ML-KEM-1024, ML-DSA-87, AES-256-GCM.
- Per-reader keys, "audiences", records with slots that each open for a
  different set of readers, reader removal, recovery keys. This is close to
  "only the user, plus parts that our program may open".
- **No JavaScript or TypeScript client.** Only a TypeScript checker for its
  test vectors.
- **Not reviewed.** Its README says 1.0 is not yet for secrets that matter, and
  that a later release may not read what 1.0 writes.

So it has moved: it has a 1.0 and the right model. It is not yet something we
can put user data in from a Next.js app. Two ways to use it later: compile it
to WASM (we already ship a WASM engine, the dogma engine), or implement its
format in TypeScript against its test vectors.

### Other projects

- Obsidian PDS Sync and atproto-sync encrypt notes in the client
  (AES-256-GCM or XChaCha20-Poly1305) and store ciphertext as normal records.
  The atproto maintainers advise against ciphertext in the public repo: the
  firehose archives it, and an attacker can work on it offline forever.
  Spaces removes that problem.
- ezpds (Rust PDS) has only a design for an encrypted notification relay.

## Facts that limit the plan

1. **Write rate.** Bluesky's PDS hosts allow 5,000 points an hour and 35,000 a
   day per account; a create is 3 points, so at most 1,666 creates an hour and
   11,666 a day ([rate limits](https://docs.bsky.app/docs/advanced-guides/rate-limits)).
   Today an extract writes a row for each changed item. On a PDS we must write
   a few large records per extract (for example one blob per hangar snapshot),
   not one record per row.
2. **No queries.** A PDS gives records by key and lists them; it does not do
   SQL. Ciphertext cannot be queried at all. Pages that sum, filter or join
   (assets, industry, `/structure`) still need the data in Postgres, or in the
   browser after it decrypts.
3. **Where our cost is.** On 2026-12-13 the database was 7.4 GB. The largest
   tables were shared market and game data (market prices, public contracts,
   the SDE mirror, heartbeats), not data one user owns. Moving user data to
   PDSs removes the per-user part of the growth, not all of it.
4. **Who encrypts.** Our extract jobs write the data, not the user's browser.
   If the server must not read it later, the server must encrypt it to a key
   it cannot open.

## Proposed design

### Keys

- Each user has a key pair. The private key never leaves the user's devices:
  it is derived in the browser from a passkey (WebAuthn PRF), or kept wrapped
  by a passphrase.
- Our jobs **encrypt to the user's public key** (HPKE: X25519 or ML-KEM, with
  AES-256-GCM). A job can write but cannot read back what it wrote. This is
  what makes "only the user can read it" true even though the server fetches
  the data from ESI.
- Each kind of data (a "collection": hangar, wallet, industry jobs, mail, and
  so on) has its own content key. A record is encrypted with its collection's
  key, and the collection key is wrapped to the user's public key.
- **Republishing parts:** when the user shares a collection (or one item), the
  browser wraps that collection key to our service key, or to the reader's key.
  Our program can then open that part and nothing else. Stopping a share
  rotates the collection key for new records. This is Veil's audience model,
  so a later move to Veil keeps the same shape.

### Records

- One space per user, `link.edencom.vault` with the `personalspace` policy and
  key `literal:self`. Not the public repo.
- Large, few records: one encrypted blob per snapshot (for example one hangar
  snapshot per extract), referenced by a small record with the collection
  name, the time and the key id. This keeps us far under the write limit.
- The record names say nothing that the ciphertext hides: the record key is a
  TID, and the collection name is the only clear text.

### What moves first

The data that is the user's own, is read rarely, and is not queried across
users:

1. The fittings archive (`marshalled_fitting`) and item memory: small, written
   by the user, read one at a time.
2. EVE mail copies (`character_mail`): the most private data we keep.
3. Cold history: closed SCD-2 versions older than N days, kept on the PDS and
   dropped from Postgres.

Current data that pages query stays in Postgres as a cache that can be built
again, until the pages can decrypt in the browser.

## Stages

1. **Sign in with Bluesky.** Done in this PR. Stores the atproto session.
2. **Encryption library, no I/O.** Envelope encryption in TypeScript (WebCrypto
   and a reviewed HPKE library), with tests: wrap and unwrap, rotate, share one
   collection. Pure, like `src/fittingArchive.ts`.
3. **Keys in the browser.** Passkey PRF to derive the user key; the public key
   is stored on the PDS and in Postgres. A recovery code.
4. **Write to a space.** Ask for the `space:` scope, create the personal space,
   write the fittings archive there as ciphertext. Add the cross-instance lock
   around token refresh.
5. **Read back.** `/fitting/marshalled` decrypts in the browser.
6. **Move the next collection**, one at a time, each with a measure of the
   database space it frees.
7. **Sharing model** (to define): which parts our program may open, and how
   a reader gets them.

## Questions for philihp

- Keys: is a passkey on the user's device acceptable as the only key, with a
  recovery code? If the user loses both, their data on the PDS is gone. That
  is what "only the user has access" means.
- What to move first: the fittings archive (smallest, easiest to prove) or
  the mail copy (most private)?
- Veil: wait for a TypeScript client or a review, or build our own envelope
  format now and keep it close to Veil's model so we can move later?
