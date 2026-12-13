import { initialAllocationsForSeat, stateStorageKey } from './allocation'
import { seatCategoryLabel } from './seatCategorySummary'
import { isSeatSellable } from './seatStatus'
import type { Seat, SeatState, SeatWithState } from '../types'

/** 前売り表は今の男女表示に関係なく、女子・男子・1階を合わせる。1階は終日なので1回だけ。 */
export function presoldSeatsForEvent(
  seats: Seat[],
  states: Record<string, SeatState>,
  eventSlug: string,
): SeatWithState[] {
  const out: SeatWithState[] = []
  for (const seat of seats) {
    if (!isSeatSellable(seat)) continue
    for (const allocation of initialAllocationsForSeat(eventSlug, seat.zone)) {
      const state = states[stateStorageKey(seat.id, allocation)]
      if (!state || state.status !== 'presold') continue
      out.push({
        ...seat,
        sellable: true,
        effectiveAllocation: allocation,
        state,
      })
    }
  }
  return out.sort((a, b) => {
    const ca = seatCategoryLabel(a.category)
    const cb = seatCategoryLabel(b.category)
    if (ca !== cb) return ca.localeCompare(cb, 'ja')
    return a.label.localeCompare(b.label, 'ja')
  })
}
