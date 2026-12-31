import { useEffect, useMemo, useState } from 'react'
import { downloadCsvBlob } from '../lib/daySaleLog'
import { seatCategoryLabel } from '../lib/seatCategorySummary'
import {
  hasSwappableSeats,
  presoldTemplateCsv,
  previewPresoldCsv,
  readCsvFile,
  type PresoldImportPreview,
} from '../lib/presoldCsv'
import type { Seat, SeatState } from '../types'
import { ModalCloseButton } from './ModalCloseButton'

type Props = {
  open: boolean
  onClose: () => void
  eventSlug: string
  eventTitle: string
  seats: Seat[]
  states: Record<string, SeatState>
  segments: string[]
  onImport: (preview: PresoldImportPreview) => Promise<void>
}

export function PresoldImportModal({
  open,
  onClose,
  eventSlug,
  eventTitle,
  seats,
  states,
  segments,
  onImport,
}: Props) {
  const [files, setFiles] = useState<{ name: string; text: string }[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [swapCount, setSwapCount] = useState(segments.length)
  const canSwap = hasSwappableSeats(seats)

  const preview = useMemo(() => {
    if (!files.length) return null
    return previewPresoldCsv({ eventSlug, files, seats, states })
  }, [eventSlug, files, seats, states])

  useEffect(() => {
    if (open) setSwapCount(segments.length)
  }, [open, segments.length])

  if (!open) return null

  const byCategory = new Map<string, number>()
  for (const target of preview?.targets ?? []) {
    const category = seatCategoryLabel(target.seat.category)
    byCategory.set(category, (byCategory.get(category) ?? 0) + 1)
  }

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/40 p-4 sm:items-center">
      <div className="flex max-h-[85vh] w-full max-w-lg flex-col rounded-xl bg-white shadow-xl">
        <div className="flex items-start justify-between gap-2 border-b border-slate-100 p-5">
          <div>
            <h2 className="text-lg font-bold text-slate-800">前売りCSVを読み込む</h2>
            <p className="mt-1 text-sm text-slate-600">{eventTitle}</p>
          </div>
          <ModalCloseButton
            onClose={() => {
              setFiles([])
              setError(null)
              onClose()
            }}
          />
        </div>
        <div className="space-y-4 overflow-auto p-5">
          <div className="space-y-2 text-sm text-slate-700">
            <p>この会場の席一覧をダウンロードし、売れた席の前売り欄に 1 を入れてください。</p>
            {canSwap ? (
              <label className="flex flex-wrap items-center gap-2">
                コートサイド・エンド・スペシャルを入れ替える回数
                <input
                  type="number"
                  min={0}
                  max={12}
                  value={swapCount}
                  onChange={(event) =>
                    setSwapCount(Math.max(0, Math.min(12, Number(event.target.value) || 0)))
                  }
                  className="w-16 rounded-md border border-slate-300 px-2 py-1 text-sm"
                />
              </label>
            ) : null}
            {canSwap && swapCount > 0 ? (
              <p>
                入れ替え席は区分ごとに行が分かれます。試合欄の名前はそのまま画面の切替に出るので、
                好きな名前に書き換えてかまいません。
              </p>
            ) : null}
            {eventSlug === '2025-12-11' ? (
              <p>同じ席名が上下にあるので、側の 上 か 下 を消さないでください。</p>
            ) : null}
            <button
              type="button"
              onClick={() =>
                downloadCsvBlob(
                  presoldTemplateCsv(eventSlug, seats, canSwap ? swapCount : 0),
                  `presold-${eventSlug}.csv`,
                )
              }
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              席一覧CSVをダウンロード
            </button>
          </div>

          <label className="block text-sm text-slate-700">
            記入したCSVを選んでください。
            <input
              type="file"
              accept=".csv,text/csv"
              multiple
              className="mt-2 block w-full text-sm"
              onChange={(event) => {
                const list = [...(event.target.files ?? [])]
                setError(null)
                void Promise.all(
                  list.map(async (file) => ({
                    name: file.name,
                    text: await readCsvFile(file),
                  })),
                )
                  .then(setFiles)
                  .catch((err: unknown) => {
                    setError(err instanceof Error ? err.message : String(err))
                  })
              }}
            />
          </label>

          {error && <p className="text-sm text-red-700">{error}</p>}

          {preview && (
            <div className="space-y-3 text-sm text-slate-700">
              <p>読み込む席 {preview.targets.length} 席</p>
              <p>
                {preview.segments.length
                  ? `入れ替え ${preview.segments.length} 回（${preview.segments.join('・')}）`
                  : '入れ替えなし'}
              </p>
              {preview.alreadyPresold > 0 && <p>すでに前売り {preview.alreadyPresold} 席</p>}
              {preview.blockedByDaySale > 0 && (
                <p>当日券のためそのまま {preview.blockedByDaySale} 席</p>
              )}
              {preview.skippedSecondFloor > 0 && (
                <p>2階自由席は席ごとの対象外 {preview.skippedSecondFloor} 席</p>
              )}
              {preview.dateMismatch && (
                <p className="font-medium text-red-700">{preview.dateMismatch}</p>
              )}
              {byCategory.size > 0 && (
                <ul className="rounded-lg border border-slate-200 p-3">
                  {[...byCategory.entries()].map(([category, count]) => (
                    <li key={category} className="flex justify-between gap-3">
                      <span>{category}</span>
                      <span className="tabular-nums">{count}</span>
                    </li>
                  ))}
                </ul>
              )}
              {preview.unmatched.length > 0 && (
                <div>
                  <p className="font-medium text-amber-800">
                    席が見つからない行 {preview.unmatched.length}
                  </p>
                  <ul className="mt-1 max-h-32 overflow-auto text-xs text-slate-600">
                    {preview.unmatched.slice(0, 40).map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
        <div className="border-t border-slate-100 p-4">
          <button
            type="button"
            disabled={
              busy ||
              !preview ||
              (preview.targets.length === 0 && !preview.segmentsDefined) ||
              Boolean(preview.dateMismatch)
            }
            onClick={() => {
              if (!preview) return
              setBusy(true)
              setError(null)
              void onImport(preview)
                .then(() => {
                  setFiles([])
                  onClose()
                })
                .catch((err: unknown) => {
                  setError(err instanceof Error ? err.message : String(err))
                })
                .finally(() => setBusy(false))
            }}
            className="w-full rounded-lg bg-blue-600 py-2.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-40"
          >
            {busy ? '取り込み中…' : '前売りとして入れる'}
          </button>
        </div>
      </div>
    </div>
  )
}
