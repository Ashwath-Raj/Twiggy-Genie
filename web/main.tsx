import { useRead, ReadStatus } from './ReadStatus'
import { DeliveryEstimate, OrderTools } from './CommerceDetails'
import Simulation from './Simulation'
import Recommendations from './Recommendations'
import React, { useEffect, useLayoutEffect, useState, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  MapPin,
  ShoppingBag,
  Heart,
  ReceiptText,
  UserRound,
  Mic,
  FileAudio,
  X,
  SlidersHorizontal,
  Sparkles,
  Dices,
  Clock3,
  Flame,
  ArrowLeft,
  Volume2,
  VolumeX,
  Trash2,
  LoaderCircle,
  Users,
  Copy,
  Leaf,
  Star,
  MessageCircle,
} from 'lucide-react'
import '@fontsource-variable/plus-jakarta-sans'
import './style.css'
import {
  speechLanguageKey,
  activeChatRequestKey,
  api,
  request,
  events,
  start,
  registered,
  defaults,
} from './api'
import {
  Modal,
  DishCard,
  Stepper,
  Rating,
  Veg,
  Tracker,
  Receipt,
  Photo,
  RestaurantRow,
} from './cards'
import { Bench, Login, FilterForm, Preferences, RecoverySettings } from './panels'
import type { Profile, Filters, Restaurant } from '../server/schema.ts'
import type { Cart, Order } from '../server/commerce.ts'
import type { Item } from '../server/catalogue.ts'
import type { Output } from '../server/mcp.ts'
import type { Reply, Trace } from '../server/agent.ts'
import Discovery from './Discovery'
import Control from './Control'
import Planning, { type PlanningTab } from './Planning'
import Operations from './Operations'
import Memory from './Memory'
import { recordVoice, streamVoice, transcribeAudio, voicePlayer, type Language } from './voice'
type Panel =
  | 'tools'
  | 'discover'
  | 'planning'
  | 'control'
  | 'operations'
  | 'memory'
  | 'simulation'
  | 'recommendations'
  | 'cart'
  | 'login'
  | 'profile'
  | 'orders'
  | 'saved'
  | 'detail'
  | 'menu'
  | 'filters'
  | 'bench'
  | 'all'
  | 'restaurants'
  | 'group'
