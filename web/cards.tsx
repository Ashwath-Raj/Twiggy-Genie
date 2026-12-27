import React, { useLayoutEffect, useRef } from 'react'
import { Clock3, Heart, Plus, Minus, Star, X, ChevronRight } from 'lucide-react'
import type { Restaurant } from '../server/schema.ts'
import type { Item } from '../server/catalogue.ts'
import type { Cart, Order } from '../server/commerce.ts'
import photos from '../data/discovery/photos.json'
export function Photo({ name }: { name: string }) {
  const i = photos.findIndex((n) => name.startsWith(n))
  if (i === -1) return <span className="photo missing" />
  return (
    <span
      className="photo"
      style={{
        backgroundImage: 'url(/food' + (Math.floor(i / 16) + 1) + '.webp)',
        backgroundPosition: ((i % 4) * 100) / 3 + '% ' + (Math.floor((i % 16) / 4) * 100) / 3 + '%',
      }}
    />
  )
}
export function Modal({
  title,
  close,
  children,
  wide = false,
}: {
  title: string
  close: () => void
  children: React.ReactNode
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    const opener = document.activeElement
    dialog.showModal()
    // A retry, approval or completed action can remove its own focused button.
    // Keep the next tab inside the open dialog without resetting the scroll position.
    const restore = new MutationObserver(() => {
      if (dialog.open && document.activeElement === document.body) {
        dialog.querySelector<HTMLButtonElement>('.title button')?.focus({ preventScroll: true })
      }
    })
    restore.observe(dialog, { childList: true, subtree: true })
    return () => {
      restore.disconnect()
      dialog.close()
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true })
    }
  }, [])
  return (
    <dialog
      aria-label={title}
      className={wide ? 'wide' : ''}
      ref={ref}
      onCancel={close}
      onKeyDown={(event) => {
        if (event.key !== 'Tab' || event.ctrlKey || event.metaKey || event.altKey) return
        const controls = Array.from(
          event.currentTarget.querySelectorAll<HTMLElement>(
            'a[href], button, input, textarea, select, summary, [tabindex]',
          ),
        ).filter(
          (el) =>
            el.tabIndex >= 0 &&
            !el.matches(':disabled') &&
            el.getClientRects().length &&
            getComputedStyle(el).visibility !== 'hidden',
        )
        const first = controls[0],
          last = controls.at(-1)
        if (!first || !last) return
        if (event.target === (event.shiftKey ? first : last)) {
          event.preventDefault()
          ;(event.shiftKey ? last : first).focus()
        }
      }}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="inside">
        <div className="between title">
          <h2>{title}</h2>
          <button className="icon" aria-label="Close" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}
