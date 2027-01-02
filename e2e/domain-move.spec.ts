/**
 * Moving user data from the retired custom domain to pages.dev.
 * Both real origins are served from the dev server, so storage separation and
 * the cross-window transfer are the browser's own.
 */
import { test, expect, type BrowserContext, type Page } from '@playwright/test'

const OLD = 'https://app.inboil.app'
const NEW = 'https://inboil.pages.dev'

// The dev server sends the app as hundreds of unbundled modules, each proxied through
// context.route, so a cold mount gets most of the 30s test budget, not the 5s default.
const APP_MOUNT = { timeout: 20_000 }

async function serveBothOrigins(context: BrowserContext) {
  for (const origin of [OLD, NEW]) {
    await context.route(`${origin}/**`, async route => {
      const url = route.request().url().replace(origin, 'http://localhost:5173')
      await route.fulfill({ response: await route.fetch({ url }) })
    })
  }
}

/** Write a project with a sample, a preset and a pool file through the app's own modules. */
async function seed(page: Page) {
  // A static file on the origin, so the app's own redirect does not run first
  await page.goto(`${OLD}/samples/factory.json`)
  const canWritePool = await page.evaluate(() => 'createWritable' in FileSystemFileHandle.prototype)
  test.skip(!canWritePool, 'The pool needs OPFS createWritable')
  await page.evaluate(async () => {
    const load = (p: string) => import(/* @vite-ignore */ p)
    const storage = await load('/src/lib/storage.ts')
    const pool = await load('/src/lib/audioPool.ts')
    const song = await (await fetch('/demo-song.json')).json()
    await storage.saveProject({ id: 'p1', name: 'moved song', song: { ...song, name: 'moved song' }, createdAt: 1, updatedAt: 2 })
    await storage.saveSample('p1', 0, 0, 'kick.wav', new Uint8Array([1, 2, 3]).buffer)
    await storage.saveUserPreset('Kick', 'my kick', { decay: 0.5 })
    await pool.restoreEntry(
      { id: 'hash', path: 'mine/loop.wav', name: 'loop', folder: 'mine', duration: 1, sampleRate: 44100, size: 3, waveform: new Float32Array(128), addedAt: 1 },
      new Uint8Array([4, 5, 6]).buffer,
    )
    localStorage.setItem('inboil', JSON.stringify({ v: 1, lang: 'en', visited: true, lastProjectId: 'p1' }))
  })
}

test.beforeEach(async ({ context }) => {
  await serveBothOrigins(context)
})

test.afterEach(async ({ context }) => {
  await context.unrouteAll({ behavior: 'ignoreErrors' })
})

test('retired domain without data redirects to the new one', async ({ page }) => {
  await page.goto(OLD)
  await page.waitForURL(`${NEW}/`)
  await expect(page.locator('.app')).toBeVisible(APP_MOUNT)
})

test('one tap moves projects, samples, presets and pool, then redirects from then on', async ({ page, context }) => {
  await seed(page)
  await page.goto(OLD)
  const popup = context.waitForEvent('page')
  await page.locator('.move-btn.primary').click()
  const fresh = await popup
  await expect(page.getByText('All done')).toBeVisible()
  await expect(fresh.locator('.app')).toBeVisible(APP_MOUNT)
  await expect(fresh.locator('.welcome-backdrop')).toHaveCount(0)

  const moved = await fresh.evaluate(async () => {
    const load = (p: string) => import(/* @vite-ignore */ p)
    const storage = await load('/src/lib/storage.ts')
    const pool = await load('/src/lib/audioPool.ts')
    const samples = await storage.loadSamples('p1')
    const entry = await pool.loadMeta('hash')
    return {
      project: (await storage.loadProject('p1'))?.name,
      sample: [...new Uint8Array(samples[0].buffer)],
      presets: (await storage.loadAllUserPresets()).map((p: { name: string }) => p.name),
      pool: [...new Uint8Array((await pool.readSample(entry))!)],
      hash: location.hash,
      factoryReady: !pool.needsFactoryInstall(), // moved songs may use factory packs
    }
  })
  expect(moved).toEqual({ project: 'moved song', sample: [1, 2, 3], presets: ['my kick'], pool: [4, 5, 6], hash: '', factoryReady: true })

  await page.goto(OLD)
  await page.waitForURL(`${NEW}/`)
})