type Turn = { input: string; reply: Reply }
type Proposal = { id: string; dish: Item; quantity: number }
type Live = {
  reminders?: { id: string; label: string; due: number }[]
  cartBlocked?: string | null
  browserAlerts?: boolean
  orders: Order[]
  proposals: Proposal[]
  version: number
}
const titles: Record<Panel, string> = {
  tools: 'Workspace tools',
  discover: 'Food discovery',
  planning: 'Plans & groups',
  control: 'Genie Control Room',
  operations: 'Restaurant operations',
  memory: 'Preference memory',
  simulation: 'Digital twin',
  recommendations: 'Meal recommendations',
  cart: 'Your cart',
  login: 'Welcome to Twiggy',
  profile: 'Your preferences',
  orders: 'Your orders',
  saved: 'Saved dishes',
  detail: 'Dish details',
  menu: 'Menu',
  filters: 'Filter dishes',
  bench: 'Genie Bench',
  all: 'Explore dishes',
  restaurants: 'Restaurants',
  group: 'Group order',
}
const prompts = [
  { label: 'Spicy under ₹300', icon: Flame, text: 'Find something spicy under ₹300' },
  { label: 'Within 30 min', icon: Clock3, text: 'Show me meals that arrive in 30 minutes' },
  { label: 'Surprise me', icon: Dices, text: 'Surprise me with a meal' },
]
const groupKey = new URLSearchParams(location.hash.slice(1)).get('join')
function App() {
  const [access, setAccess] = useState<{ platform: boolean; restaurants: string[] }>({
    platform: false,
    restaurants: [],
  })
  const [controlFlow, setControlFlow] = useState<string>()
  const [initialDish, setInitialDish] = useState<string>()
  const [planningTab, setPlanningTab] = useState<PlanningTab>('Meal plans')
  const [lang, setLang] = useState<Language>('en-IN')
  const [player] = useState(voicePlayer)
  const spokenEnabled = useRef(false)
  const recorder = useRef<(() => void) | undefined>(undefined)
  const voiceRequest = useRef<AbortController | undefined>(undefined)
  const voiceFile = useRef<HTMLInputElement>(null)
  useEffect(
    () => () => {
      player.stop()
      voiceRequest.current?.abort()
    },
    [player],
  )
  const [ready, setReady] = useState(false),
    [profile, setProfile] = useState<Profile>(defaults),
    [panel, show] = useState<Panel | null>(null)
  const [cart, setCart] = useState<Cart>(),
    [profileVersion, updateProfile] = useState(0),
    [bootError, setBootError] = useState(''),
    [bootAttempt, restart] = useState(0),
    [orders, setOrders] = useState<Order[]>([]),
    [live, setLive] = useState<Live>(),
    [invite, setInvite] = useState('')
  const [filters, setFilters] = useState<Filters>({}),
    [item, setItem] = useState<Item>(),
    [restaurantId, setRestaurantId] = useState(''),
    [saved, setSaved] = useState<Item[]>([])
  type RequestProgress = ReturnType<
    typeof import('../server/runtime/agent-requests.ts').agentRequestProgress
  >
  const [requestProgress, setRequestProgress] = useState<RequestProgress>()
  const [chat, setChat] = useState(() => !!sessionStorage.getItem(activeChatRequestKey)),
    [turns, setTurns] = useState<Turn[]>([]),
    [stream, setStream] = useState(''),
    [pending, setPending] = useState(''),
    [interrupted, setInterrupted] = useState(
      () => sessionStorage.getItem(activeChatRequestKey) ?? undefined,
    ),
    [requestStatus, setRequestStatus] = useState(''),
    [trace, setTrace] = useState<Trace[]>([])
  const [value, setValue] = useState(''),
    [msg, setMsg] = useState(''),
    [speaking, speak] = useState(false),
    [voiceAlternate, setVoiceAlternate] = useState(''),
    [voicePartial, setVoicePartial] = useState(''),
    [voiceStage, setVoiceStage] = useState<'permission' | 'recording' | 'transcribing'>()
  const end = useRef<HTMLDivElement>(null),
    rail = useRef<HTMLDivElement>(null),
    timer = useRef<number>(0)
  const member = registered()
  const notify = (e: unknown) => {
    window.clearTimeout(timer.current)
    setMsg(e instanceof Error ? e.message : String(e))
    timer.current = window.setTimeout(() => setMsg(''), 4200)
  }
  const safe = async (fn: () => Promise<unknown>) => {
    try {
      await fn()
    } catch (e) {
      notify(e)
    }
  }
  const loadCart = () =>
    api<Cart>('cart').then((next) =>
      setCart((old) => (old && old.version > next.version ? old : next)),
    )
  const [extra, setExtra] = useState<{ version: number; item: Item }>()
  const [resetVersion, setResetVersion] = useState<number>()
  useEffect(() => {
    setExtra(undefined)
    if (!cart?.items.length || cart.blocked || cart.total >= cart.limits.budget) return
    let active = true
    safe(async () => {
      const { dishes } = await api<Output<'get_menu'>>('menu', {
        restaurant_id: cart.items[0].restaurant_id,
        open_only: true,
        max_price: cart.limits.budget - cart.total,
      })
      const item = dishes.find((d) => !cart.items.some((i) => i.id === d.id))
      if (active && item) setExtra({ version: cart.version, item })
    })
    return () => {
      active = false
    }
  }, [cart])
  const openMenu = (restaurant: Pick<Restaurant, 'id'>) => {
    setRestaurantId(restaurant.id)
    show('menu')
  }
  const membership = useRead<Restaurant>(
    panel === 'group' && groupKey ? 'group' : '',
    'group invitation',
    0,
    0,
    { key: groupKey },
  )
  const menuId = panel === 'menu' ? restaurantId : membership.data?.id
  const { data: menu, status: menuStatus } = useRead<Output<'get_menu'>>(
    menuId ? 'menu' : '',
    'restaurant menu',
    profileVersion,
    0,
    { restaurant_id: menuId },
  )
  const detail = (d: Item) => {
    setItem(d)
    show('detail')
  }
  const qty = (d: Item) => cart?.items.find((i) => i.id === d.id)?.quantity ?? 0
  const count = cart?.items.reduce((n, i) => n + i.quantity, 0) ?? 0
  useEffect(() => {
    let active = true
    async function initialize() {
      const p = await start()
      const [basket, history, permissions] = await Promise.all([
        api<Cart>('cart'),
        api<Turn[]>('chat'),
        api<typeof access>('access'),
      ])
      if (!active) return
      const choice = sessionStorage.getItem(speechLanguageKey)
      setLang(choice === 'hi-IN' || choice === 'auto' ? choice : 'en-IN')
      setProfile(p)
      setCart(basket)
      setTurns(history)
      setAccess(permissions)
      setSaved(JSON.parse(sessionStorage.getItem('favorites') || '[]'))
      setReady(true)
      if (groupKey) show('group')
    }
    initialize().catch((e) => {
      if (active) setBootError(e.message || 'Could not load your account.')
    })
    return () => {
      active = false
    }
  }, [bootAttempt])
  useEffect(() => {
    if (!ready) return
    const controller = new AbortController()
    let retry = 0
    async function subscribe() {
      try {
        await events<Live>(await request('events', undefined, 'GET', controller.signal), (data) => {
          setLive(data)
          setOrders((prev) => [
            ...data.orders,
            ...prev.filter((o) => !data.orders.some((n) => n.order_id === o.order_id)),
          ])
        })
      } catch {}
      if (!controller.signal.aborted) retry = window.setTimeout(subscribe, 5000)
    }
    subscribe()
    return () => {
      controller.abort()
      clearTimeout(retry)
    }
  }, [ready])
  useEffect(() => {
    if (
      live &&
      (live.version !== (cart?.version ?? 0) || live.cartBlocked !== (cart?.blocked ?? null))
    )
      safe(loadCart)
  }, [live])
  useEffect(() => {
    if (
      !live?.browserAlerts ||
      !live.reminders?.length ||
      typeof Notification === 'undefined' ||
      Notification.permission !== 'granted'
    )
      return
    const key = 'twiggy-notified-reminders'
    // Reminder IDs are scoped to the signed-in account and recurrence. Limit browser history size.
    try {
      const seen: string[] = JSON.parse(localStorage.getItem(key) ?? '[]')
      const fresh = live.reminders.map((r) => r.id + ':' + r.due).filter((id) => !seen.includes(id))
      if (!fresh.length) return
      const alert = new Notification('Twiggy Genie meal reminder', {
        body: 'You have a scheduled draft to review.',
        tag: 'twiggy-scheduled-drafts',
      })
      localStorage.setItem(key, JSON.stringify([...seen, ...fresh].slice(-100)))
      alert.onclick = () => {
        window.focus()
        setPlanningTab('Scheduled drafts')
        show('planning')
        alert.close()
      }
    } catch {
      // Native notifications are optional. The in-app reminder remains available.
    }
  }, [live])
  const {
    data: catalog,
    status: catalogStatus,
    loading: catalogLoading,
  } = useRead<Output<'search_restaurants'>>(
    ready ? 'restaurants/search' : '',
    'restaurants and dishes',
    profileVersion + '-' + cart?.version,
    0,
    { ...filters, limit: 100 },
  )
  useEffect(() => {
    if (catalog) rail.current?.scrollTo(0, 0)
  }, [catalog])
  const history = useRead<Order[]>(panel === 'orders' ? 'orders' : '', 'order history')
  useEffect(() => {
    if (history.data) setOrders(history.data)
  }, [history.data])
  useLayoutEffect(() => {
    const container = end.current?.parentElement
    if (!container) return
    if (!pending && turns.at(-1)?.reply.kind === 'preview') {
      // The review link changes height when the versioned cart arrives.
      const reveal = () => {
        container.scrollTop = container.scrollHeight
      }
      reveal()
      const observer = new ResizeObserver(reveal)
      observer.observe(container)
      const preview = container.querySelector('.answer .primary')
      if (preview) observer.observe(preview)
      return () => observer.disconnect()
    }
    const last = container.children[turns.length - 1] as HTMLElement | undefined
    if (!pending && last && last.offsetHeight > container.clientHeight)
      last.scrollIntoView({ block: 'start' })
    else end.current?.scrollIntoView({ block: 'end' })
  }, [chat, pending, turns, stream, cart?.version])
  function home() {
    show(null)
    setChat(false)
    window.scrollTo(0, 0)
  }
  function favorite(d: Item) {
    const next = saved.some((i) => i.id === d.id)
      ? saved.filter((i) => i.id !== d.id)
      : [d, ...saved]
    setSaved(next)
    sessionStorage.setItem('favorites', JSON.stringify(next))
  }
  const edit = (d: Item, n: number) =>
    safe(async () => {
      const updated = await api<Cart>('cart/items', { dish_id: d.id, quantity: n, mode: 'set' })
      setCart((old) => (old && old.version > updated.version ? old : updated))
      if (panel === 'detail') show(null)
      if (n > 0 && !qty(d)) notify(d.name + ' added to cart')
    })
  const card = (d: Item) => (
    <DishCard
      key={d.id}
      item={d}
      open={detail}
      qty={qty(d)}
      edit={edit}
      heart={() => favorite(d)}
      saved={saved.some((i) => i.id === d.id)}
    />
  )
  async function send(
    input: string,
    action_id = turns.at(-1)?.reply.action_id,
    request_id = globalThis.crypto?.randomUUID?.(),
  ) {
    const text = input.trim()
    if (!text || pending || !ready || voiceRequest.current) return
    setInterrupted(undefined)
    setRequestProgress(undefined)
    setRequestStatus('')
    if (request_id) sessionStorage.setItem(activeChatRequestKey, request_id)
    show(null)
    setChat(true)
    setPending(text)
    setStream('')
    setTrace([])
    setValue('')
    setVoiceAlternate('')
    try {
      type Message =
        | { event: 'delta'; value: string }
        | { event: 'tool'; value: Trace }
        | { event: 'reply'; value: Reply }
        | { event: 'error'; value: { message: string } }
        | { event: 'intent'; value: string }
      player.stop()
      let spokenBuffer = ''
      let finished = false
      await events<Message>(await request('chat', { text, action_id, request_id }), (m) => {
        if (m.event === 'delta') {
          setStream((s) => s + m.value)
          if (spokenEnabled.current) {
            spokenBuffer += m.value
            if (/[.!?]\s*$/.test(spokenBuffer)) {
              player.say(spokenBuffer, lang, notify)
              spokenBuffer = ''
            }
          }
        }
        if (m.event === 'tool') setTrace((t) => [...t, m.value])
        if (m.event === 'error') throw Error(m.value.message)
        if (m.event === 'reply') {
          const reply = m.value
          finished = true
          sessionStorage.removeItem(activeChatRequestKey)
          setTurns((prev) => [...prev.slice(-11), { input: text, reply }])
          setPending('')
          if (spokenEnabled.current) {
            player.say(spokenBuffer, lang, notify)
            if (reply.kind === 'preview' && reply.cart) {
              const c = reply.cart
              player.say(
                'Review your cart. ' +
                  c.items.map((d) => d.quantity + ' ' + d.name).join(', ') +
                  '. Total ' +
                  c.total +
                  ' rupees. Review and confirm to order.',
                lang,
                notify,
              )
            }
          }
        }
      })
      if (!finished) throw Error('Reply interrupted. Check your cart and orders before retrying.')
    } catch (e) {
      const approval = turns.at(-1)?.reply
      if (
        action_id &&
        approval?.kind === 'preview' &&
        !approval.renew &&
        /^(confirm|confirm order|yes confirm|yes|i confirm|approve|haan|place it now)$/i.test(text)
      ) {
        try {
          const order = await api<Order>('orders/recover', { confirmation_id: action_id })
          sessionStorage.removeItem(activeChatRequestKey)
          setTurns((previous) => [
            ...previous.slice(-11),
            {
              input: text,
              reply: {
                kind: 'order',
                text: 'Your order was placed. The saved receipt is shown below.',
                order,
                intent: 'receipt-recovery',
                trace: [],
                tokens: null,
                model: 'local',
              },
            },
          ])
          return
        } catch {
          // The network may still be unavailable. Never repeat the placement.
        }
      }
      if (request_id) setInterrupted(request_id)
      notify(e)
    } finally {
      setPending('')
      safe(loadCart)
    }
  }
  async function checkInterruptedRequest(resume = false) {
    if (!interrupted) return
    try {
      const route = 'chat/requests/' + interrupted
      const result = resume
        ? await api<RequestProgress>(route + '/resume-reads', {})
        : await api<RequestProgress>(route)
      setRequestProgress(result)
      if (result.status === 'done') {
        const history = await api<Turn[]>('chat')
        await loadCart()
        const order = result.receipt
        if (order && !history.some((t) => t.reply.order?.order_id === order.order_id)) {
          history.push({
            input: result.input,
            reply: {
              kind: 'order',
              text: 'Recovered the saved simulated receipt. See Orders for its current status.',
              order,
              trace: [],
              intent: 'request-recovery',
              model: 'local',
              tokens: null,
            },
          })
        }
        setTurns(history)
        sessionStorage.removeItem(activeChatRequestKey)
        setInterrupted(undefined)
        setRequestProgress(undefined)
        setRequestStatus('The request finished. Review the latest chat and cart.')
      } else if (result.status === 'running') {
        setRequestStatus('Genie is still processing this request.')
      } else {
        setRequestStatus(
          'This request was interrupted. Review any unresolved cart or order changes before continuing.',
        )
      }
    } catch (e) {
      notify(e)
    }
  }
  const canRecord = !!navigator.mediaDevices?.getUserMedia && 'MediaRecorder' in window
  function clearVoice(controller: AbortController) {
    if (voiceRequest.current !== controller) return
    voiceRequest.current = undefined
    recorder.current = undefined
    setVoiceStage(undefined)
    setVoicePartial('')
  }
  function discardVoice() {
    const controller = voiceRequest.current
    if (!controller) return
    controller.abort()
    clearVoice(controller)
  }
  function startVoice() {
    const controller = new AbortController()
    setVoiceAlternate('')
    voiceRequest.current = controller
    player.stop()
    return controller
  }
  async function transcribeClip(audio: Blob, controller: AbortController, language: Language) {
    if (controller.signal.aborted) return
    setVoiceStage('transcribing')
    try {
      const result = await transcribeAudio(audio, language, controller.signal)
      if (!controller.signal.aborted) {
        setValue(result.text)
        setVoiceAlternate(result.alternate ?? '')
      }
    } catch (e) {
      if (!controller.signal.aborted) notify(e)
    } finally {
      clearVoice(controller)
    }
  }
  async function dictate() {
    if (voiceStage === 'recording') {
      recorder.current?.()
      return
    }
    if (voiceRequest.current) return
    const controller = startVoice()
    setVoiceStage('permission')
    try {
      const failed = (error: unknown) => {
        if (!controller.signal.aborted) notify(error)
        clearVoice(controller)
      }
      const finish =
        'AudioWorkletNode' in window
          ? await streamVoice(
              lang,
              {
                partial: setVoicePartial,
                processing: () => setVoiceStage('transcribing'),
                complete: (result) => {
                  if (!controller.signal.aborted) {
                    setValue(result.text)
                    setVoiceAlternate(result.alternate ?? '')
                  }
                  clearVoice(controller)
                },
                failed,
              },
              controller.signal,
            )
          : await recordVoice(
              (audio) => void transcribeClip(audio, controller, lang),
              failed,
              controller.signal,
            )
      if (!controller.signal.aborted) {
        recorder.current = finish
        setVoiceStage('recording')
      }
    } catch (e) {
      if (!controller.signal.aborted) notify(e)
      clearVoice(controller)
    }
  }
  const composer = (
    <>
      {voiceAlternate && !voiceStage && (
        <div className="voiceAlternatives" role="status">
          <button
            type="button"
            disabled={!ready || !!pending}
            onClick={() => {
              setValue(voiceAlternate)
              setVoiceAlternate(value)
            }}
          >
            Use other transcript <span>{voiceAlternate}</span>
          </button>
          <button
            type="button"
            onClick={() => setVoiceAlternate('')}
            aria-label="Dismiss other transcript"
          >
            <X size={18} />
          </button>
        </div>
      )}
      <small>
        Cloud AI may process your queries and voice recordings. Avoid sharing personal details.
      </small>
      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault()
          if (!voiceStage) send(value)
        }}
      >
        <Sparkles className="spark" fill="currentColor" />
        <input
          disabled={!ready || !!pending || !!voiceStage}
          aria-label="Message Genie"
          placeholder={
            voiceStage === 'transcribing'
              ? 'Transcribing audio…'
              : voiceStage
                ? 'Recording · tap microphone to finish…'
                : chat
                  ? 'Ask Genie a follow-up…'
                  : 'Ask Genie for a dish or cuisine…'
          }
          value={voicePartial || value}
          onChange={(e) => {
            setValue(e.target.value)
            setVoiceAlternate('')
          }}
          maxLength={600}
        />
        {voicePartial && (
          <span role="status" className="voicePreview">
            Live draft: {voicePartial}
          </span>
        )}
        {voiceStage && (
          <button
            type="button"
            aria-label="Discard voice input"
            className="mic"
            onClick={discardVoice}
          >
            <X />
          </button>
        )}
        {canRecord && (
          <button
            type="button"
            disabled={!ready || !!pending || (!!voiceStage && voiceStage !== 'recording')}
            aria-pressed={voiceStage === 'recording'}
            aria-label={voiceStage === 'recording' ? 'Stop recording' : 'Voice input'}
            className="mic"
            onClick={dictate}
          >
            <Mic />
          </button>
        )}
        {!voiceStage && (
          <button
            type="button"
            disabled={!ready || !!pending}
            aria-label="Upload audio clip"
            className="mic"
            onClick={() => voiceFile.current?.click()}
          >
            <FileAudio />
          </button>
        )}
        <input
          hidden
          type="file"
          accept="audio/*,.wav,.mp3,.m4a,.ogg,.webm"
          ref={voiceFile}
          aria-label="Voice audio file"
          onChange={(e) => {
            const audio = e.target.files?.[0]
            e.target.value = ''
            if (audio && !voiceRequest.current) void transcribeClip(audio, startVoice(), lang)
          }}
        />
        <button
          className="send"
          disabled={!ready || !!pending || !!voiceStage || !value.trim()}
          aria-label="Send to Genie"
        >
          {pending ? <LoaderCircle className="spin" /> : <ArrowUp size={25} strokeWidth={2.5} />}
        </button>
      </form>
    </>
  )
  const all = catalog?.dishes ?? [],
    restaurants = catalog?.restaurants ?? []
  const unique = all.filter(
    (d, i) => all.findIndex((x) => x.name.split(' (')[0] === d.name.split(' (')[0]) === i,
  )
  const featured = [
    'Paneer Butter Masala',
    'Masala Dosa',
    'Veg Hakka Noodles',
    'Gulab Jamun',
    'Chicken Kathi Roll',
    'Pani Puri',
    'Idli Sambar',
    'Chocolate Brownie',
  ]
  const order = (d: Item) => {
    const i = featured.findIndex((s) => d.name.startsWith(s))
    return i < 0 ? 100 : i
  }
  if (!filters.sort && !orders.length) unique.sort((a, b) => order(a) - order(b))
  const picks = unique.length > 4 ? unique : all
  const filtered = Object.values(filters).some(Boolean)
  const cancel = (id: string) => send('Cancel order ' + id)
  const liveOrder = (o: Order) =>
    o.status === 'CANCELLED' ? o : (orders.find((i) => i.order_id === o.order_id) ?? o)
  const close = () => {
    setResetVersion(undefined)
    show(null)
  }
  const tray = (
    <div className="stack">
      {cart && (
        <div className="limits">
          <div className="between">
            <strong>
              Budget · ₹{cart.limits.budget}
              {cart.limits.perItemPrice !== undefined &&
                ' · ₹' + cart.limits.perItemPrice + ' per item'}
            </strong>
            <span>Cart · ₹{cart.total}</span>
          </div>
          <small>
            {cart.limits.diet === 'nonveg' ? 'All diets' : cart.limits.diet}
            {cart.limits.allergens.length > 0
              ? ' · Excludes ' + cart.limits.allergens.join(', ').replaceAll('_', ' ')
              : ''}
          </small>
          {cart.limits.unresolved && (
            <p role="alert">Ingredient information is insufficient. Ordering paused.</p>
          )}
          {cart.blocked && <p role="alert">{cart.blocked}</p>}
          {!cart.items.length && (
            <button
              className="link"
              onClick={() =>
                safe(async () => {
                  if (resetVersion !== cart.version) {
                    setResetVersion(cart.version)
                    return
                  }
                  await api('order-policy/reset', { confirm: true, version: cart.version })
                  setResetVersion(undefined)
                  setTurns([])
                  await loadCart()
                  notify('Temporary limits cleared. Saved preferences still apply.')
                })
              }
            >
              {resetVersion === cart.version
                ? 'Confirm clearing temporary limits'
                : 'End order and reset temporary limits'}
            </button>
          )}
        </div>
      )}
      {cart?.items.length ? (
        <>
          <Receipt cart={cart} edit={edit} />
          <button
            className="primary"
            disabled={!!pending || !!cart.blocked}
            onClick={() => send('Preview order')}
          >
            Review order · ₹{cart.total}
          </button>
          <button
            className="outline"
            onClick={() =>
              safe(async () => {
                const { key } = await api<{ key: string }>('invite', {})
                setInvite(location.origin + '/#join=' + key)
              })
            }
          >
            <Users size={18} />
            Start group order
          </button>
          <button
            className="link"
            onClick={() => {
              setPlanningTab('Shared groups')
              show('planning')
            }}
          >
            Shared cart and participant budgets
          </button>
          {invite && (
            <>
              <small>
                Invite friends to suggest dishes from this restaurant for one hour. You approve each
                addition.
              </small>
              <button
                className="link"
                onClick={() =>
                  safe(async () => {
                    await navigator.clipboard.writeText(invite)
                    notify('Link copied')
                  })
                }
              >
                <Copy size={16} />
                Copy invite
              </button>
              <input
                aria-label="Group invitation link"
                readOnly
                value={invite}
                onFocus={(e) => e.target.select()}
              />
            </>
          )}
          {live?.proposals.map((p) => (
            <div className="stack" key={p.id}>
              <b>
                Guest suggested {p.quantity} × {p.dish.name}
              </b>
              <div className="row">
                {[true, false].map((accept) => (
                  <button
                    key={String(accept)}
                    className="outline"
                    onClick={() =>
                      safe(async () => {
                        setCart(await api<Cart>('decide', { id: p.id, accept }))
                        notify('Suggestion reviewed')
                      })
                    }
                  >
                    {accept ? 'Accept' : 'Decline'}
                  </button>
                ))}
              </div>
            </div>
          ))}
          {extra &&
            extra.version === cart.version &&
            !cart.blocked &&
            extra.item.price + cart.total <= cart.limits.budget && (
              <div className="stack">
                <h3>From the same kitchen</h3>
                {card(extra.item)}
              </div>
            )}
        </>
      ) : (
        <div className="empty">
          <ShoppingBag />
          <h3>Your cart is empty</h3>
          <p>Add a dish or tell Genie what you’re craving.</p>
          <button onClick={home} className="link">
            Explore dishes
          </button>
        </div>
      )}
    </div>
  )
  const toolLog = (list: Trace[]) =>
    list.length ? (
      <details className="trace">
        <summary>
          {list.length} tool call{list.length > 1 ? 's' : ''}
        </summary>
        {list.map((t, i) => (
          <small key={i}>
            {t.ok ? '✓' : '!'} {t.tool} · {t.ms} ms · {t.summary}
          </small>
        ))}
      </details>
    ) : null
  function replyView(r: Reply, last: boolean) {
    const current = r.order ? liveOrder(r.order) : null
    return (
      <div className="answer stack">
        <div className="row">
          <img src="/mark.svg" width="30" alt="" />
          <b>Genie</b>
          {toolLog(r.trace)}
        </div>
        <p>{r.text}</p>
        {(r.planningTabs ?? (r.planningTab ? [r.planningTab] : [])).map((tab) => (
          <button
            key={tab}
            className="outline"
            onClick={() => {
              setPlanningTab(tab)
              show('planning')
            }}
          >
            Open {tab}
          </button>
        ))}
        {access.platform && r.flow_id && (
          <button
            className="link"
            onClick={() => {
              setControlFlow(r.flow_id)
              show('control')
            }}
          >
            Inspect this workflow
          </button>
        )}
        {!!r.tasks?.length && (
          <details className="trace">
            <summary>Tasks in this reply</summary>
            <ol>
              {r.tasks.map((task) => (
                <li key={task.id}>
                  {task.specialist === 'planning-read' ? 'Planning history' : 'Genie'} ·{' '}
                  {task.status}
                  {task.dependsOn && ' · after task ' + task.dependsOn}
                </li>
              ))}
            </ol>
          </details>
        )}
        {r.restaurants?.map((x) => (
          <RestaurantRow key={x.id} r={x} open={openMenu} />
        ))}
        {r.dishes && <div className="grid compact">{r.dishes.map(card)}</div>}
        {r.cart?.items.length ? <Receipt cart={r.cart} /> : null}
        {current && <Tracker order={current} />}
        {last &&
          !pending &&
          r.kind === 'preview' &&
          (r.action_id && r.cart?.version === cart?.version && !cart?.blocked ? (
            <button
              className="primary"
              key="confirm"
              onClick={() => send(r.renew ? 'Approve high total' : 'Confirm order', r.action_id)}
            >
              {r.renew ? 'Approve high total' : 'Confirm order'} · ₹{r.cart?.total}
            </button>
          ) : (
            <button className="link" onClick={() => send('Preview order')}>
              Review again for a fresh confirmation
            </button>
          ))}
        {last && !pending && r.kind === 'cancel' && r.action_id && (
          <button className="outline" onClick={() => send('Confirm cancellation')}>
            Confirm cancellation
          </button>
        )}
        {last &&
          current &&
          r.kind === 'order' &&
          ['PLACED', 'ACCEPTED'].includes(current.status) && (
            <button className="link" onClick={() => cancel(current.order_id)}>
              Cancel order
            </button>
          )}
      </div>
    )
  }
  const save = (p: Profile) =>
    safe(async () => {
      const { removed } = await api<{ removed: string[] }>('profile', p, 'PUT')
      setProfile(p)
      updateProfile((n) => n + 1)
      setInvite('')
      setTurns([])
      setSaved([])
      sessionStorage.removeItem('favorites')
      setFilters({})
      await loadCart()
      home()
      notify(
        removed.length ? 'Removed incompatible items: ' + removed.join(', ') : 'Preferences saved',
      )
    })
  if (!ready)
    return (
      <main className="wrap stack" id="main-content">
        <h1>Twiggy Genie</h1>
        <ReadStatus
          label="your account"
          error={bootError}
          retry={() => {
            setBootError('')
            restart((n) => n + 1)
          }}
        />
      </main>
    )
  const suggestions = prompts.map(({ icon: Icon, label, text }) => (
    <button key={label} className="suggest" disabled={!ready} onClick={() => send(text)}>
      <Icon size={17} />
      {label}
    </button>
  ))
  return (
    <>
      <a className="skipLink" href="#main-content">
        Skip to content
      </a>
      <header>
        <div className="wrap nav">
          <button className="brand" aria-label="Twiggy Genie" onClick={home}>
            <img src="/mark.svg" alt="" />
            Twiggy <span>Genie</span>
          </button>
          <button className="city" onClick={() => show('profile')}>
            <MapPin size={19} />
            {profile.city}
            <ChevronDown size={15} />
          </button>
          <nav>
            <button aria-label="Workspace tools" onClick={() => show('tools')}>
              <SlidersHorizontal size={19} />
              <span>Tools</span>
            </button>
            <button
              aria-label={chat ? 'Explore' : 'Chat'}
              onClick={() => (chat ? home() : setChat(true))}
            >
              <MessageCircle size={19} />
              <span>{chat ? 'Explore' : 'Chat'}</span>
            </button>
            <button aria-label="Orders" onClick={() => show('orders')}>
              <ReceiptText size={19} />
              <span>Orders</span>
            </button>
            <button aria-label="Saved dishes" onClick={() => show('saved')}>
              <Heart size={20} />
            </button>
            <button className="cartBtn" onClick={() => show('cart')}>
              <ShoppingBag size={18} aria-hidden="true" />
              <span>Cart</span> <b>{count}</b>
            </button>
            <button
              className="account"
              aria-label={member ? 'Profile' : 'Sign in'}
              onClick={() => show(member ? 'profile' : 'login')}
            >
              <UserRound size={20} />
              <span>{member ? profile.name.split(' ')[0] : 'Sign in'}</span>
            </button>
          </nav>
        </div>
      </header>
      {!!live?.reminders?.length && (
        <div className="wrap">
          <button
            className="outline"
            onClick={() => {
              setPlanningTab('Scheduled drafts')
              show('planning')
            }}
          >
            {live.reminders.length} scheduled meal reminder{live.reminders.length > 1 ? 's' : ''} ·
            Review
          </button>
        </div>
      )}
      {chat ? (
        <main className="wrap workspace" id="main-content" tabIndex={-1}>
          <section className="thread">
            <div className="between threadhead">
              <button onClick={home}>
                <ArrowLeft size={19} />
                Explore
              </button>
              <div className="row">
                <select
                  aria-label="Spoken input language"
                  value={lang}
                  onChange={(e) => {
                    sessionStorage.setItem(speechLanguageKey, e.target.value)
                    setLang(e.target.value as Language)
                  }}
                >
                  <option value="en-IN">English</option>
                  <option value="auto">English + Hindi</option>
                  <option value="hi-IN">Hindi / Hinglish</option>
                </select>
                {
                  <button
                    aria-label="Spoken replies"
                    aria-pressed={speaking}
                    onClick={() => {
                      spokenEnabled.current = !speaking
                      speak(!speaking)
                      player.stop()
                    }}
                  >
                    {speaking ? <Volume2 /> : <VolumeX />}
                  </button>
                }
                <button
                  disabled={!!pending}
                  aria-label="Clear conversation"
                  onClick={() =>
                    safe(async () => {
                      await api('chat', undefined, 'DELETE')
                      sessionStorage.removeItem(activeChatRequestKey)
                      setTurns([])
                      setInterrupted(undefined)
                      setRequestStatus('')
                    })
                  }
                >
                  <Trash2 size={19} />
                </button>
              </div>
            </div>
            <div className="messages">
              {!turns.length && !pending && (
                <div className="empty">
                  <img src="/mark.svg" width={60} alt="" />
                  <h2>What are you craving?</h2>
                  <div className="chips">{suggestions}</div>
                </div>
              )}
              {turns.map(({ input, reply }, i) => (
                <div key={i}>
                  <div className="bubble">{input}</div>
                  {replyView(reply, i === turns.length - 1)}
                </div>
              ))}
              {pending && (
                <>
                  <div className="bubble">{pending}</div>
                  {toolLog(trace)}
                  <p role="status">{stream || 'Genie is checking…'}</p>
                </>
              )}
              {interrupted && !pending && (
                <button
                  type="button"
                  className="outline"
                  onClick={() => void checkInterruptedRequest()}
                >
                  Check interrupted request
                </button>
              )}
              {interrupted &&
                requestProgress?.id === interrupted &&
                requestProgress.status === 'interrupted' &&
                !pending && (
                  <section className="stack recoveryPanel" aria-label="Interrupted workflow tasks">
                    <button
                      type="button"
                      className="outline"
                      onClick={() => void checkInterruptedRequest(true)}
                    >
                      Recover eligible tasks
                    </button>
                    {requestProgress.tasks.map((task) => (
                      <div key={task.id} className="stack">
                        <p>
                          {task.input} · {task.recoveryState} ·{' '}
                          {task.editable ? 'Editable' : 'Protected from edits'}
                        </p>
                        {task.outcome?.text && <p>{task.outcome.text}</p>}
                        {task.specialist === 'planning-write' &&
                          task.status === 'pending' &&
                          (task.dependency === null ||
                            requestProgress.tasks.some(
                              (prerequisite) =>
                                prerequisite.id === task.dependency &&
                                ['results', 'recovered'].includes(prerequisite.status),
                            )) && (
                            <button
                              type="button"
                              className="outline"
                              onClick={() => {
                                void api<RequestProgress>(
                                  'chat/requests/' + interrupted + '/resume-meal-draft',
                                  {
                                    task: task.id,
                                    revision: task.revision,
                                    confirm: true,
                                  },
                                ).then(setRequestProgress, notify)
                              }}
                            >
                              Save pending meal draft
                            </button>
                          )}
                        {task.staleSelection && (
                          <p role="status">
                            This choice has expired or been superseded. Start a new search to add a
                            dish.
                          </p>
                        )}
                        {task.selected && (
                          <button
                            type="button"
                            className="outline"
                            onClick={() => {
                              void api<RequestProgress>(
                                'chat/requests/' + interrupted + '/tasks/' + task.id,
                                {
                                  action: 'prepare-selection',
                                  confirm: true,
                                  revision: task.revision,
                                  review: task.selected!.review,
                                },
                                'PATCH',
                              )
                                .then(async (next) => {
                                  setRequestProgress(next)
                                  await loadCart()
                                })
                                .catch(notify)
                            }}
                          >
                            Add 1 × {task.selected.name} from {task.selected.restaurant} · ₹
                            {task.selected.price} to cart
                          </button>
                        )}
                        {task.editable && (
                          <form
                            key={task.revision}
                            onSubmit={(event) => {
                              event.preventDefault()
                              const text = new FormData(event.currentTarget).get('correction')
                              void api<RequestProgress>(
                                'chat/requests/' + interrupted + '/tasks/' + task.id,
                                {
                                  text,
                                  revision: task.revision,
                                },
                                'PATCH',
                              ).then(setRequestProgress, notify)
                            }}
                          >
                            {task.specialist === 'planning-write' && (
                              <p>
                                Keep the same budget or lower it. Saving a correction does not
                                create a plan.
                              </p>
                            )}
                            <label>
                              Correct task {task.id}
                              <input
                                name="correction"
                                defaultValue={task.input}
                                maxLength={300}
                                required
                              />
                            </label>
                            <button type="submit" className="outline">
                              Save correction
                            </button>
                          </form>
                        )}
                      </div>
                    ))}
                  </section>
                )}
              {requestStatus && <p role="status">{requestStatus}</p>}
              <div ref={end} />
            </div>
            {composer}
          </section>
          <aside>
            <h2>Your cart</h2>
            {tray}
          </aside>
        </main>
      ) : (
        <main className="wrap" id="main-content" tabIndex={-1}>
          <section className="hero">
            <div className="heroArt" />
            <div className="intro">
              <h1>What are you craving?</h1>
              <p>Tell Genie your mood, budget, or dietary preferences.</p>
              {composer}
              <div className="chips">{suggestions}</div>
            </div>
          </section>
          <section className="discover">
            <div className="between sectionHead">
              <h2>
                {filtered ? 'Matching dishes' : 'Genie’s picks'}{' '}
                {!filtered && <Sparkles size={23} className="spark" fill="currentColor" />}
              </h2>
              <div className="row arrows">
                <button
                  aria-label="Previous dishes"
                  onClick={() =>
                    rail.current?.scrollBy({
                      left: -rail.current.clientWidth * 0.8,
                      behavior: 'smooth',
                    })
                  }
                >
                  <ChevronLeft />
                </button>
                <button
                  aria-label="Next dishes"
                  onClick={() =>
                    rail.current?.scrollBy({
                      left: rail.current.clientWidth * 0.8,
                      behavior: 'smooth',
                    })
                  }
                >
                  <ChevronRight />
                </button>
              </div>
              <div className="chips filters">
                <button className="chip" aria-pressed={filtered} onClick={() => show('filters')}>
                  <SlidersHorizontal size={16} />
                  Filters
                </button>
                <button
                  className="chip"
                  aria-pressed={filters.diet === 'veg'}
                  onClick={() =>
                    setFilters({ ...filters, diet: filters.diet === 'veg' ? undefined : 'veg' })
                  }
                >
                  <Leaf color="#288543" size={16} />
                  Veg only
                </button>
                <button
                  className="chip"
                  aria-pressed={filters.max_price === 300}
                  onClick={() =>
                    setFilters({
                      ...filters,
                      max_price: filters.max_price === 300 ? undefined : 300,
                    })
                  }
                >
                  Under ₹300
                </button>
                <button
                  className="chip"
                  aria-pressed={!!filters.min_dish_rating}
                  onClick={() =>
                    setFilters({
                      ...filters,
                      min_dish_rating: filters.min_dish_rating ? undefined : 4.5,
                    })
                  }
                >
                  <Star size={15} fill="#f9ac12" color="#f9ac12" />
                  4.5+
                </button>
                {filtered && (
                  <button className="link" onClick={() => setFilters({})}>
                    Reset
                  </button>
                )}
              </div>
            </div>
            {panel !== 'all' && panel !== 'restaurants' && catalogStatus}
            <div className="rail" ref={rail}>
              {catalogLoading
                ? Array.from({ length: 4 }, (_, i) => <div className="skeleton" key={i} />)
                : picks.map(card)}
            </div>
            {catalog && !picks.length && (
              <p className="empty">
                No dishes match those filters. Try changing your budget or cuisine.
              </p>
            )}
            <button className="see" onClick={() => show('all')}>
              See all dishes
              <ChevronRight size={17} />
            </button>
          </section>
          <section>
            <div className="between sectionHead">
              <h2>Restaurants near you</h2>
              <button className="link" onClick={() => show('restaurants')}>
                View all <ChevronRight size={17} />
              </button>
            </div>
            <div className="restGrid">
              {restaurants.slice(0, 6).map((r) => (
                <RestaurantRow key={r.id} r={r} open={openMenu} />
              ))}
            </div>
          </section>
          <footer className="between">
            <small>Simulated orders · Illustrative food images</small>
            <button onClick={() => show('saved')}>Saved dishes</button>
            <button onClick={() => show('bench')}>Genie Bench</button>
          </footer>
        </main>
      )}
      {!!count && (!chat || window.innerWidth < 950) && (
        <button className="floating" onClick={() => show('cart')}>
          <ShoppingBag size={18} />
          {count} in cart · ₹{cart?.total}
          <ChevronRight size={18} />
        </button>
      )}
      {panel && (
        <Modal
          key={panel}
          title={panel === 'menu' ? menu?.restaurant.name || 'Menu' : titles[panel]}
          wide={[
            'all',
            'saved',
            'menu',
            'bench',
            'group',
            'discover',
            'planning',
            'control',
            'operations',
            'memory',
            'simulation',
            'recommendations',
          ].includes(panel)}
          close={close}
        >
          {panel === 'tools' && (
            <div className="stack">
              {[
                ['recommendations', 'Meal recommendations'],
                ['discover', 'Find food by text, photo or menu'],
                ['planning', 'Meal plans, schedules, shared carts and spending'],
                ['memory', 'Inspect and edit preference memory'],
                ['bench', 'Evaluation results'],
                ...(access.platform
                  ? [
                      ['control', 'Agent monitor and experiments'],
                      ['simulation', 'Digital twin'],
                    ]
                  : []),
                ...(access.restaurants.length
                  ? [['operations', 'Manage restaurant operations']]
                  : []),
              ].map(([id, label]) => (
                <button
                  key={id}
                  className="outline"
                  onClick={() => {
                    setInitialDish(undefined)
                    show(id as Panel)
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          {panel === 'discover' && <Discovery renderDish={card} />}
          {panel === 'planning' && (
            <Planning
              initialTab={planningTab}
              onCartReady={() => {
                safe(loadCart)
                show('cart')
              }}
            />
          )}
          {panel === 'recommendations' && (
            <Recommendations initialDish={initialDish} renderDish={card} />
          )}
          {panel === 'simulation' && access.platform && <Simulation />}
          {panel === 'control' && access.platform && (
            <Control flowId={controlFlow} openTwin={() => show('simulation')} />
          )}
          {panel === 'operations' && <Operations restaurants={access.restaurants} />}
          {panel === 'memory' && <Memory />}
          {panel === 'bench' && <Bench operator={access.platform} />}
          {panel === 'login' && <Login profile={profile} error={notify} />}
          {panel === 'profile' && (
            <div className="stack">
              <Preferences
                openMemory={() => show('memory')}
                member={member}
                login={() => show('login')}
                profile={profile}
                save={save}
              />
              {member && <RecoverySettings error={notify} />}
            </div>
          )}
          {panel === 'filters' && (
            <FilterForm
              initial={filters}
              apply={(f) => {
                setFilters(f)
                close()
              }}
            />
          )}
          {panel === 'cart' && tray}
          {panel === 'orders' && (
            <div className="stack">
              {history.status}
              {history.data && !orders.length && <p>No orders yet. Start with a dish you love.</p>}
              {history.data &&
                orders.map((o) => (
                  <div className="order stack" key={o.order_id}>
                    <Tracker order={o} />
                    <Receipt cart={o} />
                    <OrderTools
                      order={o}
                      onCart={() => {
                        safe(loadCart)
                        show('cart')
                      }}
                      notify={notify}
                    />
                    {['PLACED', 'ACCEPTED'].includes(o.status) && (
                      <button className="link" onClick={() => cancel(o.order_id)}>
                        Cancel order
                      </button>
                    )}
                  </div>
                ))}
            </div>
          )}
          {(panel === 'all' || panel === 'restaurants') && catalogStatus}
          {panel === 'restaurants' && catalog && !restaurants.length && (
            <p>No restaurants match those filters.</p>
          )}
          {panel === 'all' && catalog && !all.length && <p>No dishes match those filters.</p>}
          {panel === 'restaurants' && (
            <div className="stack">
              {restaurants.map((r) => (
                <RestaurantRow key={r.id} r={r} open={openMenu} />
              ))}
            </div>
          )}
          {panel === 'saved' &&
            (!saved.length ? (
              <p>Tap the heart on a dish to save it for this visit.</p>
            ) : (
              <div className="grid">{saved.map(card)}</div>
            ))}
          {panel === 'all' && <div className="grid">{all.map(card)}</div>}
          {membership.status}
          {menuStatus}
          {panel === 'menu' && menu && (
            <div className="stack">
              <p>
                {menu.restaurant.cuisine} · {menu.restaurant.city} ·{' '}
                {menu.restaurant.is_open ? 'Open' : 'Closed'} · ★ {menu.restaurant.rating}
              </p>
              <p>
                {menu.restaurant.city === profile.city
                  ? 'Delivers to your city'
                  : 'Outside your delivery city'}{' '}
                · City-level coverage only
              </p>
              <p>
                {menu.restaurant.availability.schedule
                  ? 'Simulated weekly schedule · ' + menu.restaurant.availability.timezone
                  : 'Listed hours ' +
                    menu.restaurant.open_hours +
                    ' IST · ' +
                    (menu.restaurant.availability.status_basis === 'daily_hours'
                      ? 'Daily schedule enforced'
                      : 'Simulated open status')}
                {menu.restaurant.availability.reason
                  ? ' · ' +
                    ({
                      outside_hours: 'Outside listed hours',
                      paused: 'Kitchen paused orders',
                      unknown_hours: 'Hours unavailable',
                    }[menu.restaurant.availability.reason] ?? 'Kitchen unavailable')
                  : ''}
              </p>
              {menu.restaurant.availability.schedule && (
                <details>
                  <summary>Weekly service windows</summary>
                  <ul>
                    {(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const).map((day) => (
                      <li key={day}>
                        {day} ·{' '}
                        {menu.restaurant.availability.schedule?.week[day]?.join(', ') || 'Closed'}
                      </li>
                    ))}
                    {menu.restaurant.availability.schedule.exceptions.map((exception) => (
                      <li key={exception.date}>
                        {exception.date} · {exception.windows.join(', ') || 'Closed'}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              {!menu.dishes.length && <p>No dishes fit your current preferences.</p>}
              <div className="grid">{menu.dishes.map(card)}</div>
            </div>
          )}
          {panel === 'group' && menu && (
            <div className="stack">
              <p>
                Suggest dishes from {menu.restaurant.name}. The host reviews each suggestion before
                checkout.
              </p>
              {!menu.dishes.length && <p>No dishes fit your current preferences.</p>}
              {menu.dishes.map((d) => (
                <div key={d.id} className="between">
                  <b>
                    {d.name} · ₹{d.price}
                  </b>
                  <button
                    className="outline"
                    onClick={() =>
                      safe(async () => {
                        await api('propose', { key: groupKey, dish_id: d.id })
                        notify('Sent to host')
                      })
                    }
                  >
                    Suggest
                  </button>
                </div>
              ))}
            </div>
          )}
          {panel === 'detail' && item && (
            <div className="stack">
              <div className="image">
                <Photo name={item.name} />
              </div>
              <div className="between">
                <h3>
                  <Veg item={item} /> {item.name}
                </h3>
                <Rating value={item.rating} />
              </div>
              <button className="link" onClick={() => openMenu({ id: item.restaurant_id })}>
                {item.restaurant} · View menu <ChevronRight size={16} />
              </button>
              <p>
                {item.veg_type} {item.jain_friendly ? '· Jain friendly' : ''} · Spice{' '}
                {item.spice_level}/5 · {item.prep_minutes} min prep
              </p>
              <p>
                {item.foodEvidence?.ingredientNames?.length
                  ? (item.foodEvidence.state === 'synthetic'
                      ? 'Synthetic ingredients'
                      : 'Reported ingredients') +
                    ' — ' +
                    item.foodEvidence.ingredientNames.join(', ')
                  : 'Recipe ingredients unavailable'}
              </p>
              <p>
                Listed allergens —{' '}
                {Array.isArray(item.allergens)
                  ? item.allergens.join(', ') || 'None listed'
                  : 'Information unavailable'}
              </p>
              <small>
                {item.foodEvidence?.notice ??
                  'Ingredient and cross-contact evidence is unavailable.'}
              </small>
              <DeliveryEstimate item={item} />
              <button
                className="outline"
                onClick={() => {
                  setInitialDish(item.id)
                  show('recommendations')
                }}
              >
                Find similar dishes
              </button>
              <div className="between">
                <h2>₹{item.price}</h2>
                <Stepper item={item} qty={qty(item)} edit={edit} />
              </div>
            </div>
          )}
          {msg && (
            <div className="toast" role="status">
              {msg}
            </div>
          )}
        </Modal>
      )}
      {!panel && msg && (
        <div className="toast" role="status">
          {msg}
        </div>
      )}
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
