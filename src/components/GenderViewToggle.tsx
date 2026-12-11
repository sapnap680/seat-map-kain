import { GENDER_VIEW_LABELS } from '../lib/allocation'
import type { GenderView } from '../types'

type Props = {
  value: GenderView
  onChange: (v: GenderView) => void
}

const BUTTON_CLASS: Record<GenderView, string> = {
  women: 'bg-rose-600 text-white shadow-sm',
  men: 'bg-blue-700 text-white shadow-sm',
}

export function GenderViewToggle({ value, onChange }: Props) {
  return (
    <div
      className="inline-flex rounded-xl bg-slate-100 p-1"
      role="group"
      aria-label="男子女子の表示切替"
    >
      {(['women', 'men'] as const).map((g) => {
        const selected = value === g
        return (
          <button
            key={g}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(g)}
            className={`min-w-20 rounded-lg px-5 py-2.5 text-lg font-black tracking-wide ${
              selected ? BUTTON_CLASS[g] : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            {GENDER_VIEW_LABELS[g]}
          </button>
        )
      })}
    </div>
  )
}
