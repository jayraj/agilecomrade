import { useEffect, useRef, useSyncExternalStore } from 'react'
import axios from 'axios'
import { apiSnapshot, profileApi, type Snapshot } from '../api'
import { loadOfflineSnapshot, saveOfflineSnapshot } from '../utils/offlineCache'
import { setJiraTimezone } from '../utils/format'

export interface SnapshotState {
  snapshot: Snapshot | null
  loading: boolean
  error: string | null
  noProfile: boolean
  offline: boolean
}

interface StoreState extends SnapshotState {
  lastSync: string | null
}

let current: StoreState = {
  snapshot: null,
  loading: false,
  error: null,
  noProfile: false,
  offline: false,
  lastSync: null,
}

const listeners = new Set<() => void>()

const emit = (): void => {
  listeners.forEach((listener) => listener())
}

const setStore = (patch: Partial<StoreState>): void => {
  current = { ...current, ...patch }
  emit()
}

const lastSyncListeners = new Set<(lastSync: string | null) => void>()

export const subscribeLastSync = (listener: (lastSync: string | null) => void): (() => void) => {
  lastSyncListeners.add(listener)
  listener(current.lastSync)
  return () => {
    lastSyncListeners.delete(listener)
  }
}

export const refreshSnapshot = async (): Promise<void> => {
  // An explicit refresh after a decision/RAID mutation must not be swallowed by
  // an in-flight poll that started before the mutation. Let that request settle,
  // then fetch again so both screens see the new state immediately.
  if (inflight) await inflight
  return doFetch()
}

/** Test-only reset to avoid cross-test module state leaks. */
export const __resetSnapshotStoreForTests = (): void => {
  stopPolling()
  inflight = null
  pollSubscribers = 0
  activeSlug = null
  current = { snapshot: null, loading: false, error: null, noProfile: false, offline: false, lastSync: null }
  listeners.clear()
  lastSyncListeners.clear()
}

let pollTimer: ReturnType<typeof setInterval> | null = null
let pollIntervalMs = 0
let activeSlug: string | null = null
let inflight: Promise<void> | null = null
// Number of mounted polling owners. Only the last one stops the shared timer.
let pollSubscribers = 0

const applySnapshot = (data: Snapshot): void => {
  setStore({ snapshot: data, error: null, loading: false, offline: false })
  setJiraTimezone(data.jira_timezone)
  if (data.last_sync !== current.lastSync) {
    current.lastSync = data.last_sync
    lastSyncListeners.forEach((listener) => listener(data.last_sync))
  }
}

/** Auth failures mean the profile row/token is gone server-side — not a
 *  connectivity problem, so they must not be reported as "offline". */
const authErrorMessage = (err: unknown, slug: string): string | null => {
  if (!axios.isAxiosError(err)) return null
  const status = err.response?.status
  if (status !== 401 && status !== 403) return null
  return `Profile "${slug}" was removed or its access token is no longer valid — reconnect it in Settings`
}

const doFetch = (): Promise<void> => {
  if (!activeSlug) return Promise.resolve()
  if (inflight) return inflight

  const slug = activeSlug
  const promise = (async () => {
    try {
      const data = await apiSnapshot()
      // Ignore stale responses after profile/polling context changed.
      if (activeSlug !== slug) return
      applySnapshot(data)
      void saveOfflineSnapshot(slug, data)
    } catch (err) {
      if (activeSlug !== slug) return
      const authError = authErrorMessage(err, slug)
      if (authError) {
        setStore({ error: authError, offline: false, loading: false })
        return
      }
      const cached = await loadOfflineSnapshot(slug)
      if (activeSlug !== slug) return
      if (cached) {
        setStore({
          snapshot: cached,
          error: null,
          loading: false,
          offline: true,
        })
        if (cached.last_sync && cached.last_sync !== current.lastSync) {
          current.lastSync = cached.last_sync
          lastSyncListeners.forEach((listener) => listener(cached.last_sync))
        }
      } else {
        setStore({
          error: err instanceof Error ? err.message : 'Failed to load snapshot',
          loading: false,
        })
      }
    }
  })().finally(() => {
    // Don't clear an in-flight marker from a superseded request.
    if (inflight === promise) inflight = null
  })

  inflight = promise
  return promise
}

const stopPolling = (): void => {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
  pollIntervalMs = 0
  // Intentionally keep activeSlug/inflight so StrictMode remounts don't issue
  // a duplicate snapshot request when data is already loaded/in flight.
}

const startPolling = (slug: string, intervalSeconds: number, force = false): void => {
  const intervalMs = Math.max(intervalSeconds, 10) * 1000
  const slugChanged = activeSlug !== slug
  activeSlug = slug

  // Reschedule when the interval changes; otherwise reuse the running timer.
  if (pollTimer && pollIntervalMs !== intervalMs) {
    clearInterval(pollTimer)
    pollTimer = null
  }
  if (!pollTimer) {
    pollIntervalMs = intervalMs
    pollTimer = setInterval(() => void doFetch(), intervalMs)
  }

  if (!current.snapshot) {
    setStore({ loading: true })
  }

  // Fetch when forced (manual refresh), when profile changed, or when there is
  // no snapshot yet. This avoids duplicate fetches from read-only/remounting consumers.
  if (force || slugChanged || !current.snapshot) {
    void doFetch()
  }
}

const subscribe = (callback: () => void): (() => void) => {
  listeners.add(callback)
  return () => {
    listeners.delete(callback)
  }
}

const getSnapshot = (): StoreState => current

/** Read-only access to the shared snapshot store. Does not fetch or poll. */
export function useSnapshot(): SnapshotState {
  return useSyncExternalStore(subscribe, getSnapshot)
}

/** @deprecated Use useSnapshot() for reads; use useSnapshotPolling() to own fetching. */
export function useSnapshotState(): SnapshotState {
  return useSnapshot()
}

/** Owns snapshot polling/fetch lifecycle. Mount once (e.g. App shell). */
export function useSnapshotPolling(syncIntervalSeconds: number, refreshKey = 0, enabled = true): SnapshotState {
  const active = profileApi.active()
  const slug = active?.slug
  const lastRefreshKey = useRef(refreshKey)

  useEffect(() => {
    const profiles = profileApi.list()
    const hasProfile = !!slug && profiles.some((p) => p.slug === slug)
    const force = refreshKey !== lastRefreshKey.current
    lastRefreshKey.current = refreshKey

    const onOnline = (): void => {
      void doFetch()
    }
    // Going offline won't fail until the next request; trigger one so the
    // offline badge/state reflects reality promptly instead of up to a full
    // poll interval later.
    const onOffline = (): void => {
      void doFetch()
    }

    if (!enabled || !hasProfile) {
      setStore({ noProfile: !hasProfile, snapshot: null, loading: false, error: null, offline: false })
      stopPolling()
      return
    }

    pollSubscribers += 1
    setStore({ noProfile: false })
    startPolling(slug, syncIntervalSeconds, force)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)

    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
      pollSubscribers -= 1
      if (pollSubscribers <= 0) {
        pollSubscribers = 0
        stopPolling()
      }
    }
  }, [slug, syncIntervalSeconds, refreshKey, enabled])

  return useSyncExternalStore(subscribe, getSnapshot)
}
