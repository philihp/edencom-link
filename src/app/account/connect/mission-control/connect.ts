// Pure rules of /account/connect/mission-control: which callback the page may
// send the account's api_token to, and the URL it sends it on. Tested in
// test/missionControlConnect.test.ts.

// The Mission Control browser extension signs in with Chrome's
// identity.launchWebAuthFlow, whose callback is always
// https://<extension id>.chromiumapp.org/<path>; an extension id is 32
// letters a to p. Chrome hands that URL to the extension and loads nothing, so
// no other callback is allowed: a token sent elsewhere would reach a web site.
const CHROMIUM_APP = /^https:\/\/[a-p]{32}\.chromiumapp\.org(\/[^\s#]*)?$/

export const MAX_STATE_LENGTH = 200

export const validCallback = (raw: string | undefined | null): string | null => {
  if (!raw || !CHROMIUM_APP.test(raw)) return null
  try {
    const url = new URL(raw)
    return url.username || url.password || url.port ? null : raw
  } catch {
    return null
  }
}

// The extension's own value, echoed back so it can match the answer to its
// request. Opaque here; only its length and characters are limited.
export const validState = (raw: string | undefined | null): string | null =>
  raw == null ? '' : raw.length <= MAX_STATE_LENGTH && /^[A-Za-z0-9._~-]*$/.test(raw) ? raw : null

// The answer goes in the fragment, which no server and no log sees.
export const callbackUrl = (
  callback: string,
  answer: { token: string; state: string } | { error: 'access_denied'; state: string }
): string => {
  const url = new URL(callback)
  url.hash = new URLSearchParams(answer).toString()
  return url.toString()
}

// The page's own address, for the login page to come back to.
export const connectPath = (callback: string, state: string): string =>
  `/account/connect/mission-control?${new URLSearchParams({ redirect_uri: callback, ...(state ? { state } : {}) })}`
