import type { ReactNode } from 'react'

import { AssetBrowserProvider } from './browser/store'

// Holds the asset browser's state across /asset navigations: the folders read,
// the view, the sort, the favourites (docs/asset-browser.md).
const AssetLayout = ({ children }: { children: ReactNode }) => <AssetBrowserProvider>{children}</AssetBrowserProvider>
export default AssetLayout
