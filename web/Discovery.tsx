import React, { useState, type ReactNode } from 'react'
import type { Item } from '../server/catalogue.ts'
import { api, apiRaw } from './api.ts'
import { Photo } from './cards.tsx'

type Hit = {
  family: string
  dish: Item
  score: number
  signals?: {
    lexicalRank: number | null
    semanticRank: number | null
    cosine: number
    nameMatch: boolean
  }
}
type Results = { hits: Hit[]; text?: string; backend: string; excluded?: string[] }
type Graph = {
  family: string
  edges: { from: string; relation: string; to: string; source: string; sourceUrl?: string }[]
  ingredientEvidence: string
}
export default function Discovery({ renderDish }: { renderDish?: (d: Item) => ReactNode }) {
  const [mode, setMode] = useState<'text' | 'photo' | 'menu'>('text')
  const [query, setQuery] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [result, setResult] = useState<Results | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [graph, setGraph] = useState<Graph | null>(null)
  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    setBusy(true)
    setGraph(null)
    setResult(null)
    try {
      if (mode === 'text') setResult(await api<Results>('discovery/search', { query }))
      else {
        if (!file || file.size > 4 * 1024 * 1024)
          throw Error('Choose a PNG, JPEG or WebP under 4 MB.')
        const r = await apiRaw('discovery/image/' + mode, {
          method: 'POST',
          headers: { 'Content-Type': file.type },
          body: file,
        })
        setResult(await r.json())
      }
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  async function explain(hit: Hit) {
    try {
      setGraph(await api<Graph>('discovery/graph/' + hit.dish.id))
    } catch (e) {
      setError((e as Error).message)
    }
  }
  return (
    <section className="stack">
      <form className="stack" onSubmit={submit}>
        <label>
          Search with
          <select
            value={mode}
            disabled={busy}
            onChange={(e) => {
              setMode(e.target.value as typeof mode)
              setGraph(null)
              setResult(null)
              setError('')
              setFile(null)
            }}
          >
            <option value="text">A food description</option>
            <option value="photo">A food photo</option>
            <option value="menu">A menu screenshot</option>
          </select>
        </label>
        {mode === 'text' ? (
          <label>
            Describe your dish
            <input
              required
              maxLength={100}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Try steamed rice cakes or पनीर"
            />
          </label>
        ) : (
          <label key={mode}>
            {mode === 'photo' ? 'Food photo' : 'Menu screenshot'}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              required
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
            <small>
              {mode === 'photo'
                ? 'Compares the photo with catalogue pictures.'
                : 'Reads English menu text and matches named dishes.'}{' '}
              PNG, JPEG or WebP, up to 4 MB.
            </small>
          </label>
        )}
        <button disabled={busy} className="primary">
          {busy ? 'Searching…' : 'Find dishes'}
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
      {result && (
        <>
          <p role="status">
            {result.hits.length
              ? result.hits.length + ' matching dish families'
              : 'No eligible menu matches found.'}
          </p>
          {result.excluded?.length ? (
            <details>
              <summary>Why some dishes were excluded</summary>
              <ul>
                {result.excluded.map((v) => (
                  <li key={v}>{v}</li>
                ))}
              </ul>
            </details>
          ) : null}
          {result.text && (
            <details>
              <summary>Recognized menu text</summary>
              <pre style={{ whiteSpace: 'pre-wrap' }}>{result.text}</pre>
            </details>
          )}
          {mode === 'photo' && (
            <small>
              Visual similarity is an estimate. Check the dish’s listed dietary and allergen
              information.
            </small>
          )}
          {result.hits.map((hit) => (
            <section key={hit.dish.id} className="stack">
              {renderDish ? (
                renderDish(hit.dish)
              ) : (
                <div className="line">
                  <div className="thumb">
                    <Photo name={hit.dish.name} />
                  </div>
                  <div>
                    {hit.dish.name}
                    <br />
                    {hit.dish.restaurant} · ₹{hit.dish.price}
                  </div>
                </div>
              )}
              {hit.signals && (
                <small>
                  {hit.signals.nameMatch ? 'Matches the dish name. ' : ''}Semantic rank{' '}
                  {hit.signals.semanticRank ?? '—'} · Text rank {hit.signals.lexicalRank ?? '—'}
                </small>
              )}
              <button className="link" onClick={() => explain(hit)}>
                Explore {hit.family} connections
              </button>
              {graph?.family === hit.family && (
                <details open>
                  <summary>Food graph</summary>
                  <ul>
                    {graph.edges.map((edge, i) => (
                      <li key={i}>
                        {edge.from} · {edge.relation.toLowerCase().replaceAll('_', ' ')} · {edge.to}{' '}
                        <small>
                          (
                          {edge.sourceUrl ? (
                            <a href={edge.sourceUrl} target="_blank" rel="noreferrer">
                              {edge.source}
                            </a>
                          ) : (
                            edge.source
                          )}
                          )
                        </small>
                      </li>
                    ))}
                  </ul>
                  <p>{graph.ingredientEvidence}</p>
                </details>
              )}
            </section>
          ))}
        </>
      )}
    </section>
  )
}

export function RetrievalExplorer() {
  const [collection, setCollection] = useState('dishes'),
    [query, setQuery] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  type Entry = {
    id: string
    text: string
    score: number
    cosine: number
    lexicalRank: number | null
    semanticRank: number
  }
  const [data, setData] = useState<{
    version: string
    filters: { city: string; diet: string; allergens: string[]; maxPrice: number }
    candidates: number
    hits: Entry[]
  } | null>(null)
  return (
    <section className="stack">
      <h3>Retrieval explorer</h3>
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault()
          setBusy(true)
          setError('')
          setData(null)
          try {
            setData(await api('discovery/explore', { query, collection }))
          } catch (e) {
            setError((e as Error).message)
          } finally {
            setBusy(false)
          }
        }}
      >
        <label>
          Collection
          <select
            value={collection}
            onChange={(e) => {
              setCollection(e.target.value)
              setData(null)
            }}
          >
            {Object.entries({
              dishes: 'Dishes',
              restaurants: 'Restaurants',
              terms: 'Ingredients and food terminology',
              preferences: 'My learned preferences',
              context: 'My conversation',
              evaluations: 'Latest evaluation scenarios and failures',
            }).map(([k, v]) => (
              <option value={k} key={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          Query
          <input
            value={query}
            maxLength={100}
            required
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <button className="primary" disabled={busy}>
          {busy ? 'Retrieving…' : 'Inspect candidates'}
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
      {data && (
        <>
          <small>
            Dataset {data.version.slice(0, 12)} · {data.candidates} candidates
          </small>
          {['restaurants', 'dishes'].includes(collection) && (
            <p>
              {data.filters.city} · {data.filters.diet} · up to ₹{data.filters.maxPrice} · excluded
              allergens {data.filters.allergens.join(', ') || 'none'}
            </p>
          )}
          {!data.hits.length && <p>No matching records.</p>}
          <ol>
            {data.hits.map((h) => (
              <li key={h.id}>
                <strong>{h.text}</strong> · {h.id}
                <br />
                <small>
                  Lexical {h.lexicalRank ?? '—'} · semantic {h.semanticRank} · cosine{' '}
                  {h.cosine.toFixed(3)} · rerank {h.score.toFixed(3)}
                </small>
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  )
}
