import React, { useEffect, useState } from 'react'
import { api } from './api'
import type { Item } from '../server/catalogue.ts'
import type { Cart, Order } from '../server/commerce.ts'
import type { orderEvents } from '../server/orders/order-audit.ts'

export function DeliveryEstimate({ item }: { item: Item }) {
  const e = item.etaDetail
  if (!e)
    return (
      <p>
        Simulated estimate · {item.km} km away · {item.eta} min.
      </p>
    )
  return (
    <div className="stack">
      <strong>
        {e.window.earliest}–{e.window.latest} min estimated delivery
      </strong>
      <small>
        {e.preparationMinutes} min preparation, {e.travelMinutes} min travel
        {!!e.preparationDelayMinutes && ', ' + e.preparationDelayMinutes + ' min preparation delay'}
        {!!e.deliveryDelayMinutes && ', ' + e.deliveryDelayMinutes + ' min delivery delay'}
        {' · '}
        {e.distanceKm} km straight-line distance at {e.assumedSpeedKph} km/h
        {' · '}
        {e.destinationBasis === 'saved_address' ? 'Saved delivery location' : 'City centre'}
      </small>
      <small>Simulated estimate.</small>
    </div>
  )
}

type Review = { events: ReturnType<typeof orderEvents>; simulation?: Order['simulation'] }
const label = (s: string) => s.toLowerCase().replaceAll('_', ' ')
export function OrderTools({
  order,
  onCart,
  notify,
}: {
  order: Order
  onCart: (cart: Cart) => void
  notify: (e: unknown) => void
}) {
  const [review, setReview] = useState<Review>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [show, setShow] = useState(false)
  useEffect(() => {
    if (!show) return
    let active = true
    api<Review>('orders/' + order.order_id + '/events').then(
      (r) => {
        if (active) {
          setReview(r)
          setError('')
        }
      },
      (e: Error) => active && setError(e.message),
    )
    return () => {
      active = false
    }
  }, [show, order.order_id, order.status])
  async function prepare() {
    setBusy(true)
    try {
      onCart(await api<Cart>('orders/' + order.order_id + '/reorder', {}))
    } catch (e) {
      notify(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="stack">
      <div className="row">
        <button className="outline" disabled={busy} onClick={() => void prepare()}>
          Prepare reorder
        </button>
        <button className="link" aria-expanded={show} onClick={() => setShow(!show)}>
          {show ? 'Hide order timeline' : 'View order timeline'}
        </button>
      </div>
      {show && (
        <div className="stack" aria-label="Order timeline">
          {error && <p role="alert">{error}</p>}
          {review?.events.map((e, i) => (
            <small key={i}>
              {label(e.status)} · {new Date(e.recorded).toLocaleString()}
              {e.source === 'migration' && ' · imported snapshot'}
            </small>
          ))}
          {!!review?.simulation?.preparation && (
            <small>{review.simulation.preparation} min simulated preparation delay</small>
          )}
          {!!review?.simulation?.delivery && (
            <small>{review.simulation.delivery} min simulated delivery delay</small>
          )}
        </div>
      )}
    </div>
  )
}
