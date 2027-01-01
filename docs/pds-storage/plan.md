# Plan: keep each user's data encrypted on their own PDS

Status: plan with the owner's decisions, 2026-12-31. Step 1 (Sign in with
Bluesky, docs/atproto-auth.md) is built. Nothing below it is built.

## The goal (philihp, 2026-12-31)

Store Edencom data on the user's own atproto PDS instead of our Supabase
database, to stop a growing cost (for users who sign in with atproto). The data is encrypted so that only the user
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
can put user data in from a Next.js app. Not used (decision 3).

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

## Decisions (philihp, 2026-12-31)

1. **Recovery:** a user who signs in through EVE SSO with a character of the
   same `owner` hash gets their account back. (The account part already works:
   `characterCallbackPlan` signs a cookie-less caller into the account that
   holds that `(character_id, owner)`.)
2. **Nothing migrates.** Existing data stays in Postgres. PDS storage is only
   for a user who signs in with atproto: for them, we may store their data on
   their PDS.
3. **Use atproto Spaces**, not Veil.

## Proposed design

### Where the records go

- One personal space per user: type `link.edencom.vault`, policy
  `personalspace`, key `literal:self`. Not the public repo, not the firehose.
- Our app asks for `space:link.edencom.vault?authority=self` (plus
  `manage=create` once, to make the space) in a new authorization, only when
  the user turns PDS storage on.
- Large, few records: one encrypted blob per snapshot (for example one hangar
  snapshot per extract), referenced by a small record with the collection
  name, the time and the key id. This keeps us far under the write limit.
- Record keys are TIDs; the collection name is the only clear text.

### Encryption inside the space

Spaces stop other people, not the PDS operator. So the records are still
encrypted, with our own envelope format (Veil is not used):

- Each user has a key pair. Our jobs **encrypt to the user's public key**
  (HPKE with AES-256-GCM), so a job can write but cannot read back.
- Each kind of data (a "collection": hangar, wallet, industry jobs, and so on)
  has its own content key, wrapped to the user's public key.
- **Republishing parts:** when the user shares a collection or one item, the
  browser wraps that collection key to our service key, or to the reader's
  key. Our program can then open that part and nothing else.
- **Key recovery, from decision 1:** the user's private key is also kept
  wrapped to a recovery key of ours, released only to a session that just
  proved the same EVE `owner` hash through EVE SSO. This makes the account
  recoverable, at a cost: with that escrow, "only the user can read it" holds
  against the PDS operator and other people, but not against us acting
  deliberately. The alternative (no escrow, passkey and recovery code only)
  loses the data when the user loses both.

### What is stored

For an atproto user who turns it on: the data our extracts pull for their
characters, written to their space as it is pulled. Postgres keeps what the
pages query (a cache that can be built again from the space), so pages work
the same. Which collections go first is the first decision of stage 4.

## Stages

1. **Sign in with Bluesky.** Done (PR 1487). Stores the atproto session.
2. **Encryption library, no I/O.** Envelope encryption in TypeScript (WebCrypto
   and a reviewed HPKE library), with tests: wrap and unwrap, rotate, share one
   collection, recovery wrap. Pure, like `src/fittingArchive.ts`.
3. **Keys.** Make the user's key pair in the browser; store the public key and
   the recovery-wrapped private key. Release the recovery copy after an EVE SSO
   login with the same `owner` hash.
4. **Write to a space.** Ask for the `space:` scope, create the personal space
   with `@atproto/lex`, and write the first collection there as ciphertext from
   its extract job. Add the cross-instance lock around token refresh.
5. **Read back.** A page decrypts from the space in the browser.
6. **More collections**, one at a time.
7. **Sharing model** (to define): which parts our program may open, and how a
   reader gets them.
