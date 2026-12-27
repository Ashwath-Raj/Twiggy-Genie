import { fail } from '../schema.ts'

// A reservation is made synchronously before handing control to an async provider.
// Failed and interrupted requests consume their slot: provider spend may be unknown.
export type Allocation = { available: boolean; priced: boolean; rateIn: number; rateOut: number }
export type ModelScope = {
  budget: ModelBudget
  workflow?: string
  experiment?: string
  arm?: 'baseline' | 'candidate'
  sample?: string
}
export class ModelBudget {
  private readonly maxCalls: number
  private readonly maxOutput: number
  private readonly cap: number | null
  private remaining: number | null
  private requests = 0
  private unknown = false
  private reported = 0
  constructor(calls: number, output: number, cap = process.env.GENIE_MAX_HINT_USD) {
    this.maxCalls = calls
    this.maxOutput = output
    this.cap = cap === undefined ? null : Number(cap)
    this.remaining = this.cap
  }
  reserve(settings: Allocation, signal?: AbortSignal) {
    if (signal?.aborted) fail('CANCELLED', 'Provider request interrupted.')
    if (!settings.available || this.requests >= this.maxCalls)
      fail('LIMIT', 'No further model calls are available.')
    const estimate = settings.priced
      ? (8192 * settings.rateIn + this.maxOutput * settings.rateOut) / 1e6
      : null
    if (this.remaining !== null) {
      if (
        !Number.isFinite(this.remaining) ||
        this.remaining <= 0 ||
        estimate === null ||
        !Number.isFinite(estimate) ||
        estimate > this.remaining ||
        this.unknown
      )
        fail('MODEL_BUDGET', 'The remaining model allowance cannot cover this request.')
      this.remaining -= estimate
    }
    this.requests++
    let reconciled = false
    return (cost: number | null) => {
      if (reconciled) fail('MODEL_BUDGET', 'Provider usage was already reconciled.')
      reconciled = true
      if (cost === null || !Number.isFinite(cost) || cost < 0) {
        this.unknown = true
        return this.cap === null
      }
      this.reported += cost
      if (this.remaining !== null) this.remaining += estimate! - cost
      return this.cap === null || this.reported <= this.cap
    }
  }
  get summary() {
    return { requests: this.requests, cost: this.unknown ? null : this.reported, cap: this.cap }
  }
}
