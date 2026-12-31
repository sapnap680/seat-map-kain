import {
  remainingAllDay,
  remainingForCurrentView,
  remainingForSegment,
  type RemainingSummary,
} from '../lib/remainingSummary'
import type { Seat, SeatState, SeatWithState } from '../types'
import { ModalCloseButton } from './ModalCloseButton'

type Props = {
  open: boolean
  onClose: () => void
  eventTitle: string
  activeSegmentName: string | null
  segments: string[]
  seats: Seat[]
  seatsWithState: SeatWithState[]
  states: Record<string, SeatState>
}

function RemainingTable({ summary }: { summary: RemainingSummary }) {
  return (
    <div className="overflow-hidden rounded-lg border border-slate-200 text-sm">
      <table className="w-full text-left">
        <thead className="bg-slate-100 text-xs text-slate-600">
          <tr>
            <th className="p-2 font-medium">席種</th>
            <th className="p-2 text-right font-medium">残り</th>
            <th className="p-2 text-right font-medium">販売可</th>
          </tr>
        </thead>
        <tbody>
          {summary.rows.map((row) => (
            <tr key={row.category} className="border-t border-slate-100">
              <td className="p-2 text-slate-800">{row.category}</td>
              <td className="p-2 text-right tabular-nums font-medium">{row.remaining}</td>
              <td className="p-2 text-right tabular-nums text-slate-600">{row.capacity}</td>
            </tr>
          ))}
        </tbody>
        <tfoot className="border-t-2 border-slate-200 bg-slate-50 font-semibold">
          <tr>
            <td className="p-2">合計</td>
            <td className="p-2 text-right tabular-nums">{summary.remaining}</td>
            <td className="p-2 text-right tabular-nums">{summary.capacity}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  )
}

export function RemainingSeatsModal({
  open,
  onClose,
  eventTitle,
  activeSegmentName,
  segments,
  seats,
  seatsWithState,
  states,
}: Props) {
  if (!open) return null
  const current = remainingForCurrentView(seatsWithState)
  const allDay = segments.length ? remainingAllDay(seats, states) : null

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/40 p-4 sm:items-center">
      <div className="flex max-h-[85vh] w-full max-w-lg flex-col rounded-xl bg-white shadow-xl">
        <div className="flex items-start justify-between gap-2 border-b border-slate-100 p-5">
          <div>
            <h2 className="text-lg font-bold text-slate-800">案内できる席</h2>
            <p className="mt-1 text-sm text-slate-600">
              {eventTitle}
              {activeSegmentName ? `・${activeSegmentName}表示` : ''}
            </p>
          </div>
          <ModalCloseButton onClose={onClose} />
        </div>
        <div className="space-y-5 overflow-auto p-5">
          <RemainingTable summary={current} />
          {segments.length > 0 && (
            <div className="space-y-3 border-t border-slate-100 pt-4">
              <h3 className="text-sm font-bold text-slate-800">入れ替えで分かれる席</h3>
              {segments.map((segment) => {
                const summary = remainingForSegment(seats, states, segment)
                return (
                  <div key={segment} className="space-y-2">
                    <p className="text-sm text-slate-600">
                      {segment}の残り {summary.remaining} 席
                    </p>
                    <RemainingTable summary={summary} />
                  </div>
                )
              })}
              {allDay && allDay.capacity > 0 && (
                <div className="space-y-2">
                  <p className="text-sm text-slate-600">
                    入れ替えなしの残り {allDay.remaining} 席
                  </p>
                  <RemainingTable summary={allDay} />
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
