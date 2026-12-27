import React, { useEffect, useRef, useState } from 'react'
import type { OCRMenu } from '../server/discovery/menu-drafts.ts'
import { api } from './api'
import { MenuPricePublish } from './MenuPricePublish'

type Row = Pick<
  OCRMenu['entries'][number],
  'name' | 'section' | 'price' | 'currency' | 'description' | 'sourceIndex'
>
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
  const latestRequest = useRef(0)
  const [failedRead, rememberRead] = useState<{ id?: string }>()
  async function load(id?: string) {
    const request = ++latestRequest.current
    rememberRead(undefined)
    setDraft(undefined)
    setRows([])
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const entries = await api<Summary[]>('discovery/menu-drafts')
      if (request !== latestRequest.current) return
      setList(entries)
      if (id) {
        const record = await api<Draft>('discovery/menu-drafts/' + id)
        if (request !== latestRequest.current) return
        setDraft(record)
        setRows(
          record.review ??
            record.original.entries.map(
              ({ name, section, price, currency, description }, sourceIndex) => ({
                name,
                section,
                price,
                currency,
                description,
                sourceIndex,
              }),
            ),
        )
      }
    } catch (error) {
      if (request === latestRequest.current) {
        rememberRead({ id })
        setError((error as Error).message)
      }
    } finally {
      if (request === latestRequest.current) setBusy(false)
    }
  }
  useEffect(() => {
    void load(latest)
    return () => {
      latestRequest.current++
    }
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
      {failedRead && (
        <button
          type="button"
          disabled={busy}
          className="outline"
          onClick={() => void load(failedRead.id)}
        >
          Retry saved scans
        </button>
      )}
      {!failedRead && !list.length && !busy && <p>No saved scans.</p>}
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
            {draft.original.pages ? (
              draft.original.pages.map((page) => (
                <details key={page.page}>
                  <summary>
                    Page {page.page} · {page.confidence}% OCR confidence
                  </summary>
                  <pre>{page.text}</pre>
                </details>
              ))
            ) : (
              <pre>{draft.original.text}</pre>
            )}
            <p>OCR confidence {draft.original.source.confidence}%</p>
            <code>{draft.original.source.checksum}</code>
          </details>
          {!!draft.original.unmatched.length && (
            <details>
              <summary>Unmatched text for review</summary>
              <ul>
                {draft.original.unmatched.map(({ text, region }, i) => (
                  <li key={i}>
                    {region && 'Page ' + region.page + ' · Column ' + region.column + ' · '}
                    {text}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {draft.original.limited && (
            <p role="status">Only the first 100 entries are available in this draft.</p>
          )}
          <p>
            Review the transcription and printed prices. Restaurant operators can publish reviewed
            INR prices to matching catalogue dishes.
          </p>
          <form className="stack" onSubmit={save}>
            {rows.map((row, i) => {
              const source =
                row.sourceIndex === undefined ? undefined : draft.original.entries[row.sourceIndex]
              return (
                <fieldset key={i} disabled={busy}>
                  <legend>{'Menu row ' + (i + 1)}</legend>
                  {source?.regions?.map((region, index) => (
                    <small key={index}>
                      Page {region.page} · Column {region.column} · {region.raw}{' '}
                    </small>
                  ))}
                  {source?.confidence && (
                    <p>
                      Name {source.confidence.name}% · Price {source.confidence.price}%
                      {source.confidence.description !== undefined &&
                        ' · Description ' + source.confidence.description + '%'}
                      {source.reviewRequired && ' · Verify transcription'}
                    </p>
                  )}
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
                  <label>
                    Printed description
                    <textarea
                      maxLength={500}
                      value={row.description ?? ''}
                      onChange={(e) => change(i, { description: e.target.value })}
                    />
                  </label>
                  <button
                    type="button"
                    className="outline"
                    onClick={() => setRows((current) => current.filter((_, k) => k !== i))}
                  >
                    Remove row
                  </button>
                </fieldset>
              )
            })}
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
          {draft.review && (
            <MenuPricePublish
              key={draft.id + ':' + draft.revision}
              draft={draft.id}
              revision={draft.revision}
              rows={draft.review}
            />
          )}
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
