import React, { useEffect, useState } from 'react'
import { api } from './api'

// A retry only reloads data. A failed write always needs a separate user action.
export function ReadStatus({
  label,
  error,
  retry,
}: {
  label: string
  error?: string
  retry: () => void
}) {
  return error ? (
    <div className="row" role="alert">
      <span>{error}</span>
      <button type="button" className="outline" onClick={retry}>
        Retry {label}
      </button>
    </div>
  ) : (
    <p role="status">Loading {label}…</p>
  )
}

// Keys include every query argument. Never render a previous filter's data for a
// new query, or allow an older response to replace the result of a retry.
export function useRead<T>(
  path: string,
  label: string,
  version: number | string = 0,
  poll = 0,
  query?: Record<string, unknown>,
) {
  const [attempt, retry] = useState(0)
  const body = JSON.stringify(query)
  const key = JSON.stringify([path, body, version, attempt])
  const [result, set] = useState<{ key: string; data?: T; error?: string }>()
  useEffect(() => {
    if (!path) {
      set(undefined)
      return
    }
    let active = true,
      running = false
    const load = async () => {
      if (running) return
      running = true
      try {
        if (body && !['restaurants/search', 'menu', 'group'].includes(path))
          throw Error('Cannot retry a write as a read.')
        const data = await api<T>(path, body ? JSON.parse(body) : undefined)
        if (active) set({ key, data })
      } catch (e) {
        if (active) set({ key, error: (e as Error).message || 'Data unavailable.' })
      } finally {
        running = false
      }
    }
    void load()
    const interval = poll ? window.setInterval(load, poll) : undefined
    return () => {
      active = false
      window.clearInterval(interval)
    }
  }, [path, body, key, poll])
  const refresh = () => retry((x) => x + 1)
  const current = result?.key === key ? result : undefined
  return {
    data: current?.data,
    loading: !!path && !current,
    refresh,
    status:
      path && (!current || current.error) ? (
        <ReadStatus label={label} error={current?.error} retry={refresh} />
      ) : null,
  }
}
