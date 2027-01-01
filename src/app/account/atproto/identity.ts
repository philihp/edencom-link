import { createHash } from 'node:crypto'

// The pure rules of Sign in with Bluesky (docs/atproto-auth.md): what the
// visitor typed into the login box, and the placeholder address an account
// made through Bluesky signs in under. No I/O, so `node --test` can import it.

// Where the authorization flow starts when the visitor typed nothing: the
// Bluesky entryway, which shows its own account picker. Any other PDS works
// too, typed as a handle, a DID or an https URL.
export const DEFAULT_ENTRYWAY = 'https://bsky.social'

const HANDLE = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$/
const DID = /^did:(plc|web):[a-zA-Z0-9._:%-]+$/

// What to hand to client.authorize(): a handle, a DID or a PDS / entryway URL.
// A pasted "@name.bsky.social" loses its @, a bare name with no dot gets
// ".bsky.social", and anything that is none of these is null (the start route
// answers it with the login page again).
export const authorizeInput = (typed: string | null | undefined): string | null => {
  const raw = (typed ?? '').trim()
  if (raw === '') return DEFAULT_ENTRYWAY
  if (DID.test(raw)) return raw
  if (/^https:\/\//i.test(raw)) {
    try {
      const url = new URL(raw)
      return url.protocol === 'https:' && !url.username && !url.password ? url.origin : null
    } catch {
      return null
    }
  }
  const handle = raw.replace(/^@/, '').toLowerCase()
  const withDomain = handle.includes('.') ? handle : `${handle}.bsky.social`
  return HANDLE.test(withDomain) ? withDomain : null
}

// A did:plc identifier is 24 base32 characters, so it fits the local part of
// an address as it is. A did:web carries a domain (dots, colons, %-escapes),
// so it is hashed instead: the address only has to be unique and stable, never
// read.
export const atprotoEmail = (did: string, domain: string): string => {
  const plc = /^did:plc:([a-z2-7]{24})$/.exec(did)
  const local = plc ? plc[1] : createHash('sha256').update(did).digest('hex').slice(0, 32)
  return `bsky-${local}@${domain}`
}

// The display handle and PDS from the DID document that
// com.atproto.repo.describeRepo returns. The handle is the first at:// alias;
// "handle.invalid" is what a PDS answers when the handle no longer verifies.
export const handleAndPds = (describeRepo: unknown): { handle: string | null; pdsUrl: string | null } => {
  const body = (describeRepo ?? {}) as {
    handle?: unknown
    didDoc?: { service?: { id?: unknown; type?: unknown; serviceEndpoint?: unknown }[] }
  }
  const handle = typeof body.handle === 'string' && body.handle !== 'handle.invalid' ? body.handle : null
  const pds = (body.didDoc?.service ?? []).find(
    (s) => s?.id === '#atproto_pds' || (typeof s?.id === 'string' && s.id.endsWith('#atproto_pds'))
  )
  const pdsUrl = typeof pds?.serviceEndpoint === 'string' ? pds.serviceEndpoint : null
  return { handle, pdsUrl }
}
