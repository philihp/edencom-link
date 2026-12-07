import Link from 'next/link'

import styles from './project.module.css'

// One grant warning (docs/industry-project/design.md section 9): what we
// cannot read, and the two pages where the grant is given. The grant is
// turned on in the request template on the ESI Access page, since the
// registrations page has no tick box for a corporation job; with
// `from=characters` its save button goes on to EVE's sign-in. The
// registrations page has the re-auth button for a character whose token
// trails a template that asks for the grant already. Shown only to the
// account it is about.
export const GrantNotice = ({ text }: { text: string }) => (
  <div role="note" className={styles.notice}>
    <span>{text}</span> <Link href="/settings/grants?from=characters">Open ESI Access &raquo;</Link>{' '}
    <Link href="/account/registrations">Open your registrations &raquo;</Link>
  </div>
)
