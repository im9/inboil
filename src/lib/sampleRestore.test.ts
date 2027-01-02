/** Export must wait for samples that are still being restored after a project load. */
import { describe, it, expect, vi } from 'vitest'

let finishLoad: (samples: unknown[]) => void = () => {}
vi.mock('./state.svelte.ts', () => ({
  song: { patterns: [] }, project: { id: 'p' }, samplesByCell: {},
  cellForTrack: () => undefined, bumpSongVersion: () => {},
}))
vi.mock('./storage.ts', () => ({
  loadSamples: () => new Promise(resolve => { finishLoad = resolve }),
}))

const { restoreSamples, samplesRestored, trackRestore } = await import('./sampleActions.ts')

describe('samplesRestored', () => {
  it('stays pending until restoreSamples settles', async () => {
    let ready = false
    void restoreSamples('p')
    void samplesRestored().then(() => { ready = true })
    await vi.dynamicImportSettled()
    expect(ready).toBe(false)
    finishLoad([])
    await vi.waitFor(() => expect(ready).toBe(true))
  })

  it('also waits for a restore that starts while it is waiting', async () => {
    let finishFirst = () => {}
    let finishSecond = () => {}
    let ready = false
    void trackRestore(new Promise<void>(resolve => { finishFirst = resolve }))
    const waiting = samplesRestored().then(() => { ready = true })
    void trackRestore(new Promise<void>(resolve => { finishSecond = resolve }))
    finishFirst()
    await new Promise(resolve => setTimeout(resolve))
    expect(ready).toBe(false)
    finishSecond()
    await waiting
    expect(ready).toBe(true)
  })
})
