import React, { useEffect, useState, type ReactNode } from 'react'
import type { Item } from '../server/catalogue.ts'
import type { MenuLanguage } from '../server/discovery/discovery-ocr.ts'
import { api, uploadDiscovery } from './api.ts'
import { Photo } from './cards.tsx'
import KnowledgeGraph from './KnowledgeGraph'
import MenuDrafts from './MenuDrafts'
import type { OCRMenu } from '../server/discovery/menu-drafts.ts'

type Hit = {
  family: string
  dish: Item
  score: number
  evidence?:
    | { kind: 'vision_label' }
    | { kind: 'vision_reference'; similarity: number }
    | { kind: 'ocr_name'; line: string }
    | { kind: 'reviewed_ingredient' }
  signals?: {
    lexicalRank: number | null
    semanticRank: number | null
    cosine: number
    fusion: number
    nameMatch: boolean
  }
}
type Results = {
  hits: Hit[]
  text?: string
  ocr?: { scripts: string[]; confidence: number; language: MenuLanguage }
  backend: string
  excluded?: string[]
  draftId?: string
  menu?: OCRMenu
  unknownReason?: string
}
const ocrChoices: Record<MenuLanguage, string> = {
  auto: 'Automatic · supported scripts',
  eng: 'English',
  hin: 'Hindi',
  tam: 'Tamil',
  kan: 'Kannada',
  tel: 'Telugu',
  mar: 'Marathi',
  ben: 'Bengali',
}
type Graph = {
  family: string
  edges: {
    from: string
    relation: string
    to: string
    source: string
    sourceUrl?: string
    provenance?: { issuer: string; published: string; retrieved: string; kind: string }
  }[]
  ingredientEvidence: string
  dietaryDefinitions: Record<string, string>
}
export default function Discovery({ renderDish }: { renderDish?: (d: Item) => ReactNode }) {
  const [mode, setMode] = useState<'text' | 'photo' | 'menu'>('text')
  const [language, setLanguage] = useState<MenuLanguage>('auto')
  const [query, setQuery] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const file = files[0]
  const [saveMenu, setSaveMenu] = useState(false)
  const [preview, setPreview] = useState('')
  useEffect(() => {
    if (
      !file ||
      file.size > 4 * 1024 * 1024 ||
      !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)
    ) {
      setPreview('')
      return
    }
    const url = URL.createObjectURL(file)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [file])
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
        if (!file || files.some((part) => part.size > 4 * 1024 * 1024))
          throw Error('Choose files under 4 MB each.')
        if (mode === 'menu' && (files.length > 1 || file.type === 'application/pdf')) {
          const data = new FormData()
          for (const page of files) data.append('page', page)
          setResult(
            await uploadDiscovery<Results>(
              'discovery/menu/document?language=' + language + (saveMenu ? '&save=1' : ''),
              data,
            ),
          )
        } else {
          const route =
            'discovery/image/' +
            mode +
            (mode === 'menu' ? '?language=' + language + (saveMenu ? '&save=1' : '') : '')
          setResult(await uploadDiscovery<Results>(route, file))
        }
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
      <details>
        <summary>Explore the knowledge graph</summary>
        <KnowledgeGraph renderDish={renderDish} />
      </details>
      <details open={Boolean(result?.draftId) || undefined}>
        <summary>Saved menu scans</summary>
        <MenuDrafts latest={result?.draftId} />
      </details>
      <form className="stack" onSubmit={submit}>
        <small>
          Searches and images may be processed by cloud AI. Remove personal details before
          uploading.
        </small>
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
              setFiles([])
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
              accept={
                'image/png,image/jpeg,image/webp' + (mode === 'menu' ? ',application/pdf' : '')
              }
              multiple={mode === 'menu'}
              required
              onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
            />
            <small>
              {mode === 'photo'
                ? 'Compares the photo with catalogue pictures.'
                : 'Choose one PDF or up to five ordered menu images. Each file can be up to 4 MB.'}
            </small>
          </label>
        )}
        {mode === 'menu' && (
          <label>
            <input
              type="checkbox"
              checked={saveMenu}
              onChange={(event) => setSaveMenu(event.target.checked)}
            />
            Save transcription for review
          </label>
        )}
        {preview && mode !== 'text' && (
          <img
            src={preview}
            alt={mode === 'menu' ? 'Uploaded menu screenshot' : 'Uploaded food photo'}
            style={{
              alignSelf: 'start',
              height: 'min(24vh,210px)',
              width: 'auto',
              maxWidth: '100%',
              objectFit: 'contain',
              borderRadius: '10px',
            }}
          />
        )}
        {mode === 'menu' && (
          <label>
            Menu text language
            <select
              aria-label="Menu text language"
              value={language}
              disabled={busy}
              onChange={(e) => setLanguage(e.target.value as MenuLanguage)}
            >
              {Object.entries(ocrChoices).map(([code, label]) => (
                <option key={code} value={code}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        )}
        <button disabled={busy} className="primary">
          {busy ? 'Searching…' : 'Find dishes'}
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
      {result?.menu && (
        <details>
          <summary>Extracted menu rows ({result.menu.entries.length})</summary>
          {!result.menu.entries.length && (
            <p>
              No priced rows were identified. You can review and add rows from the original text in
              a saved scan.
            </p>
          )}
          <ul>
            {result.menu.entries.map((row) => (
              <li key={row.line}>
                {row.section && row.section + ' · '}
                {row.name} · {row.price} {row.currency ?? '(currency unspecified)'}
              </li>
            ))}
          </ul>
        </details>
      )}
      {result && (
        <>
          <p role="status">
            {result.hits.length
              ? result.hits.length + ' matching dish families'
              : (result.unknownReason ?? 'No eligible menu matches found.')}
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
          {result.ocr?.scripts.length ? (
            <small>
              Recognized script{result.ocr.scripts.length > 1 ? 's' : ''} ·{' '}
              {result.ocr.scripts.join(', ')}
            </small>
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
                  {hit.signals.semanticRank ?? '—'} · Text rank {hit.signals.lexicalRank ?? '—'} ·
                  Fused rank signal {hit.signals.fusion.toFixed(3)}
                </small>
              )}
              {hit.evidence?.kind === 'reviewed_ingredient' && (
                <small>Match from reviewed recipe evidence</small>
              )}
              {hit.evidence?.kind === 'ocr_name' && (
                <small>Menu text match · {hit.evidence.line}</small>
              )}
              {hit.evidence?.kind === 'vision_label' && (
                <small>AI photo suggestion · verify the dish before ordering</small>
              )}
              {hit.evidence?.kind === 'vision_reference' && (
                <small>Visual similarity estimate · {hit.evidence.similarity.toFixed(2)}</small>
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
                          {edge.provenance && (
                            <>
                              {' '}
                              · {edge.provenance.issuer} · published {edge.provenance.published} ·
                              retrieved {edge.provenance.retrieved}
                              {edge.provenance.kind === 'synthetic' ? ' · synthetic' : ''}
                            </>
                          )}
                        </small>
                      </li>
                    ))}
                  </ul>
                  <p>{graph.ingredientEvidence}</p>
                  <details>
                    <summary>Catalogue diet definitions</summary>
                    <ul>
                      {Object.entries(graph.dietaryDefinitions).map(([kind, definition]) => (
                        <li key={kind}>
                          {kind} · {definition}
                        </li>
                      ))}
                    </ul>
                  </details>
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
    semanticRank: number | null
    fusion?: number
  }
  const [data, setData] = useState<{
    version: string
    index?: string
    notice?: string
    elapsedMs?: number
    diagnostics?: {
      eligibleListings: number
      lexicalFamilies: number
      semanticFamilies: number
      fusedFamilies: number
      rerankedFamilies: number
      returnedFamilies: number
      sqlMs: number
      rankingMs: number
      totalMs: number
    }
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
            Dataset {data.version.slice(0, 12)} · {data.candidates} candidates · {data.elapsedMs} ms
          </small>
          {data.index && <small>{data.index}</small>}
          {data.notice && <p>{data.notice}</p>}
          {data.diagnostics && (
            <details>
              <summary>Ranking and policy counts</summary>
              <p>
                {data.diagnostics.eligibleListings} eligible listings ·{' '}
                {data.diagnostics.lexicalFamilies} text candidates ·{' '}
                {data.diagnostics.semanticFamilies} vector candidates
              </p>
              <p>
                {data.diagnostics.fusedFamilies} fused · {data.diagnostics.rerankedFamilies}{' '}
                reranked · {data.diagnostics.returnedFamilies} returned after catalogue recheck
              </p>
              <small>
                PostgreSQL query {data.diagnostics.sqlMs} ms · ranking pipeline{' '}
                {data.diagnostics.rankingMs} ms
              </small>
            </details>
          )}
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
                  Lexical {h.lexicalRank ?? '—'} · semantic {h.semanticRank ?? '—'} · cosine{' '}
                  {h.cosine.toFixed(3)}
                  {h.fusion !== undefined ? ' · fusion ' + h.fusion.toFixed(3) : ''} · rerank{' '}
                  {h.score.toFixed(3)}
                </small>
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  )
}
