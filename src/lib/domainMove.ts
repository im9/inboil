/**
 * One-time move of all user data from the retired custom domain to pages.dev.
 *
 * Browser storage is per origin, and storage inside a cross-site iframe is
 * partitioned, so the only way across is two top-level windows: the retired
 * origin opens the new one and posts items to it one by one, each acknowledged
 * so that at most one sample is in flight.
 *
 * Delete this BEFORE the domain expires (steps in docs/ai/BACKLOG.md): whoever
 * registers it next could otherwise post projects into the app.
 */
import { listProjects, loadProject, loadSamples, saveProject, saveSample, loadAllUserPresets, saveUserPreset, type StoredProject, type StoredSample, type StoredPreset } from './storage.ts'
import { loadAllMeta, loadMeta, readSample, restoreEntry, type PoolEntry } from './audioPool.ts'
import { validateRecoverySnapshot, validateSongData } from './validate.ts'
import { APP_ORIGIN, MOVE_HASH, RETIRED_APP_ORIGIN } from './siteUrls.ts'

const MOVED_KEY = 'inboil-moved'
const PREFS_KEY = 'inboil'

// The new tab has to download and start before it answers; 30s covers a slow
// mobile connection (bundle < 2 MB at ~1 Mbps is ~16s) with margin.
const READY_TIMEOUT_MS = 30_000
// An item is a single audio file at most. Copying tens of MB in memory and writing it
// to local disk takes a few seconds, so 30s without an answer means the tab is gone.
const ITEM_TIMEOUT_MS = 30_000

type MoveItem =
  | { kind: 'pool'; entry: PoolEntry; data: ArrayBuffer }
  | { kind: 'preset'; preset: StoredPreset }
  | { kind: 'sample'; sample: StoredSample; projectUpdatedAt: number }
  | { kind: 'project'; project: StoredProject }
  | { kind: 'prefs'; raw: string }

/** Why a move stopped; MovePage turns the reason into text. */
export class MoveError extends Error {
  constructor(readonly reason: 'blocked' | 'timeout') {
    super(`move ${reason}`)
  }
}

type ToNew = { type: 'move-item'; item: MoveItem } | { type: 'move-end' }
type ToOld = { type: 'move-ready' } | { type: 'move-ack'; ok: boolean }

// ── Retired origin: sender ───────────────────────────────────────────

const isUserEntry = (e: PoolEntry) => !e.folder.startsWith('factory/')

/** What this browser holds that was added or edited since its last complete move. */
async function pendingData() {
  const movedAt = Number(localStorage.getItem(MOVED_KEY) ?? 0)
  return {
    pool: (await loadAllMeta()).filter(e => isUserEntry(e) && e.addedAt > movedAt),
    presets: (await loadAllUserPresets()).filter(p => p.createdAt > movedAt),
    projects: (await listProjects()).filter(p => p.updatedAt > movedAt),
  }
}

export async function hasDataToMove(): Promise<boolean> {
  const { pool, presets, projects } = await pendingData()
  return pool.length + presets.length + projects.length > 0
}

/** Apply a crash-recovery snapshot that is newer than the saved project. */
function withRecovery(project: StoredProject): StoredProject {
  const raw = localStorage.getItem('inboil_recovery')
  if (!raw) return project
  try {
    const rec = validateRecoverySnapshot(JSON.parse(raw))
    if (rec.projectId !== project.id || rec.timestamp <= project.updatedAt) return project
    return { ...project, song: rec.song, updatedAt: rec.timestamp }
  } catch (e) {
    console.warn('[move] recovery snapshot ignored:', e)
    return project
  }
}

/** Wait for the next matching message from the other window. */
function nextMessage<T>(source: Window, origin: string, timeoutMs: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const done = () => { clearTimeout(timer); window.removeEventListener('message', onMessage) }
    const onMessage = (e: MessageEvent) => {
      if (e.source !== source || e.origin !== origin) return
      if (typeof e.data?.type !== 'string' || !e.data.type.startsWith('move-')) return
      done()
      resolve(e.data as T)
    }
    const timer = setTimeout(() => { done(); reject(new MoveError('timeout')) }, timeoutMs)
    window.addEventListener('message', onMessage)
  })
}

/**
 * Open the new origin and send everything. Must run inside a click handler
 * (popup blockers). Returns the names of items that could not be moved.
 */
