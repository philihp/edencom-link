// A `next` path a sign-in flow may send the visitor back to: a path on this
// site, and nothing that a browser could read as another site.
//
// Rejected: anything not starting with one `/`; `//host` (protocol-relative);
// a backslash anywhere (browsers read `/\host` as `//host`); control
// characters (a tab or newline is dropped by URL parsers, which would turn
// `/<tab>/host` into `//host`); and anything over 512 characters. What is left
// is resolved against a stand-in origin and must stay on it.
const ORIGIN = 'https://edencom.invalid'

export const safeNextPath = (next: string | null | undefined): string | undefined => {
  if (typeof next !== 'string' || next.length === 0 || next.length > 512) return undefined
  if (!next.startsWith('/') || next.startsWith('//')) return undefined
  // eslint-disable-next-line no-control-regex
  if (/[\\\u0000-\u001f\u007f]/.test(next)) return undefined
  try {
    const url = new URL(next, ORIGIN)
    return url.origin === ORIGIN ? `${url.pathname}${url.search}` : undefined
  } catch {
    return undefined
  }
}
