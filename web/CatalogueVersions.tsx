import { useRead } from './ReadStatus'
import React, { useState } from 'react'
import { api } from './api'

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
  const [chosen, select] = useState('')
  const [revision, refresh] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const path = 'catalogue/versions'
  const { data: versions = [], status: listStatus } = useRead<Version[]>(
    path,
    'catalogue versions',
    revision,
  )
  const { data: selection, status: detailsStatus } = useRead<Details>(
    chosen ? path + '/' + chosen : '',
    'catalogue details',
    revision,
  )
  async function submit(path: string, payload: unknown) {
    setLoading(true)
    setError('')
    setMessage('')
    try {
      const saved = await api<Version>(path, payload)
      select(saved.id)
      refresh((n) => n + 1)
      setMessage('Catalogue version is ' + saved.status.replaceAll('_', ' ') + '.')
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
        {loading && <p role="status">Saving the catalogue version…</p>}
        {listStatus}
        {detailsStatus}
        {!listStatus && !versions.length && <p>No catalogue submissions yet.</p>}
        {versions.length > 0 && (
          <label>
            Review a version
            <select
              disabled={loading}
              value={chosen}
              onChange={(event) => {
                select(event.target.value)
                setMessage('')
                setError('')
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