export async function moveAll(): Promise<string[]> {
  const startedAt = Date.now()
  const win = window.open(`${APP_ORIGIN}/${MOVE_HASH}`, '_blank')
  if (!win) throw new MoveError('blocked')
  await nextMessage<ToOld>(win, APP_ORIGIN, READY_TIMEOUT_MS)

  const send = async (item: MoveItem) => {
    const ack = nextMessage<ToOld>(win, APP_ORIGIN, ITEM_TIMEOUT_MS)
    win.postMessage({ type: 'move-item', item } satisfies ToNew, APP_ORIGIN)
    const reply = await ack
    if (reply.type !== 'move-ack' || !reply.ok) throw new Error(`${item.kind} was not stored`)
  }

  const failed: string[] = []
  /** One unreadable item must not keep the rest from moving. */
  const attempt = async (name: string, run: () => Promise<void>) => {
    try { await run() } catch (e) {
      if (e instanceof MoveError) throw e
      console.warn(`[move] ${name} failed:`, e)
      failed.push(name)
    }
  }

  const { pool, presets, projects } = await pendingData()
  for (const entry of pool) {
    await attempt(entry.name, async () => {
      const data = await readSample(entry)
      if (!data) throw new Error('file is missing')
      await send({ kind: 'pool', entry, data })
    })
  }
  for (const preset of presets) {
    await attempt(preset.name, () => send({ kind: 'preset', preset }))
  }
  for (const { id, name } of projects) {
    await attempt(name, async () => {
      const stored = await loadProject(id)
      if (!stored) throw new Error('project is missing')
      const project = withRecovery(stored)
      // Project last: a failure leaves no project that looks complete
      for (const sample of await loadSamples(id)) {
        await send({ kind: 'sample', sample, projectUpdatedAt: project.updatedAt })
      }
      await send({ kind: 'project', project })
    })
  }
  // Prefs last: they name the project to open, which has to exist by then
  const prefs = localStorage.getItem(PREFS_KEY)
  if (prefs) await attempt('settings', () => send({ kind: 'prefs', raw: prefs }))

  win.postMessage({ type: 'move-end' } satisfies ToNew, APP_ORIGIN)
  // The start time, so that edits made in another tab during the move count as pending
  if (failed.length === 0) localStorage.setItem(MOVED_KEY, String(startedAt))
  return failed
}

// ── New origin: receiver ─────────────────────────────────────────────

export const isReceivingMove = () =>
  location.origin === APP_ORIGIN && location.hash === MOVE_HASH && window.opener != null

/** Keep this origin's own prefs, but open the moved project if none was open here. */
function applyPrefs(raw: string): void {
  const own = localStorage.getItem(PREFS_KEY)
  if (!own) { localStorage.setItem(PREFS_KEY, raw); return }
  const prefs = JSON.parse(own)
  if (prefs.lastProjectId) return
  localStorage.setItem(PREFS_KEY, JSON.stringify({ ...prefs, lastProjectId: JSON.parse(raw).lastProjectId }))
}

async function hasNewerProject(id: string, updatedAt: number): Promise<boolean> {
  const existing = await loadProject(id)
  return existing != null && existing.updatedAt > updatedAt
}

/** Store one item. Safe to repeat, and never replaces newer data on this origin. */
async function applyItem(item: MoveItem): Promise<void> {
  switch (item.kind) {
    case 'pool':
      if (!await loadMeta(item.entry.id)) await restoreEntry(item.entry, item.data)
      return
    case 'preset': {
      const { voiceId, name, params } = item.preset
      const same = (await loadAllUserPresets()).some(p =>
        p.voiceId === voiceId && p.name === name && JSON.stringify(p.params) === JSON.stringify(params))
      if (!same) await saveUserPreset(voiceId, name, params)
      return
    }
    case 'sample': {
      const s = item.sample
      if (await hasNewerProject(s.projectId, item.projectUpdatedAt)) return
      await saveSample(s.projectId, s.trackId, s.patternIndex, s.name, s.buffer, s.packId)
      return
    }
    case 'project':
      validateSongData(item.project.song)
      if (!await hasNewerProject(item.project.id, item.project.updatedAt)) await saveProject(item.project)
      return
    case 'prefs':
      applyPrefs(item.raw)
  }
}

/** Receive everything from the opener. Call before the app reads its storage. */
export async function receiveMove(): Promise<void> {
  const opener = window.opener as Window
  history.replaceState(null, '', location.pathname)
  const reply = (msg: ToOld) => opener.postMessage(msg, RETIRED_APP_ORIGIN)
  let next = nextMessage<ToNew>(opener, RETIRED_APP_ORIGIN, ITEM_TIMEOUT_MS)
  reply({ type: 'move-ready' })
  for (;;) {
    const msg = await next
    if (msg.type !== 'move-item') return
    let ok = true
    try { await applyItem(msg.item) } catch (e) { ok = false; console.warn('[move] item failed:', e) }
    next = nextMessage<ToNew>(opener, RETIRED_APP_ORIGIN, ITEM_TIMEOUT_MS)
    reply({ type: 'move-ack', ok })
  }
}
