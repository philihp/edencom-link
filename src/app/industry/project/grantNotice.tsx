import Link from 'next/link'

import styles from './project.module.css'

// One grant warning (docs/industry-project/design.md section 9): what we
// cannot read, and the page where the grant is given. Shown only to the
// account it is about.
export const GrantNotice = ({ text }: { text: string }) => (
  <div role="note" className={styles.notice}>
    <span>{text}</span> <Link href="/account/registrations">Open your registrations &raquo;</Link>
  </div>
)
