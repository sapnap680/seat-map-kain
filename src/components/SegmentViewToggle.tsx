import type { AllocationContext } from '../types'
import { segmentId } from '../lib/allocation'

type Props = {
  segments: string[]
  value: AllocationContext | null
  onChange: (v: AllocationContext) => void
}

function activeClass(): string {
  return 'bg-blue-700 text-white shadow-sm'
}

export function SegmentViewToggle({ segments, value, onChange }: Props) {
  return (
    <div
      className="inline-flex flex-wrap rounded-xl bg-slate-100 p-1"
      role="group"
      aria-label="入れ替え区分の表示切替"
    >
      {segments.map((name) => {
        const id = segmentId(name)
        const selected = value === id
        return (
          <button
            key={name}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(id)}
            className={`min-w-20 rounded-lg px-5 py-2.5 text-lg font-black tracking-wide ${
              selected ? activeClass() : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            {name}
          </button>
        )
      })}
    </div>
  )
}
