import { useEffect, useMemo, useState } from 'react'
import { GenderViewToggle } from './components/GenderViewToggle'
import { PresoldImportModal } from './components/PresoldImportModal'
import { RemainingSeatsModal } from './components/RemainingSeatsModal'
import { StaffDaySalesModal } from './components/StaffDaySalesModal'
import { OtaStaffSeatChoiceModal } from './components/OtaStaffSeatChoiceModal'
import { OtaSeatViewModal } from './components/OtaSeatViewModal'
import { SeatDetailModal } from './components/SeatDetailModal'
import { SeatMap } from './components/SeatMap'
import { useAuth } from './hooks/useAuth'
import { useEvents, useSeatMap } from './hooks/useEventData'
import { eventHasGenderSwap, eventTabLabel } from './lib/allocation'
import { otaBlockForSeatOrDefault } from './lib/otaBlockMap'
import { eventHasOtaSeatView } from './lib/otaSeatView'
import { saveDemoState } from './lib/demoStates'
import { isFirebaseConfigured } from './lib/firebase'
import type { PresoldImportPreview } from './lib/presoldCsv'
import { clearSold, importPresoldEntries, type SoldClearScope } from './lib/seatStatusDoc'
import { appendDaySale } from './lib/daySaleLog'
import { useDaySales } from './hooks/useDaySales'
import { isSeatSellable } from './lib/seatStatus'
import type { GenderView, SeatWithState } from './types'

const HIDDEN_EVENT_SLUGS = new Set(['2025-12-12'])

