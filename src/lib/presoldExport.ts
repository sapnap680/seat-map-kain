import { initialAllocationsForSeat, stateStorageKey } from './allocation'
import { seatCategoryLabel } from './seatCategorySummary'
import { isSeatSellable } from './seatStatus'
import type { Seat, SeatState, SeatWithState } from '../types'

/** 前売り表は今の表示区分に関係なく全区分を合わせる。1階は終日なので1回だけ。 */
export function presoldSeatsForEvent(
  seats: Seat[],
  states: Record<string, SeatState>,
  segments: string[],
): SeatWithState[] {
  const out: SeatWithState[] = []
  for (const seat of seats) {
    if (!isSeatSellable(seat)) continue
    for (const allocation of initialAllocationsForSeat(seat, segments)) {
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
