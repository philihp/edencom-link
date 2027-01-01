import { LoadingShell, SkeletonTable } from '../../skeleton'
import { PendingAssetBrowser } from '../browser/browser'

// A folder opened from the browser shows at once, drawn from the browser's
// own store; anything else (a link from elsewhere, a fresh load) gets the
// skeleton. The heading is the location's own name, which is one of the
// things being fetched — so it's a bar rather than text.
const AssetLocationLoading = () => (
  <PendingAssetBrowser
    fallback={
      <LoadingShell crumbs>
        <SkeletonTable
          columns={['Name', 'Count', 'Value', 'Volume']}
          numeric={['Count', 'Value', 'Volume']}
          rows={12}
        />
      </LoadingShell>
    }
  />
)
export default AssetLocationLoading