test('data already on the new domain is not overwritten', async ({ page, context }) => {
  await seed(page)
  await page.goto(`${NEW}/samples/factory.json`)
  await page.evaluate(async () => {
    const load = (p: string) => import(/* @vite-ignore */ p)
    const storage = await load('/src/lib/storage.ts')
    const pool = await load('/src/lib/audioPool.ts')
    const song = await (await fetch('/demo-song.json')).json()
    // Same project, edited later here (seed() uses updatedAt 2)
    await storage.saveProject({ id: 'p1', name: 'newer', song, createdAt: 1, updatedAt: 3 })
    await storage.saveSample('p1', 0, 0, 'kick.wav', new Uint8Array([9]).buffer)
    // A different sample at the path that the moved one uses
    await pool.restoreEntry(
      { id: 'other', path: 'mine/loop.wav', name: 'other', folder: 'mine', duration: 1, sampleRate: 44100, size: 1, waveform: new Float32Array(128), addedAt: 1 },
      new Uint8Array([7]).buffer,
    )
  })
  await page.goto(OLD)
  const popup = context.waitForEvent('page')
  await page.locator('.move-btn.primary').click()
  const fresh = await popup
  await expect(page.getByText('All done')).toBeVisible()
  const kept = await fresh.evaluate(async () => {
    const load = (p: string) => import(/* @vite-ignore */ p)
    const storage = await load('/src/lib/storage.ts')
    const pool = await load('/src/lib/audioPool.ts')
    const read = async (id: string) => [...new Uint8Array((await pool.readSample(await pool.loadMeta(id)))!)]
    return {
      project: (await storage.loadProject('p1')).name,
      sample: [...new Uint8Array((await storage.loadSamples('p1'))[0].buffer)],
      existing: await read('other'),
      moved: await read('hash'),
    }
  })
  expect(kept).toEqual({ project: 'newer', sample: [9], existing: [7], moved: [4, 5, 6] })
})

test('one broken song is named, the rest still moves, and the data stays reachable', async ({ page, context }) => {
  await seed(page)
  await page.evaluate(async () => {
    const storage = await import(/* @vite-ignore */ '/src/lib/storage.ts' as string)
    // Newest, so it is sent before the good one
    await storage.saveProject({ id: 'bad', name: 'broken song', song: { bpm: 120 }, createdAt: 1, updatedAt: 9 })
  })
  await page.goto(OLD)
  const popup = context.waitForEvent('page')
  await page.locator('.move-btn.primary').click()
  const fresh = await popup
  await expect(page.getByRole('alert')).toContainText('broken song')
  const names = await fresh.evaluate(async () => {
    const storage = await import(/* @vite-ignore */ '/src/lib/storage.ts' as string)
    return (await storage.listProjects()).map((p: { name: string }) => p.name)
  })
  expect(names).toEqual(['moved song'])

  await page.goto(OLD)
  await expect(page.locator('.move-btn.primary')).toBeVisible()
})

test('a song edited on the retired domain after the move can be moved again', async ({ page, context }) => {
  await seed(page)
  await page.evaluate(() => localStorage.setItem('inboil-moved', String(Date.now())))
  await page.goto(OLD)
  await page.waitForURL(`${NEW}/`)

  await page.goto(`${OLD}/samples/factory.json`)
  await page.evaluate(async () => {
    const storage = await import(/* @vite-ignore */ '/src/lib/storage.ts' as string)
    await storage.saveUserPreset('Kick', 'later', {})
  })
  await page.goto(OLD)
  const popup = context.waitForEvent('page')
  await page.locator('.move-btn.primary').click()
  await popup
  await expect(page.getByText('All done')).toBeVisible()
})
