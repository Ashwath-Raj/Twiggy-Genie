import React, { useEffect, useState } from 'react'
import { api, apiRaw } from './api'

type Version = {
  id: string
  status: 'draft' | 'approved' | 'published' | 'rolled_back'
  fingerprint: string
  created: number
}
type Details = Version & {
  inputs: unknown
  audit: { action: string; actor: number | null; created: number }[]
}
const nextAction = { draft: 'approve', approved: 'publish', published: 'rollback' } as const
const actionLabels = {
  approve: 'Approve version',
  publish: 'Publish version',
  rollback: 'Withdraw version',
}

export function CatalogueVersions() {
  const [versions, setVersions] = useState<Version[]>([])
  const [selection, setSelection] = useState<Details>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const path = 'catalogue/versions'
  useEffect(() => {
    let active = true
    api<Version[]>(path).then(
      (values) => {
        if (active) setVersions(values)
      },
      (failure: Error) => {
        if (active) setError(failure.message)
      },
    )
    return () => {
      active = false
    }
  }, [])
  async function submit(path: string, payload: unknown) {
    setLoading(true)
    setError('')
    setMessage('')
    try {
      const result = await apiRaw(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify(payload),
      })
      const saved = (await result.json()) as Version
      const [versions, current] = await Promise.all([
        api<Version[]>('catalogue/versions'),
        api<Details>('catalogue/versions/' + saved.id),
      ])
      setVersions(versions)
      setSelection(current)
      setMessage('Catalogue version is ' + current.status.replaceAll('_', ' ') + '.')
    } catch (failure) {
      setError((failure as Error).message)
    } finally {
      setLoading(false)
    }
  }
  const action =
    selection && selection.status !== 'rolled_back' ? nextAction[selection.status] : undefined
  return (
    <details>
      <summary>Catalogue intake and version history</summary>
      <div className="stack">
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault()
            try {
              const text = new FormData(event.currentTarget).get('version')
              void submit(path, JSON.parse(String(text)))
            } catch {
              setError('Enter a valid JSON catalogue submission.')
            }
          }}
        >
          <label>
            Structured catalogue submission (JSON)
            <textarea name="version" rows={8} required maxLength={24000} />
          </label>
          <small>
            Supply INR prices, listing IDs and the source reference. Unverified menus stay in the
            review history.
          </small>
          <button type="submit" className="outline" disabled={loading}>
            Stage for review
          </button>
        </form>
        {versions.length > 0 && (
          <label>
            Review a version
            <select
              value={selection?.id ?? ''}
              onChange={(event) => {
                if (!event.target.value) return setSelection(undefined)
                void api<Details>(path + '/' + event.target.value).then(
                  setSelection,
                  (failure: Error) => setError(failure.message),
                )
              }}
            >
              <option value="">Choose a version</option>
              {versions.map((version) => (
                <option value={version.id} key={version.id}>
                  {new Date(version.created).toLocaleString()} ·{' '}
                  {version.status.replaceAll('_', ' ')} · {version.id.slice(0, 8)}
                </option>
              ))}
            </select>
          </label>
        )}
        {selection && (
          <>
            <details>
              <summary>Submitted listing and source</summary>
              <pre>{JSON.stringify(selection.inputs, null, 2)}</pre>
            </details>
            <ol aria-label="Catalogue version history">
              {selection.audit.map((entry) => (
                <li key={entry.action}>
                  {entry.action} · {new Date(entry.created).toLocaleString()}
                </li>
              ))}
            </ol>
            {action && (
              <form
                key={selection.id + action}
                className="stack"
                onSubmit={(event) => {
                  event.preventDefault()
                  void submit(path + '/' + selection.id + '/actions', {
                    action,
                    fingerprint: selection.fingerprint,
                    acknowledge: true,
                  })
                }}
              >
                <label>
                  <input type="checkbox" required />
                  {action === 'rollback'
                    ? 'Withdraw these listings from sale and keep their previous receipts.'
                    : 'I reviewed the submitted listings and their source.'}
                </label>
                <button className="outline" type="submit" disabled={loading}>
                  {actionLabels[action]}
                </button>
              </form>
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
        {message && <p role="status">{message}</p>}
      </div>
    </details>
  )
}
