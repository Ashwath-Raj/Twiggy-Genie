import React from 'react'
import {
  timelineKinds,
  type TimelineEvent,
  type TimelineKind,
} from '../server/simulation/simulation-timeline.ts'

const acceptsAmount = (kind: TimelineKind) =>
  !['kitchen', 'outage', 'timeout', 'intermittent'].includes(kind)

export function TimelineEditor({
  events,
  change,
}: {
  events: TimelineEvent[]
  change: (next: TimelineEvent[]) => void
}) {
  function update(id: string, patch: Partial<TimelineEvent>) {
    change(events.map((event) => (event.id === id ? { ...event, ...patch } : event)))
  }
  function move(index: number, offset: number) {
    const next = events.slice()
    const event = next[index]
    next[index] = next[index + offset]
    next[index + offset] = event
    change(next)
  }
  function add() {
    let number = 1
    while (events.some(({ id }) => id === 'event' + number)) number++
    change([
      ...events,
      { id: 'event' + number, kind: 'kitchen', tick: 1, duration: 2, priority: 0, amount: 0 },
    ])
  }
  return (
    <fieldset className="stack">
      <legend>Scenario timeline</legend>
      <p>
        Events can overlap. Higher priority starts first, then the list order breaks ties.
        Dependencies must start before their dependent event.
      </p>
      {events.map((event, index) => (
        <fieldset className="stack" key={event.id}>
          <legend>{event.id}</legend>
          <label>
            Disruption
            <select
              aria-label="Disruption"
              value={event.kind}
              onChange={(e) => {
                const kind = e.target.value as TimelineKind
                update(event.id, {
                  kind,
                  amount: acceptsAmount(kind) ? (kind === 'stock' ? 0 : 1) : 0,
                  duration: kind === 'intermittent' ? Math.min(8, event.duration) : event.duration,
                })
              }}
            >
              {Object.entries(timelineKinds).map(([kind, label]) => (
                <option key={kind} value={kind}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <div className="row">
            <label>
              Start tick
              <input
                type="number"
                required
                min={1}
                max={999}
                value={event.tick}
                onChange={(e) => update(event.id, { tick: e.target.valueAsNumber })}
              />
            </label>
            <label>
              Duration (ticks)
              <input
                type="number"
                required
                min={1}
                max={event.kind === 'intermittent' ? 8 : 180}
                value={event.duration}
                onChange={(e) => update(event.id, { duration: e.target.valueAsNumber })}
              />
            </label>
            <label>
              Priority
              <input
                type="number"
                required
                min={0}
                max={99}
                value={event.priority}
                onChange={(e) => update(event.id, { priority: e.target.valueAsNumber })}
              />
            </label>
            {acceptsAmount(event.kind) && (
              <label>
                {timelineKinds[event.kind]}
                <input
                  type="number"
                  required
                  min={event.kind === 'stock' ? 0 : 1}
                  max={180}
                  value={event.amount}
                  onChange={(e) => update(event.id, { amount: e.target.valueAsNumber })}
                />
              </label>
            )}
          </div>
          <div className="row">
            <label>
              Depends on
              <select
                aria-label="Depends on"
                value={event.after ?? ''}
                onChange={(e) => update(event.id, { after: e.target.value || undefined })}
              >
                <option value="">Independent</option>
                {events
                  .filter(({ id }) => id !== event.id)
                  .map(({ id }) => (
                    <option key={id}>{id}</option>
                  ))}
              </select>
            </label>
            <label>
              Group
              <input
                maxLength={32}
                value={event.group ?? ''}
                onChange={(e) => update(event.id, { group: e.target.value || undefined })}
              />
            </label>
          </div>
          <div className="row">
            <button
              type="button"
              className="outline"
              disabled={!index}
              onClick={() => move(index, -1)}
              aria-label={'Move ' + event.id + ' up'}
            >
              Move up
            </button>
            <button
              type="button"
              className="outline"
              disabled={index === events.length - 1}
              onClick={() => move(index, 1)}
              aria-label={'Move ' + event.id + ' down'}
            >
              Move down
            </button>
            <button
              type="button"
              className="link"
              onClick={() =>
                change(
                  events
                    .filter((other) => other.id !== event.id)
                    .map((other) =>
                      other.after === event.id ? { ...other, after: undefined } : other,
                    ),
                )
              }
              aria-label={'Remove ' + event.id}
            >
              Remove
            </button>
          </div>
        </fieldset>
      ))}
      <button type="button" className="outline" disabled={events.length >= 12} onClick={add}>
        Add event
      </button>
    </fieldset>
  )
}
