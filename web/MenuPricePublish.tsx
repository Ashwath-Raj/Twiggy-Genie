import { useRead } from './ReadStatus'
import React, { useState } from 'react'
import { api } from './api'
import type { OCRMenu } from '../server/discovery/menu-drafts.ts'
import type { dashboard } from '../server/operations.ts'

type PriceRow = Pick<OCRMenu['entries'][number], 'name' | 'price' | 'currency'>
type Menu = ReturnType<typeof dashboard>['menu']

export function MenuPricePublish({
  draft,
  revision,
  rows,
}: {
  draft: string
  revision: number
  rows: PriceRow[]
}) {
  const access = useRead<{ restaurants: string[] }>('access', 'price update permissions')
  const restaurants = access.data?.restaurants ?? []
  const [restaurant, setRestaurant] = useState('')
  const board = useRead<{ menu: Menu }>(
    restaurant ? 'operations/' + restaurant : '',
    'restaurant prices',
  )
  const menu = board.data?.menu ?? []
  const [selected, setSelected] = useState<Record<number, string>>({})
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const eligible = rows.flatMap((row, index) =>
    row.currency === 'INR' && row.price && Number.isInteger(row.price) ? [{ ...row, index }] : [],
  )
  if (!eligible.length) return null
  if (!restaurants.length) return access.status
  return (
    <details>
      <summary>Publish reviewed INR prices</summary>
      <form
        className="stack"
        onSubmit={async (event) => {
          event.preventDefault()
          setBusy(true)
          setError('')
          setMessage('')
          try {
            const response = await api<{ updated: number }>(
              'discovery/menu-drafts/' + draft + '/publish-prices',
              {
                restaurant,
                revision,
                approve: true,
                rows: Object.entries(selected)
                  .filter(([, dish]) => !!dish)
                  .map(([index, dish]) => ({ index: Number(index), dish })),
              },
            )
            setMessage(response.updated + ' reviewed prices published.')
            board.refresh()
            setSelected({})
          } catch (failure) {
            setError((failure as Error).message)
          } finally {
            setBusy(false)
          }
        }}
      >
        <label>
          Restaurant for price update
          <select
            required
            value={restaurant}
            onChange={(event) => {
              setSelected({})
              setError('')
              setMessage('')
              setRestaurant(event.target.value)
            }}
          >
            <option value="">Choose a restaurant</option>
            {restaurants.map((id) => (
              <option key={id}>{id}</option>
            ))}
          </select>
        </label>
        {board.status}
        {board.data && !menu.length && <p>No inventory to update.</p>}
        {eligible.map((row) => (
          <label key={row.index}>
            {row.name} · ₹{row.price}
            <select
              disabled={!menu.length}
              value={selected[row.index] ?? ''}
              onChange={(event) => setSelected({ ...selected, [row.index]: event.target.value })}
            >
              <option value="">Skip this row</option>
              {menu.map((dish) => (
                <option key={dish.id} value={dish.id}>
                  {dish.name} · ₹{dish.price}
                </option>
              ))}
            </select>
          </label>
        ))}
        {Object.values(selected).some(Boolean) && (
          <>
            <label>
              <input required type="checkbox" /> Confirm updates to live menu prices
            </label>
            <button className="outline" disabled={busy}>
              Publish prices
            </button>
          </>
        )}
        {message && <p role="status">{message}</p>}
        {error && <p role="alert">{error}</p>}
      </form>
    </details>
  )
}
