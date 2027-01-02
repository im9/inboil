import { checkBrowserCompat } from './lib/compat'
import { APP_ORIGIN, MOVE_HASH, RETIRED_APP_ORIGIN } from './lib/siteUrls.ts'
import './app.css'

const compatError = checkBrowserCompat()
if (compatError) {
  const el = document.getElementById('app')!
  const wrap = document.createElement('div')
  wrap.style.cssText = 'display:flex;align-items:center;justify-content:center;height:100vh;padding:2rem;text-align:center;font-family:system-ui,sans-serif'
  const inner = document.createElement('div')
  const h1 = document.createElement('h1')
  h1.style.cssText = 'font-size:1.5rem;margin-bottom:1rem'
  h1.textContent = 'inboil requires a modern browser'
  const p1 = document.createElement('p')
  p1.style.cssText = 'color:#9A9680;line-height:1.6'
  p1.textContent = compatError
  const p2 = document.createElement('p')
  p2.style.cssText = 'margin-top:1rem;color:#9A9680'
  p2.textContent = 'Please use Chrome 66+, Firefox 76+, or Safari 14.1+.'
  inner.append(h1, p1, p2)
  wrap.appendChild(inner)
  el.appendChild(wrap)
} else {
  void start()
}

/** Handle the move off the retired custom domain (see domainMove.ts), then mount the app. */
async function start(): Promise<void> {
  // Everyone else skips loading the move code
  if (location.origin !== RETIRED_APP_ORIGIN && location.hash !== MOVE_HASH) return mountApp()

  const move = await import('./lib/domainMove.ts')
  if (location.origin === RETIRED_APP_ORIGIN) {
    // If storage cannot be read, show the move page rather than redirecting away from the data
    if (!await move.hasDataToMove().catch(() => true)) {
      location.replace(APP_ORIGIN)
      return
    }
    const [{ mount, unmount }, { default: MovePage }] = await Promise.all([import('svelte'), import('./lib/components/MovePage.svelte')])
    const page = mount(MovePage, {
      target: document.getElementById('app')!,
      props: { onstay: () => { void unmount(page); void mountApp() } },
    })
    return
  }
  // Must finish before App is imported: state.svelte.ts reads prefs at import time
  if (move.isReceivingMove()) {
    const [{ mount, unmount }, { default: MoveReceiving }] = await Promise.all([import('svelte'), import('./lib/components/MoveReceiving.svelte')])
    const page = mount(MoveReceiving, { target: document.getElementById('app')! })
    await move.receiveMove().catch(e => console.warn('[move] receive stopped:', e))
    // Moved songs may use factory packs, which restore as silence until they are installed
    const { installFactorySamples } = await import('./lib/audioPool.ts')
    await installFactorySamples().catch(e => console.warn('[move] factory install failed:', e))
    await unmount(page)
  }
  await mountApp()
}

async function mountApp(): Promise<void> {
  const [{ mount }, { default: App }] = await Promise.all([import('svelte'), import('./App.svelte')])
  mount(App, { target: document.getElementById('app')! })

  // Global error boundary — catch unhandled errors and show fatal dialog
  const { showFatalError } = await import('./lib/fatalError.svelte.ts')
  window.addEventListener('unhandledrejection', (e) => {
    const msg = e.reason instanceof Error ? e.reason.message : String(e.reason ?? 'Unknown')
    // Skip redundant reports for errors already shown via showFatalError
    if (msg.includes('[fatal]')) return
    showFatalError('UNK-001', msg)
  })
  window.addEventListener('error', (e) => {
    showFatalError('UNK-001', e.message || 'Unknown error')
  })
}
