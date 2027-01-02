/** Public origins of the app and the docs site (Cloudflare Pages default hosts). */
export const APP_ORIGIN = 'https://inboil.pages.dev'

/** Custom domain being retired. See domainMove.ts. */
export const RETIRED_APP_ORIGIN = 'https://app.inboil.app'

/** Marks the tab that receives the data. */
export const MOVE_HASH = '#move'

export const DOCS_BASE = location.hostname === 'localhost'
  ? 'http://localhost:4321'
  : 'https://inboil-site.pages.dev'
