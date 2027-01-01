import { WRAPPED_PATH } from './access'
import type { WrappedGate } from './gate'
import styles from './wrapped.module.css'

// What a visitor sees in place of a page they may not open yet: a link to sign
// in with GICE (Goonfleet's own sign-in), which brings them back to the page
// they asked for. Plain anchors, not next/link: /account/gice is a route
// handler that redirects off-site.
//
// The same words are shown whether or not the page exists, so a guessed
// address confirms nothing.
export const GiceGate = ({ gate, next }: { gate: WrappedGate; next: string }) => {
  const href = `/account/gice?next=${encodeURIComponent(next.startsWith(WRAPPED_PATH) ? next : WRAPPED_PATH)}`
  return (
    <div className={styles.gate}>
      <h1>Posting Wrapped 2026</h1>
      {gate.kind === 'link-gice' ? (
        <>
          <p>
            These pages are for members of the Goonfleet forum, and your account here has no GICE sign-in linked to it
            yet. Link it to see your own page.
          </p>
          <p>
            <a href={href}>Link your GICE account</a>
          </p>
        </>
      ) : (
        <>
          <p>
            These pages are for members of the Goonfleet forum. Sign in with GICE to see your own page. Someone else’s
            page opens only if they shared it with you.
          </p>
          <p>
            <a href={href}>Sign in with GICE</a>
          </p>
        </>
      )}
    </div>
  )
}
