import type { Seat, SeatZone, VenueEvent } from '../types'

export type SeatCatalogFile = {
  slug: string
  map_width: number
  map_height: number
  seat_count: number
  /** 席ラベル変更時に変わる — ブラウザキャッシュ回避用 */
  catalog_revision?: string
  seats: Omit<Seat, 'event_id'>[]
}

const cache = new Map<string, SeatCatalogFile>()

export async function loadSeatCatalog(slug: string): Promise<SeatCatalogFile | null> {
  try {
    const res = await fetch(`/seats/${slug}.json`, { cache: 'no-store' })
    if (!res.ok) return null
    const data = (await res.json()) as SeatCatalogFile
    const rev = data.catalog_revision ?? String(data.seat_count)
    const cached = cache.get(slug)
    if (cached?.catalog_revision === rev) return cached
    cache.set(slug, data)
    return data
  } catch {
    return null
  }
}

export function applyCatalogToEvent(
  event: VenueEvent,
  catalog: SeatCatalogFile,
): VenueEvent {
  return {
    ...event,
    map_width: catalog.map_width,
    map_height: catalog.map_height,
  }
}

export function catalogSeatsForEvent(
  eventId: string,
  catalog: SeatCatalogFile,
): Seat[] {
  return catalog.seats.map((s) => ({
    ...s,
    event_id: eventId,
    zone: (s.zone ?? 'floor1') as SeatZone,
    sellable:
      s.sellable ??
      (s.zone !== 'floor2' && s.zone !== 'team_ticket'),
  }))
}

const LAYOUT_KEY = 'seat-map-layout-overrides'
const OTA_EVENT_IDS = new Set(['evt-12-13', 'evt-12-12'])

type LayoutOverrides = Record<string, Pick<Seat, 'x' | 'y' | 'w' | 'h'>>

export function loadLayoutOverrides(): LayoutOverrides {
  try {
    const raw = localStorage.getItem(LAYOUT_KEY)
    if (raw) return JSON.parse(raw) as LayoutOverrides
  } catch {
    /* ignore */
  }
  return {}
}

export function saveLayoutOverride(
  seatId: string,
  geom: Pick<Seat, 'x' | 'y' | 'w' | 'h'>,
) {
  const all = loadLayoutOverrides()
  all[seatId] = geom
  localStorage.setItem(LAYOUT_KEY, JSON.stringify(all))
  window.dispatchEvent(new CustomEvent('seat-map-layout-changed'))
}

export function mergeLayoutOverrides(seats: Seat[]): Seat[] {
  const overrides = loadLayoutOverrides()
  return seats.map((s) => {
    // 太田の図面を差し替えたあとは、以前保存した枠位置を使わない
    if (OTA_EVENT_IDS.has(s.event_id)) return s
    return {
      ...s,
      ...(overrides[s.id] ?? {}),
    }
  })
}

const MANUAL_KEY = 'seat-map-manual-seats'

export function loadManualSeats(eventId: string): Seat[] {
  try {
    const raw = localStorage.getItem(MANUAL_KEY)
    if (!raw) return []
    const all = JSON.parse(raw) as Record<string, Seat[]>
    return all[eventId] ?? []
  } catch {
    return []
  }
}

export function addManualSeat(seat: Seat) {
  const raw = localStorage.getItem(MANUAL_KEY)
  const all: Record<string, Seat[]> = raw ? JSON.parse(raw) : {}
  const list = all[seat.event_id] ?? []
  list.push(seat)
  all[seat.event_id] = list
  localStorage.setItem(MANUAL_KEY, JSON.stringify(all))
  window.dispatchEvent(new CustomEvent('seat-map-layout-changed'))
}

export async function seatsForEvent(eventId: string, slug: string): Promise<Seat[]> {
  const catalog = await loadSeatCatalog(slug)
  const base = catalog ? catalogSeatsForEvent(eventId, catalog) : []
  const manual = loadManualSeats(eventId)
  return mergeLayoutOverrides([...base, ...manual])
}
