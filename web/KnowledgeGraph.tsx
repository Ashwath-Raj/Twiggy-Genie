import React, { useState, type ReactNode } from 'react'
import type { Item } from '../server/catalogue.ts'
import type { queryKnowledgeGraph } from '../server/knowledge-graph.ts'
import { api } from './api'

type Result = ReturnType<typeof queryKnowledgeGraph>
export default function KnowledgeGraph({ renderDish }: { renderDish?: (dish: Item) => ReactNode }) {
  const [query, setQuery] = useState('')
  const [depth, setDepth] = useState(2)
  const [result, setResult] = useState<Result>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [personal, setPersonal] = useState(false)
  async function traverse(root?: string, mine = false) {
    setBusy(true)
    setError('')
    setResult(undefined)
    try {
      setResult(
        await api<Result>('discovery/graph', {
          depth,
          personal: mine,
          ...(root ? { root } : mine ? {} : { query }),
        }),
      )
      setPersonal(mine)
    } catch (error) {
      setError((error as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const labels = new Map(result?.nodes.map((node) => [node.id, node.label]))
  return (
    <section className="stack" aria-label="Knowledge graph explorer">
      <form
        className="row graph-search"
        onSubmit={(event) => {
          event.preventDefault()
          void traverse()
        }}
      >
        <label>
          Graph search
          <input
            required
            maxLength={100}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Dish name, ingredient or restaurant ID"
          />
        </label>
        <label>
          Relationship depth
          <select value={depth} onChange={(event) => setDepth(Number(event.target.value))}>
            <option value={1}>1 relationship</option>
            <option value={2}>2 relationships</option>
            <option value={3}>3 relationships</option>
          </select>
        </label>
        <button disabled={busy}>Search graph</button>
        <button
          type="button"
          className="outline"
          disabled={busy}
          onClick={() => void traverse(undefined, true)}
        >
          Explore my orders and preferences
        </button>
      </form>
      {busy && <p role="status">Finding relationships…</p>}
      {error && <p role="alert">{error}</p>}
      {result && (
        <>
          <p role="status">
            {result.nodes.length
              ? result.nodes.length + ' nodes and ' + result.edges.length + ' relationships'
              : 'No eligible graph nodes match.'}
          </p>
          {result.truncated && (
            <small>Some neighbours are omitted. Select a node to explore its relationships.</small>
          )}
          {!!result.nodes.length && (
            <ul>
              {result.nodes.map((node) => (
                <li key={node.id}>
                  <button
                    disabled={busy}
                    className="link"
                    onClick={() => void traverse(node.id, personal)}
                  >
                    {node.label}
                  </button>
                  {' · '}
                  {node.kind}
                  {' · '}
                  {node.hops === 0 ? 'start' : node.hops + (node.hops === 1 ? ' hop' : ' hops')}
                </li>
              ))}
            </ul>
          )}
          {!!result.edges.length && (
            <details open>
              <summary>Relationships and sources</summary>
              <ul>
                {result.edges.map((edge) => (
                  <li key={edge.id}>
                    {labels.get(edge.from)} · {edge.relation.toLowerCase().replaceAll('_', ' ')} ·{' '}
                    {labels.get(edge.to)}
                    {' · '}
                    {edge.source.url ? (
                      <a href={edge.source.url} target="_blank" rel="noreferrer">
                        {edge.source.label}
                      </a>
                    ) : (
                      edge.source.label
                    )}
                    {edge.source.issuer && (
                      <>
                        {' '}
                        · {edge.source.issuer} · {edge.source.version} · {edge.source.published}
                      </>
                    )}
                    {edge.source.synthetic && <> · synthetic fixture</>}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {!!result.matches.length && renderDish && (
            <details open>
              <summary>Eligible dishes in this graph</summary>
              <div className="grid compact">{result.matches.map(renderDish)}</div>
            </details>
          )}
        </>
      )}
    </section>
  )
}
