import { LoadingShell, SkeletonTable } from '../skeleton'
import { PendingAssetBrowser } from './browser/browser'

// Back to the systems list from the browser draws at once from its store;
// a fresh visit waits on the chart and the systems list behind this.
const AssetsLoading = () => (
  <PendingAssetBrowser
    fallback={
      <LoadingShell title="Assets">
        <SkeletonTable columns={['System', 'Count']} numeric={['Count']} rows={10} />
      </LoadingShell>
    }
  />
)
export default AssetsLoading
