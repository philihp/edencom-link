# Posting Wrapped (members only)

`/2026wrapped` and `/2026wrapped/<slug>` show one year of the Goonfleet forum as statistics: one page for the whole board and one page for each member with 10 or more posts in 2026. The numbers come from the owner's local archive of the forum. The forum is for members only, and so are these pages.

## Who can see what

| Visitor | `/2026wrapped` | Their own page | Another member's page |
| --- | --- | --- | --- |
| Not signed in | Link to sign in with GICE | n/a | The page, if it is public or the visitor holds its share link. Otherwise the GICE link. |
| Signed in, no GICE account linked | Link to link GICE | n/a | The page, if it is public, shared with their corporation or alliance, or opened by its share link. Otherwise the GICE link. |
| Signed in with GICE | The page | The page | The page, if its owner shared it with them. Otherwise a 404. |

- A page is private until its owner shares it. The owner uses the share dialog on their own page. The dialog is the one the rest of the site uses: public, a signed link, one or more of the owner's corporations, one or more of their alliances.
- The GICE link goes to `/account/gice?next=<the page>`. After sign-in the visitor comes back to that page.
- A visitor who is not signed in gets the same GICE link for a page that exists and for a page that does not. A guessed address tells nothing.
- On `/2026wrapped` a poster's name is a link only if the viewer can open that page. All other names are plain text.
- Two parts of a page are for its owner only, whatever they share: "Chatty with" (it names other members), and the `SKILL.md` copy that has their example posts and the "Talks with" line. A shared view gets a `SKILL.md` without these.
- A save in the share dialog with nothing selected is refused. On these pages a row that names no one is the public row, and public must be a choice.

## Who owns a page

The archive's `author.id` is the forum's member number. GICE sign-in gives the site the same number: `gice_account.gice_id` is the OIDC `sub`, which `docs/gice-auth.md` calls the forum account id. A page belongs to the account whose `gice_id` equals the page's `forum_member_id`. Names are never used to decide this: two members can have names that give the same slug, and a member can change their name.

This rule was not tested against the live forum or the live database. Thus the import tests it: see "The identity check" below.

An account with no GICE link owns no page. A member with no account here has a page that nobody can open and nobody can share.

## Where the rules are

| What | Where |
| --- | --- |
| The decision (owner, share, GICE link, 404) | `src/app/2026wrapped/gate.ts`, pure, `test/wrappedGate.test.ts` |
| Who the viewer is, whose page it is, the share ladder | `src/app/2026wrapped/access.ts` over `src/app/shareLadder.ts` |
| Corporation and alliance membership | Postgres: `share_audience_matches()` through the policy on `wrapped_share`, `test/sql/wrapped_share.sql` |
| The signed link | `src/shareToken.ts`, as for all share links |
| The return path after sign-in | `src/app/account/lib/safeNext.ts`, `test/safeNext.test.ts` |

## Tables

Migration `20270101025244_posting_wrapped.sql`.

- `wrapped_poster`: one row for each `(year, slug)`. `forum_member_id` is the owner's member number (never 0, which is the archive's row for guests and deleted members). `doc` is what a shared view can show. `owner_doc` is for the owner only. Service role only: RLS is on with no policy, and `anon` and `authenticated` have no grant.
- `wrapped_index`: one row for each year, the document behind `/2026wrapped`. Service role only, as above.
- `wrapped_share`: the standard share row (`corporation_ids`, `alliance_ids`, `secret`), keyed on `(user_id, year)`. The owner manages their own row. The audience policy lets a viewer find the rows aimed at them. The row names an account, not a page: the page it opens is found from the account's GICE number when the page is read.

The pages read `wrapped_poster` and `wrapped_index` through the service role, and only after `gate.ts` gave its answer. Do not add another reader.

## Loading the data

Two steps, so that the files can be read and changed before they are loaded.

```bash
pnpm run wrapped-export -- ~/wrapped-export/2026
pnpm run wrapped-import -- ~/wrapped-export/2026 --dry-run
pnpm run wrapped-import -- ~/wrapped-export/2026
```

- `wrapped-export` (`src/wrappedExport.ts`, pipeline `src/wrapped/measure.ts`) reads `~/.gsf-index/forum.db` read-only and writes `index.json` and `posters/<slug>.json`. It does not contact the forum. It refuses an output folder inside this repository. Options: `--year`, `--min-posts`, `--db`.
- `wrapped-import` (`src/wrappedImport.ts`, rules `src/wrapped/exportFile.ts`) upserts the files on the service role (`SUPABASE_URL`, `SUPABASE_SERVICE_KEY`). It deletes stored pages of that year that are not in the folder, and refuses to delete more than half without `--allow-mass-delete`.

### The identity check

Before it writes, the import reads `gice_account` and compares. For each linked GICE account whose number is also a page's member number, the GICE name and the forum name must be the same (compared as slugs). At least 80% must agree. The import prints the pairs that do not agree.

- If fewer agree, the import stops and writes nothing. The numbers then probably do not mean the same thing, and loaded pages would open for the wrong members.
- If no linked account has a page, the import also stops: there is nothing to compare.
- `--allow-unverified-identity` skips the stop. Use it only on a local database with no GICE accounts.

## Other people's words in the data

These fields of the export contain text that a member wrote, or that names a member. Change or remove them in the JSON files before the import if they must not be hosted.

| Field | Content | Who sees it |
| --- | --- | --- |
| `ownerDoc.skill` | Up to six of the owner's posts, word for word (500 characters each at most), and the names of up to six members they talk with | Owner |
| `ownerDoc.quotes`, `.quotedBy`, `.neighbours` | Names of other members, with counts | Owner |
| `doc.awards[].excerpt` | Up to 240 characters of one post of the owner | Shared view |
| `doc.awards[].topicTitle`, `doc.threads[].title`, thread titles in both `skill` texts | Thread titles, which other members wrote | Shared view |
| `doc.boards[].name`, `doc.threads[].board`, `signatureWords[].board`, `index.all[].board` | Names of forum sections | Shared view, and the index |
| `doc.topWords`, `.onlyTheirs`, `.phrases`, `.openers`, `.closers`, `.signatureWords`, `.signaturePhrases` | Words and short runs of words the owner used (up to four words) | Shared view |
| `index.topOfEach`, `.records`, `.all` | Every poster's name with their counts, favorite section, most used emoji and top signature word | All members with GICE |

Quoted text is removed before anything is measured, so a post excerpt is the poster's own text.

## The SKILL.md

Each page has a folded `SKILL.md` that tells a model how to write like that member. It is made from counts only (`src/wrapped/skill.ts`). It tells the reader to say that the result is an imitation, never to post it as that member, and never to use it to put words in their mouth. Keep that line; `test/wrappedExport.test.ts` checks that both copies have it.

## Limits

- The archive is a partial copy of the forum. All counts are lower bounds.
- A link to one post is `<topic url>?p=<post id>#entry<post id>`. This was never tested against the forum.
- Quote matching is by text and finds about 90% of quotes.
- The forum's own smilies are pictures and are not in the archive.
- A GICE link is proof of membership at the time of the link. A member who left keeps access to `/2026wrapped` and to their own page.
- The year is fixed: the route is `src/app/2026wrapped/` and `WRAPPED_YEAR` in `access.ts`. The tables take other years.
