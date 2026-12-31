# Sign in with Bluesky (atproto OAuth)

A visitor can log in to edencom.link, register, or link an account from
settings with any atproto account (Bluesky or another PDS). This is the first
step of docs/pds-storage/plan.md: the stored atproto session is what a later
stage uses to write the user's encrypted data to their own PDS.

## Why our own client, not a Supabase provider

Supabase Auth has custom OAuth2/OIDC providers since April 2026, but atproto
OAuth does not fit them:

- Every atproto authorization server requires pushed authorization requests
  (PAR) and DPoP-bound tokens. Supabase's custom providers do neither.
- The `client_id` is the https URL of our client metadata document, and the
  client signs in with `private_key_jwt`. Supabase's custom providers send a
  client id and a client secret.
- The authorization server is different for each user (their PDS, or its
  entryway such as bsky.social). A Supabase provider has one fixed issuer.
- atproto gives no email address under the `atproto` scope.

So, like GICE (docs/gice-auth.md), it is our own client, and a verified
callback mints a Supabase session with `mintSession()`. The protocol work
(handle and DID resolution, PAR, PKCE, DPoP, token refresh, and the check that
the DID really is hosted by the server that issued the token) is done by
`@atproto/oauth-client-node`.

## The flow

- `/account/atproto?handle=` (route handler) starts it. `handle` is what the
  visitor typed: a handle, a DID, an https PDS URL, or nothing for the Bluesky
  entryway's own account picker (`authorizeInput` in
  `src/app/account/atproto/identity.ts`, tested). A random nonce goes to the
  library as the app state and into a 10-minute cookie, so a callback link
  cannot sign somebody else in.
- `/account/atproto/callback` lets the library finish the round trip, checks
  the nonce, then decides by who arrived:
  - a signed-in member: link the DID to their account (`?bluesky=conflict`
    on settings if it belongs to another account);
  - a DID already linked: sign its account in;
  - anyone else: register on the spot. Registration is open
    (docs/open-registration.md), so there is no completion page. An anonymous
    session is converted in place, no session gets a new account
    (`giceCompletionPlan`, the same rule keyed on the DID).
- New accounts get the placeholder address `bsky-<plc id>@sso.edencom.link`
  (a hash for a `did:web`), which `mintSession()` needs. `/account/email`
  upgrades it like any SSO placeholder.
- `/account/atproto/client-metadata.json` and `/account/atproto/jwks.json`
  serve the client metadata (our client_id) and the public key.

The client is confidential (`private_key_jwt`, ES256). An untrusted public
client is held to two-week sessions; a confidential client's session has no
limit, with each refresh token good for at most 180 days. The only scope asked
for is `atproto` (identity). The storage stage asks for more, through a new
authorization, when it needs it.

## Schema

Migration `20261231001500_atproto_account.sql`:

- `atproto_account`: `did` (PK, never the handle) to `user_id` (unique),
  display-only `handle` and `pds_url`. Service role writes; owners read their
  own row.
- `atproto_oauth_state`, `atproto_oauth_session`: the two stores the library
  asks for. They hold DPoP private keys and tokens, so they are service-role
  only (RLS on, no policy, no grant). A state row older than an hour is swept
  on the next write.
- `sweepable_anonymous_users()` spares an anonymous account that a Bluesky link
  made real, as it does for GICE.

## Configuration

- `ATPROTO_PUBLIC_URL`: the https origin the client metadata is served from
  (`https://edencom.link`). The client_id must be exactly the URL the
  authorization server fetches, so it is set, not read off the request.
- `ATPROTO_PRIVATE_KEY`: one ES256 private JWK as JSON. Make one with:

  ```sh
  node -e "import('@atproto/oauth-client-node').then(async ({JoseKey}) => console.log(JSON.stringify((await JoseKey.generate(['ES256'], 'edencom-1')).privateJwk)))"
  ```

With either unset, the button and the settings row do not show, the start
route answers 503 and the metadata routes 404.

atproto OAuth needs a public https URL, so it does not run on
`localhost:3000` as it is. A preview deployment with its own
`ATPROTO_PUBLIC_URL` works.

## Not yet

- No unlink button (GICE has none either).
- `growth_metrics()` still counts a Bluesky account as `email`.
- No lock around token refresh across instances (`requestLock` runs the
  function at once). Sign-in restores a session only inside the request that
  made it, so that is safe now. The storage stage must add one.
