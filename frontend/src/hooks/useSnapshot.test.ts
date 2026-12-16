import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Snapshot } from '../api'

const { apiSnapshotMock } = vi.hoisted(() => ({ apiSnapshotMock: vi.fn() }))

vi.mock('../api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api')>()),
  apiSnapshot: apiSnapshotMock,
}))
vi.mock('../utils/offlineCache', () => ({
  loadOfflineSnapshot: vi.fn().mockResolvedValue(null),
  saveOfflineSnapshot: vi.fn(),
}))

import { useSnapshot, useSnapshotPolling, __resetSnapshotStoreForTests } from './useSnapshot'

const snapshot = {
  last_sync: '2024-01-01T00:00:00Z',
  jira_timezone: 'UTC',
} as unknown as Snapshot

const seedProfile = (): void => {
  localStorage.setItem('srr2_profiles', JSON.stringify([{ slug: 'abc', token: 'x'.repeat(32) }]))
  localStorage.setItem('srr2_active_profile', 'abc')
}

const advance = async (ms: number): Promise<void> => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

describe('snapshot polling lifecycle', () => {
  beforeEach(() => {
    __resetSnapshotStoreForTests()
    localStorage.clear()
    sessionStorage.clear()
    apiSnapshotMock.mockReset()
    apiSnapshotMock.mockResolvedValue(snapshot)
    seedProfile()
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('fetches once on mount', async () => {
    const { unmount } = renderHook(() => useSnapshotPolling(10))
    await advance(0)
    expect(apiSnapshotMock).toHaveBeenCalledTimes(1)
    unmount()
  })

  it('keeps polling on the configured interval', async () => {
    const { unmount } = renderHook(() => useSnapshotPolling(10))
    await advance(0)
    await advance(10_000)
    expect(apiSnapshotMock).toHaveBeenCalledTimes(2)
    unmount()
  })

  it('stops polling once the last polling owner unmounts', async () => {
    const { unmount } = renderHook(() => useSnapshotPolling(10))
    await advance(0)
    const calls = apiSnapshotMock.mock.calls.length
    unmount()
    await advance(60_000)
    expect(apiSnapshotMock.mock.calls.length).toBe(calls)
  })

  it('does not fetch when only read-only consumers mount', async () => {
    const owner = renderHook(() => useSnapshotPolling(10))
    await advance(0)
    const calls = apiSnapshotMock.mock.calls.length

    const reader = renderHook(() => useSnapshot())
    await advance(0)
    await advance(10_000)

    // one poll interval tick from owner, no extra fetch from reader
    expect(apiSnapshotMock.mock.calls.length).toBe(calls + 1)

    reader.unmount()
    owner.unmount()
  })

  it('does not double-fetch on remount when snapshot already exists', async () => {
    const first = renderHook(() => useSnapshotPolling(10))
    await advance(0)
    expect(apiSnapshotMock).toHaveBeenCalledTimes(1)
    first.unmount()

    const second = renderHook(() => useSnapshotPolling(10))
    await advance(0)
    expect(apiSnapshotMock).toHaveBeenCalledTimes(1)
    second.unmount()
  })

  it('refetches when refreshKey changes', async () => {
    const { rerender, unmount } = renderHook(
      ({ refreshKey }) => useSnapshotPolling(10, refreshKey),
      { initialProps: { refreshKey: 0 } },
    )
    await advance(0)
    expect(apiSnapshotMock).toHaveBeenCalledTimes(1)

    rerender({ refreshKey: 1 })
    await advance(0)
    expect(apiSnapshotMock).toHaveBeenCalledTimes(2)
    unmount()
  })

  it('does not fetch or poll when disabled', async () => {
    const { unmount } = renderHook(() => useSnapshotPolling(10, 0, false))
    await advance(0)
    await advance(30_000)
    expect(apiSnapshotMock).toHaveBeenCalledTimes(0)
    unmount()
  })
})
