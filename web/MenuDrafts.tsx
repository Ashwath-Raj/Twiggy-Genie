import React, { useEffect, useState } from 'react'
import type { OCRMenu } from '../server/menu-drafts.ts'
import { api } from './api'

type Row = Pick<OCRMenu['entries'][number], 'name' | 'section' | 'price' | 'currency'>
type Draft = {
  id: string
  revision: number
  original: OCRMenu
  reviewed_at: number | null
  review: Row[] | null
}
type Summary = { id: string; created: number; language: string; reviewed_at: number | null }
const emptyRow: Row = { name: '', section: '', price: null, currency: null }

export default function MenuDrafts({ latest }: { latest?: string }) {
  const [list, setList] = useState<Summary[]>([])
  const [draft, setDraft] = useState<Draft>()
  const [rows, setRows] = useState<Row[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  async function load(id?: string) {
    setBusy(true)
    setError('')
    setMessage('')
    try {
      setList(await api<Summary[]>('discovery/menu-drafts'))
      if (id) {
        const record = await api<Draft>('discovery/menu-drafts/' + id)
        setDraft(record)
        setRows(
          record.review ??
            record.original.entries.map(({ name, section, price, currency }) => ({
              name,
              section,
              price,
              currency,
            })),
        )
      }
    } catch (error) {
      setError((error as Error).message)
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    void load(latest)
  }, [latest])
  function change(index: number, patch: Partial<Row>) {
    setRows((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)))
  }
  async function save(event: React.FormEvent) {
    event.preventDefault()
    if (!draft) return
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const reviewed = await api<Draft>(
        'discovery/menu-drafts/' + draft.id,
        { rows, revision: draft.revision },
        'PUT',
      )
      setDraft(reviewed)
      setMessage('Transcription review saved.')
      setList(await api<Summary[]>('discovery/menu-drafts'))
    } catch (error) {
      setError((error as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="stack" aria-label="Saved menu scans">
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      {busy && <p role="status">Updating saved scans…</p>}
      {!list.length && !busy && <p>No saved scans.</p>}
      {!!list.length && (
        <label>
          Saved scan
          <select
            disabled={busy}
            value={draft?.id ?? ''}
            onChange={(event) => void load(event.target.value)}
          >
            <option value="" disabled>
              Choose a scan
            </option>
            {list.map((row) => (
              <option key={row.id} value={row.id}>
                {new Date(row.created).toLocaleString()} · {row.language} ·{' '}
                {row.reviewed_at ? 'Reviewed' : 'Needs review'}
              </option>
            ))}
          </select>
        </label>
      )}
      {draft && (
        <>
          <details>
            <summary>Original OCR text and scan checksum</summary>
            <pre>{draft.original.text}</pre>
            <p>OCR confidence {draft.original.source.confidence}%</p>
            <code>{draft.original.source.checksum}</code>
          </details>
          <p>
            Review the transcription and any printed prices. Saved scans do not publish menu, recipe
            or allergen facts.
          </p>
          <form className="stack" onSubmit={save}>
            {rows.map((row, i) => (
              <fieldset key={i}>
                <legend>{'Menu row ' + (i + 1)}</legend>
                <div className="row">
                  <label>
                    Dish name{' '}
                    <input
                      required
                      maxLength={150}
                      value={row.name}
                      onChange={(e) => change(i, { name: e.target.value })}
                    />
                  </label>
                  <label>
                    Section{' '}
                    <input
                      maxLength={80}
                      value={row.section}
                      onChange={(e) => change(i, { section: e.target.value })}
                    />
                  </label>
                  <label>
                    Printed price{' '}
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      max={100000}
                      value={row.price ?? ''}
                      onChange={(e) =>
                        change(
                          i,
                          e.target.value
                            ? { price: Number(e.target.value) }
                            : { price: null, currency: null },
                        )
                      }
                    />
                  </label>
                  <label>
                    Currency
                    <select
                      value={row.currency ?? ''}
                      disabled={row.price === null}
                      onChange={(e) =>
                        change(i, { currency: (e.target.value || null) as Row['currency'] })
                      }
                    >
                      <option value="">Unspecified</option>
                      {['INR', 'USD', 'EUR', 'GBP'].map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <button
                  type="button"
                  className="link"
                  onClick={() => setRows((current) => current.filter((_, k) => k !== i))}
                >
                  Remove row
                </button>
              </fieldset>
            ))}
            <div className="row">
              <button
                type="button"
                className="outline"
                disabled={busy || rows.length >= 100}
                onClick={() => setRows((current) => [...current, { ...emptyRow }])}
              >
                Add transcription row
              </button>
              <button disabled={busy || !rows.length}>Save transcription review</button>
            </div>
          </form>
          <button
            type="button"
            className="link"
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              try {
                await api('discovery/menu-drafts/' + draft.id, undefined, 'DELETE')
                setDraft(undefined)
                setRows([])
                await load()
                setMessage('Saved scan deleted.')
              } catch (error) {
                setError((error as Error).message)
              } finally {
                setBusy(false)
              }
            }}
          >
            Delete saved scan
          </button>
        </>
      )}
    </section>
  )
}