function App() {
  const { events, loading: eventsLoading } = useEvents()
  const visibleEvents = useMemo(
    () => events.filter((ev) => !HIDDEN_EVENT_SLUGS.has(ev.slug)),
    [events],
  )
  const [activeSlug, setActiveSlug] = useState<string | null>(null)
  const activeEvent = useMemo(() => {
    if (!visibleEvents.length) return null
    const slug = activeSlug ?? visibleEvents[0].slug
    return visibleEvents.find((e) => e.slug === slug) ?? visibleEvents[0]
  }, [visibleEvents, activeSlug])

  const { isStaff, loading: authLoading } = useAuth()
  const [genderView, setGenderView] = useState<GenderView>('women')
  const swapActive = activeEvent
    ? eventHasGenderSwap(activeEvent.slug)
    : false

  useEffect(() => {
    setGenderView('women')
  }, [activeEvent?.slug])

  const {
    seats,
    seatsWithState,
    states,
    loading: seatsLoading,
    upsertSeatState,
    clearSeatState,
  } = useSeatMap(activeEvent?.id ?? null, activeEvent?.slug ?? null, genderView)

  const [selectedSeat, setSelectedSeat] = useState<SeatWithState | null>(null)
  const [otaStaffChoiceSeat, setOtaStaffChoiceSeat] =
    useState<SeatWithState | null>(null)
  const [daySoldBusy, setDaySoldBusy] = useState(false)
  const [resetBusy, setResetBusy] = useState(false)
  const [resetAllBusy, setResetAllBusy] = useState(false)
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false)
  const [daySalesOpen, setDaySalesOpen] = useState(false)
  const [remainingOpen, setRemainingOpen] = useState(false)
  const [presoldImportOpen, setPresoldImportOpen] = useState(false)
  const { records: daySaleRecords, count: daySaleLogCount } = useDaySales(
    activeEvent?.slug,
  )
  const [otaViewBlock, setOtaViewBlock] = useState<string | null>(null)

  const showOtaSeatView = eventHasOtaSeatView(activeEvent)

  const stats = useMemo(() => {
    let available = 0
    let daySold = 0
    let preSold = 0
    for (const s of seatsWithState) {
      if (!isSeatSellable(s)) continue
      if (s.state.status === 'available') available++
      else if (s.state.status === 'daysold') daySold++
      else if (s.state.status === 'presold') preSold++
    }
    const total = seatsWithState.filter((s) => isSeatSellable(s)).length
    return { available, daySold, preSold, sold: daySold + preSold, total }
  }, [seatsWithState])

  const handleSeatClick = (seat: SeatWithState) => {
    if (
      showOtaSeatView &&
      isStaff &&
      isSeatSellable(seat) &&
      activeEvent?.slug
    ) {
      setOtaStaffChoiceSeat(seat)
      return
    }
    setSelectedSeat(seat)
  }

  const handleMarkDaySold = async (seat: SeatWithState) => {
    setDaySoldBusy(true)
    await handleSaveSeat(seat.id, seat.effectiveAllocation, 'daysold', null)
    setDaySoldBusy(false)
    setOtaStaffChoiceSeat(null)
  }

  const handleResetSold = async (scope: SoldClearScope) => {
    if (!activeEvent || resetAllBusy) return
    setResetAllBusy(true)
    try {
      await clearSold(activeEvent.slug, scope)
      setResetConfirmOpen(false)
    } catch (error) {
      alert(
        'リセットに失敗しました: ' +
          (error instanceof Error ? error.message : String(error)),
      )
    } finally {
      setResetAllBusy(false)
    }
  }

  const handleResetAvailable = async (
    seatId: string,
    allocation: SeatWithState['effectiveAllocation'],
  ) => {
    const { error } = await clearSeatState(seatId, allocation)
    if (error) alert('案内可に戻せませんでした: ' + error.message)
  }

  const openOta3dForSeat = (seat: SeatWithState) => {
    setSelectedSeat(null)
    setOtaStaffChoiceSeat(null)
    setOtaViewBlock(otaBlockForSeatOrDefault(seat))
  }

  const handleSaveSeat = async (
    seatId: string,
    allocation: SeatWithState['effectiveAllocation'],
    status: Parameters<typeof upsertSeatState>[2],
    note: string | null,
  ) => {
    const seat = seatsWithState.find(
      (s) => s.id === seatId && s.effectiveAllocation === allocation,
    )
    const wasDaySold = seat?.state.status === 'daysold'
    const { error } = await upsertSeatState(seatId, allocation, status, note)
    if (error) {
      alert('保存に失敗しました: ' + error.message)
      return
    }
    if (
      status === 'daysold' &&
      !wasDaySold &&
      seat &&
      activeEvent?.slug
    ) {
      const { error: logError } = await appendDaySale({
        event_slug: activeEvent.slug,
        seat_id: seatId,
        label: seat.label,
        category: seat.category ?? null,
        zone: seat.zone,
        allocation,
        note,
      })
      if (logError) {
        alert(
          '席は当日券にしましたが、集計ログの保存に失敗しました: ' +
            logError.message,
        )
      }
    }
  }

  return (
    <div className="flex flex-col bg-slate-100">
      <header className="border-b border-slate-200 bg-white shadow-sm">
        <div className="mx-auto max-w-6xl px-3 py-2.5">
          <h1 className="max-w-xl text-[11px] font-semibold leading-snug text-slate-800 sm:text-xs">
            第78回全日本大学バスケットボール選手権大会
            <span className="font-normal text-slate-500"> 会場席状況</span>
          </h1>

          <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2">
            <div
              className="inline-flex rounded-lg bg-slate-100 p-0.5"
              role="tablist"
              aria-label="会場"
            >
              {visibleEvents.map((ev) => (
                <button
                  key={ev.id}
                  type="button"
                  role="tab"
                  aria-selected={activeEvent?.id === ev.id}
                  onClick={() => setActiveSlug(ev.slug)}
                  className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                    activeEvent?.id === ev.id
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {eventTabLabel(ev)}
                </button>
              ))}
            </div>
            {swapActive && (
              <div className="ml-auto flex flex-col items-end gap-0.5">
                <GenderViewToggle value={genderView} onChange={setGenderView} />
                <p className="text-right text-sm font-bold text-slate-900 underline decoration-2 underline-offset-4">
                  コートサイド・エンド・スペシャルシートは男女で入れ替え
                </p>
              </div>
            )}
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <div className="ml-auto flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setRemainingOpen(true)}
                className="rounded-md bg-slate-100 px-2 py-0.5 tabular-nums hover:bg-slate-200"
              >
                案内可 {stats.available}
              </button>
              <span className="rounded-md bg-slate-100 px-2 py-0.5 tabular-nums">
                当日券 {stats.daySold}
              </span>
              <span className="rounded-md bg-slate-100 px-2 py-0.5 tabular-nums">
                前売 {stats.preSold}
              </span>
              <span className="rounded-md bg-slate-100 px-2 py-0.5 tabular-nums">
                全 {stats.total}
              </span>
              <button
                type="button"
                onClick={() => setDaySalesOpen(true)}
                className="rounded-md border border-slate-200 bg-white px-2 py-0.5 font-medium text-slate-700 hover:bg-slate-50"
              >
                集計 {daySaleLogCount}
              </button>
              <button
                type="button"
                onClick={() => setPresoldImportOpen(true)}
                disabled={!activeEvent}
                className="rounded-md border border-slate-200 bg-white px-2 py-0.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                CSV取込
              </button>
              <button
                type="button"
                onClick={() => setResetConfirmOpen(true)}
                disabled={resetAllBusy || !activeEvent}
                className="rounded-md bg-red-600 px-2 py-0.5 font-medium text-white hover:bg-red-700 disabled:opacity-40"
              >
                {resetAllBusy ? 'リセット中…' : 'リセット'}
              </button>
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl p-3">
        {eventsLoading || seatsLoading || authLoading ? (
          <p className="py-12 text-center text-slate-500">読み込み中…</p>
        ) : activeEvent ? (
          <SeatMap
            event={activeEvent}
            seats={seatsWithState}
            isStaff={isStaff}
            onSeatClick={handleSeatClick}
            onOtaBlockPick={undefined}
          />
        ) : (
          <p className="py-12 text-center text-slate-500">
            試合データがありません。Supabase の events テーブルを確認してください。
          </p>
        )}
      </main>

      <OtaStaffSeatChoiceModal
        seat={otaStaffChoiceSeat}
        eventSlug={activeEvent?.slug ?? ''}
        busy={daySoldBusy}
        onClose={() => setOtaStaffChoiceSeat(null)}
        onMarkDaySold={() => {
          if (otaStaffChoiceSeat) void handleMarkDaySold(otaStaffChoiceSeat)
        }}
        onResetAvailable={() => {
          if (!otaStaffChoiceSeat) return
          setResetBusy(true)
          void handleResetAvailable(
            otaStaffChoiceSeat.id,
            otaStaffChoiceSeat.effectiveAllocation,
          ).finally(() => {
            setResetBusy(false)
            setOtaStaffChoiceSeat(null)
          })
        }}
        resetBusy={resetBusy}
        onOpen3d={() => {
          if (otaStaffChoiceSeat) openOta3dForSeat(otaStaffChoiceSeat)
        }}
      />

      <SeatDetailModal
        seat={selectedSeat}
        eventSlug={activeEvent?.slug ?? ''}
        genderView={genderView}
        onClose={() => setSelectedSeat(null)}
        isStaff={isStaff}
        onSave={handleSaveSeat}
        onResetAvailable={handleResetAvailable}
        onPreview3d={
          showOtaSeatView && selectedSeat
            ? () => openOta3dForSeat(selectedSeat)
            : undefined
        }
      />

      <OtaSeatViewModal
        block={otaViewBlock}
        onClose={() => setOtaViewBlock(null)}
      />

      {resetConfirmOpen && activeEvent && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-4">
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="reset-all-title"
            className="w-full max-w-sm rounded-xl bg-white p-5 shadow-xl"
          >
            <h2 id="reset-all-title" className="text-lg font-bold text-slate-900">
              リセットしますか？
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-700">
              この操作は取り消せません
            </p>
            <div className="mt-4 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => void handleResetSold('presold')}
                disabled={resetAllBusy}
                className="rounded-lg bg-red-600 py-2.5 text-sm font-medium text-white disabled:opacity-40"
              >
                {resetAllBusy ? 'リセット中…' : '前売りだけ消す'}
              </button>
              <button
                type="button"
                onClick={() => void handleResetSold('daysold')}
                disabled={resetAllBusy}
                className="rounded-lg bg-red-600 py-2.5 text-sm font-medium text-white disabled:opacity-40"
              >
                {resetAllBusy ? 'リセット中…' : '当日だけ消す'}
              </button>
              <button
                type="button"
                onClick={() => void handleResetSold('all')}
                disabled={resetAllBusy}
                className="rounded-lg bg-red-600 py-2.5 text-sm font-medium text-white disabled:opacity-40"
              >
                {resetAllBusy ? 'リセット中…' : '前売りと当日を消す'}
              </button>
              <button
                type="button"
                onClick={() => setResetConfirmOpen(false)}
                disabled={resetAllBusy}
                className="rounded-lg border border-slate-200 bg-white py-2.5 text-sm font-medium text-slate-700"
              >
                やめる
              </button>
            </div>
          </div>
        </div>
      )}

      <RemainingSeatsModal
        open={remainingOpen}
        onClose={() => setRemainingOpen(false)}
        eventSlug={activeEvent?.slug ?? ''}
        eventTitle={activeEvent ? eventTabLabel(activeEvent) : ''}
        genderView={genderView}
        seats={seats}
        seatsWithState={seatsWithState}
        states={states}
      />

      <PresoldImportModal
        open={presoldImportOpen}
        onClose={() => setPresoldImportOpen(false)}
        eventSlug={activeEvent?.slug ?? ''}
        eventTitle={activeEvent ? eventTabLabel(activeEvent) : ''}
        seats={seats}
        states={states}
        onImport={async (preview: PresoldImportPreview) => {
          if (!activeEvent) return
          if (!isFirebaseConfigured) {
            for (const target of preview.targets) {
              saveDemoState({
                seat_id: target.seat.id,
                allocation: target.allocation,
                status: 'presold',
                note: null,
                updated_at: new Date().toISOString(),
              })
            }
            return
          }
          await importPresoldEntries(
            activeEvent.slug,
            preview.targets.map((target) => ({
              key: target.key,
              label: target.seat.label,
              category: target.seat.category ?? null,
              zone: target.seat.zone,
            })),
          )
        }}
      />

      <StaffDaySalesModal
        open={daySalesOpen}
        onClose={() => setDaySalesOpen(false)}
        events={visibleEvents}
        activeSlug={activeEvent?.slug ?? ''}
        seats={seats}
        states={states}
        dayRecords={daySaleRecords}
      />
    </div>
  )
}

export default App
