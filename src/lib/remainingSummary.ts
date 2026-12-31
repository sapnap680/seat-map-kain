import { ALL_DAY, isSwappableSeat, segmentId, stateStorageKey } from './allocation'
import { groupBySeatCategory, seatCategoryLabel } from './seatCategorySummary'
import { isSeatSellable } from './seatStatus'
import type { AllocationContext, Seat, SeatState, SeatWithState } from '../types'

export type RemainingRow = {
  category: string
  remaining: number
  capacity: number
}

export type RemainingSummary = {
  rows: RemainingRow[]
  remaining: number
  capacity: number
}

function summarize(
  items: { category: string | null | undefined; available: boolean }[],
): RemainingSummary {
  const buckets = new Map<string, { remaining: number; capacity: number }>()
  for (const item of items) {
    const category = seatCategoryLabel(item.category)
    const bucket = buckets.get(category) ?? { remaining: 0, capacity: 0 }
    bucket.capacity += 1
    if (item.available) bucket.remaining += 1
    buckets.set(category, bucket)
  }
  const order = groupBySeatCategory(
    [...buckets.keys()].map((category) => ({ category })),
  ).map((row) => row.category)
  const rows = order.map((category) => {
    const bucket = buckets.get(category)!
    return { category, remaining: bucket.remaining, capacity: bucket.capacity }
  })
  return {
    rows,
    remaining: rows.reduce((sum, row) => sum + row.remaining, 0),
    capacity: rows.reduce((sum, row) => sum + row.capacity, 0),
  }
}

export function remainingForCurrentView(seats: SeatWithState[]): RemainingSummary {
  return summarize(
    seats
      .filter((seat) => isSeatSellable(seat))
      .map((seat) => ({
        category: seat.category,
        available: seat.state.status === 'available',
      })),
  )
}

/** 入れ替えなしの席だけ（終日在庫） */
export function remainingAllDay(seats: Seat[], states: Record<string, SeatState>): RemainingSummary {
  const items: { category: string | null | undefined; available: boolean }[] = []
  for (const seat of seats) {
    if (!isSeatSellable(seat) || isSwappableSeat(seat)) continue
    const state = states[stateStorageKey(seat.id, ALL_DAY)]
    items.push({
      category: seat.category,
      available: !state || state.status === 'available',
    })
  }
  return summarize(items)
}

/** 入れ替え席だけを、指定した区分で数える */
export function remainingForSegment(
  seats: Seat[],
  states: Record<string, SeatState>,
  segment: string,
): RemainingSummary {
  const allocation: AllocationContext = segmentId(segment)
  const items: { category: string | null | undefined; available: boolean }[] = []
  for (const seat of seats) {
    if (!isSeatSellable(seat) || !isSwappableSeat(seat)) continue
    const state = states[stateStorageKey(seat.id, allocation)]
    items.push({
      category: seat.category,
      available: !state || state.status === 'available',
    })
  }
  return summarize(items)
}
