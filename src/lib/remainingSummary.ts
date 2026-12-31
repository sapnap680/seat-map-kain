import {
  eventHasGenderSwap,
  isSwappableZone,
  stateStorageKey,
} from './allocation'
import { groupBySeatCategory, seatCategoryLabel } from './seatCategorySummary'
import { isSeatSellable } from './seatStatus'
import type { AllocationContext, GenderView, Seat, SeatState, SeatWithState } from '../types'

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

export function remainingForAllocation(
  eventSlug: string,
  seats: Seat[],
  states: Record<string, SeatState>,
  allocation: AllocationContext,
): RemainingSummary {
  const items: { category: string | null | undefined; available: boolean }[] = []
  for (const seat of seats) {
    if (!isSeatSellable(seat)) continue
    if (eventHasGenderSwap(eventSlug)) {
      if (allocation === 'all_day') {
        if (isSwappableZone(seat.zone)) continue
      } else if (!isSwappableZone(seat.zone)) {
        continue
      }
    } else if (allocation !== 'all_day') {
      continue
    }
    const state = states[stateStorageKey(seat.id, allocation === 'all_day' ? 'all_day' : allocation)]
    items.push({
      category: seat.category,
      available: !state || state.status === 'available',
    })
  }
  return summarize(items)
}

export function genderViewLabel(view: GenderView): string {
  return view === 'women' ? '女子' : '男子'
}