export function Veg({ item: d }: { item: Item }) {
  return <i role="img" title={d.veg_type} aria-label={d.veg_type} className={'veg ' + d.veg_type} />
}
export function Rating({ value }: { value: number }) {
  return (
    <span className="rating">
      <Star fill="currentColor" size={13} />
      {value.toFixed(1)}
    </span>
  )
}
export function Stepper({
  incrementBlocked,
  item,
  qty,
  edit,
}: {
  incrementBlocked?: string
  item: Item
  qty: number
  edit: (d: Item, n: number) => void
}) {
  return qty ? (
    <div className="step">
      <button aria-label={'Decrease ' + item.name} onClick={() => edit(item, qty - 1)}>
        <Minus size={17} />
      </button>
      {qty}
      <button
        disabled={!!incrementBlocked}
        title={incrementBlocked}
        aria-label={'Increase ' + item.name}
        onClick={() => edit(item, qty + 1)}
      >
        <Plus size={17} />
      </button>
    </div>
  ) : (
    <button
      className="add"
      aria-label={'Add ' + item.name}
      disabled={!item.is_open || !item.available}
      onClick={() => edit(item, 1)}
    >
      Add <Plus size={17} strokeWidth={2.5} />
    </button>
  )
}
type DishProps = {
  item: Item
  qty: number
  edit: (d: Item, n: number) => void
  open: (d: Item) => void
  heart: () => void
  saved: boolean
}
export function DishCard({ item: d, qty, edit, open, heart, saved }: DishProps) {
  const [base, portion] = d.name.split(/ (?=\((?:Large|Regular|Special|Combo)\)$)/)
  return (
    <article className="dish">
      <div className="image">
        <button className="photoBtn" aria-label={'Details for ' + d.name} onClick={() => open(d)}>
          <Photo name={d.name} />
        </button>
        <button
          className={'heart ' + (saved ? 'saved' : '')}
          aria-label={(saved ? 'Unsave ' : 'Save ') + d.name}
          aria-pressed={saved}
          onClick={heart}
        >
          <Heart size={19} fill={saved ? 'currentColor' : 'none'} />
        </button>
        <span className="time">
          <Clock3 size={13} />
          {d.eta} min
        </span>
      </div>
      <div className="dishText">
        <div className="between">
          <button className="dishTitle" title={d.name} onClick={() => open(d)}>
            <Veg item={d} />
            <strong>{base}</strong>
          </button>
          <Rating value={d.rating} />
        </div>
        <p>
          {d.restaurant}
          {portion ? ' · ' + portion.slice(1, -1) : ''}
        </p>
        {d.foodEvidence?.state === 'menu_only' && <small>Menu declarations only</small>}
        {d.foodEvidence?.state === 'synthetic' && <small>Synthetic food evidence</small>}
        <div className="between">
          <b>₹{d.price}</b>
          <Stepper item={d} qty={qty} edit={edit} />
        </div>
      </div>
    </article>
  )
}
export function RestaurantRow({
  r,
  open,
}: {
  r: Restaurant & { eta?: number | null }
  open: (r: Restaurant) => void
}) {
  return (
    <button className="restRow" onClick={() => open(r)}>
      <div>
        <strong>{r.name}</strong>
        <small>
          {r.cuisine} · {r.is_open ? (r.eta ? 'from ' + r.eta + ' min' : r.open_hours) : 'Closed'}
        </small>
      </div>
      <Rating value={r.rating} />
      <ChevronRight size={17} />
    </button>
  )
}
export function Receipt({ cart, edit }: { cart: Cart; edit?: (d: Item, n: number) => void }) {
  return (
    <div className="receipt">
      <strong>{cart.items[0]?.restaurant}</strong>
      {cart.items.map((i) => (
        <div key={i.id} className="line">
          <div className="thumb">
            <Photo name={i.name} />
          </div>
          <div className="grow">
            <b>{i.name}</b>
            <small>{i.blocked || i.quantity + ' × ₹' + i.price}</small>
          </div>
          {edit ? (
            <Stepper
              item={i}
              qty={i.quantity}
              edit={edit}
              incrementBlocked={
                cart.blocked ||
                (cart.total + i.price > cart.limits.budget
                  ? 'Another portion exceeds the ₹' + cart.limits.budget + ' budget.'
                  : undefined)
              }
            />
          ) : (
            <b>₹{i.subtotal}</b>
          )}
        </div>
      ))}
      {edit &&
        !cart.blocked &&
        cart.items.some((i) => i.price + cart.total > cart.limits.budget) && (
          <small>Increases above your ₹{cart.limits.budget} budget are disabled.</small>
        )}
      {cart.items.length > 0 &&
        cart.items.some((i) => !i.foodEvidence || i.foodEvidence.state === 'menu_only') && (
          <small>
            Menu declarations only for some items. Recipe ingredients and kitchen cross-contact are
            unverified.
          </small>
        )}
      {cart.items.some((i) => i.foodEvidence?.state === 'synthetic') && (
        <small>Synthetic food evidence for testing. No real restaurant claims.</small>
      )}
      <div aria-label="Price breakdown" role="group">
        {[
          ['Subtotal', cart.subtotal],
          ['Delivery fee', cart.delivery_fee],
          ['Tax', cart.tax],
          ['Discount', cart.discount],
        ].map(([label, value]) => (
          <div className="between" key={label}>
            <small>{label}</small>
            <small>
              {label === 'Discount' && value ? '−' : ''}₹{value}
            </small>
          </div>
        ))}
      </div>
      <div className="between total">
        <strong>Total</strong>
        <strong>₹{cart.total}</strong>
      </div>
      <small>
        To {cart.destination} · {cart.eta} min estimate · Simulated payment. No money is collected.
      </small>
    </div>
  )
}
const stages = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED']
export function Tracker({ order: o }: { order: Order }) {
  return (
    <div className="tracker">
      <div className="between">
        <strong>{o.status.toLowerCase().replaceAll('_', ' ')}</strong>
        <small>Simulated delivery</small>
      </div>
      {stages.includes(o.status) && (
        <div className="steps">
          {stages.map((s, i) => (
            <i className={i <= stages.indexOf(o.status) ? 'active' : ''} key={s} />
          ))}
        </div>
      )}
      <small>
        #{o.order_id.slice(0, 8)} · {new Date(o.created).toLocaleString()}
      </small>
    </div>
  )
}
