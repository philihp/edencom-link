import { notFound, redirect } from 'next/navigation'

import { establishedUser } from '@/app/account/lib/establishedUser'

import styles from '../../auth.module.css'
import { allowMissionControl, denyMissionControl } from './actions'
import { connectPath, validCallback, validState } from './connect'

// The page the Mission Control browser extension opens (Chrome
// identity.launchWebAuthFlow) to connect to Edencom Link: the signed-in member
// allows it, and the page sends the account's api_token back to the
// extension's chromiumapp.org callback, which /api/character/status then
// accepts. A request with any other callback is a 404.
export const metadata = { title: 'Connect Mission Control' }

const ConnectMissionControl = async ({
  searchParams,
}: {
  searchParams: Promise<{ redirect_uri?: string; state?: string }>
}) => {
  const params = await searchParams
  const callback = validCallback(params.redirect_uri)
  const state = validState(params.state)
  if (!callback || state == null) notFound()

  const user = await establishedUser()
  if (!user) redirect(`/account/login?next=${encodeURIComponent(connectPath(callback, state))}`)

  return (
    <main className={styles.wrap}>
      <div className={styles.card}>
        <h1 className={styles.title}>Connect Mission Control</h1>
        <p className={styles.intro}>Mission Control reads the position, ship, clones and skills of your characters.</p>
        <form>
          <input type="hidden" name="redirect_uri" value={callback} />
          <input type="hidden" name="state" value={state} />
          <button className={`primary ${styles.submit}`} formAction={allowMissionControl}>
            Allow
          </button>
          <button className={`quiet ${styles.submit}`} formAction={denyMissionControl}>
            Cancel
          </button>
        </form>
      </div>
    </main>
  )
}

export default ConnectMissionControl
