import type {
  AllocationContext,
  Seat,
  SeatZone,
  VenueEvent,
} from '../types'

export const ALL_DAY: AllocationContext = 'all_day'

/** 入れ替えが起きうる会場（コートサイド・エンド・スペシャルがある） */
export const SWAPPABLE_EVENT_SLUGS = ['2025-12-12', '2025-12-13', 'yoyogi'] as const

/** 既存データのキーを壊さないための読み替え */
const LEGACY_SEGMENT_IDS: Record<string, string> = {
  女子: 'women',
  女: 'women',
  男子: 'men',
  男: 'men',
}

export function eventCanSwap(eventSlug: string): boolean {
  return (SWAPPABLE_EVENT_SLUGS as readonly string[]).includes(eventSlug)
}

export function isSwappableZone(zone: SeatZone): boolean {
  return zone === 'courtside' || zone === 'end' || zone === 'special'
}

/** 代々木はコートサイド・エンドも zone が floor1 なので券種名でも見る。 */
export function isSwappableSeat(seat: Pick<Seat, 'zone' | 'category' | 'section'>): boolean {
  if (isSwappableZone(seat.zone)) return true
  const text = `${seat.category ?? ''}${seat.section ?? ''}`
  return (
    text.includes('コートサイド') ||
    text.includes('コートエンド') ||
    text.includes('スペシャル')
  )
}

/** 区分名から在庫キーを作る。CSVに書かれた名前をそのまま使う。 */
export function segmentId(name: string): string {
  const trimmed = name.normalize('NFKC').trim()
  return LEGACY_SEGMENT_IDS[trimmed] ?? trimmed
}

/** 在庫キーに使えない文字を弾く（Firestore のフィールド名と席キーの区切り） */
export function isValidSegmentName(name: string): boolean {
  const trimmed = name.trim()
  if (!trimmed) return false
  if (trimmed === ALL_DAY) return false
  return !/[.:/[\]*`]/.test(trimmed)
}

export function segmentName(segments: string[], allocation: AllocationContext): string | null {
  return segments.find((name) => segmentId(name) === allocation) ?? null
}

/** 表示・編集に使う在庫キー（入れ替え対象外の席は常に終日共通） */
export function resolveAllocation(
  seat: Pick<Seat, 'zone' | 'category' | 'section'>,
  segments: string[],
  activeSegment: AllocationContext | null,
): AllocationContext {
  if (!segments.length || !isSwappableSeat(seat)) return ALL_DAY
  const ids = segments.map(segmentId)
  if (activeSegment && ids.includes(activeSegment)) return activeSegment
  return ids[0]
}

export function stateStorageKey(
  seatId: string,
  allocation: AllocationContext,
): string {
  return `${seatId}::${allocation}`
}

export function parseStateStorageKey(key: string): {
  seatId: string
  allocation: AllocationContext
} {
  const at = key.indexOf('::')
  if (at < 0) return { seatId: key, allocation: ALL_DAY }
  return { seatId: key.slice(0, at), allocation: key.slice(at + 2) || ALL_DAY }
}

export const ZONE_LABELS: Record<SeatZone, string> = {
  floor1: '1階指定席（終日）',
  floor2: '2階自由席',
  team_ticket: 'チーム券席',
  courtside: 'コートサイド',
  end: 'エンド',
  special: 'スペシャル',
}

/** コートに近い列が1列目（旧コートサイドA）、その後ろが2列目（旧コートサイドB） */
export function courtsidePublicName(text: string): string {
  return text
    .replaceAll('コートサイドA', 'コートサイド1列目')
    .replaceAll('コートサイドB', 'コートサイド2列目')
}

/** モーダル・ツールチップ用（1行・短い表記） */
export function seatDisplayTitle(seat: Seat, _eventSlug: string): string {
  if (seat.label && seat.label !== '—') return courtsidePublicName(seat.label)
  return seat.label
}

/** 券種付き（詳細行・在庫表示） */
export function seatDisplayWithCategory(seat: Seat): string | null {
  if (!seat.category || !seat.label || seat.label === '—') return null
  return `${seat.category} ${seat.label}`
}

export function allocationDisplayLabel(
  seat: Seat,
  segments: string[],
  allocation: AllocationContext,
): string {
  const name = segmentName(segments, allocation)
  const withCat = seatDisplayWithCategory(seat)
  if (withCat) {
    if (!name) {
      if (seat.zone === 'floor1' && segments.length) return `${withCat}（終日）`
      return withCat
    }
    return `${name} ${withCat}`
  }

  const zoneLabel = ZONE_LABELS[seat.zone]
  if (!name) {
    if (seat.zone === 'floor1' && segments.length) {
      return `${zoneLabel}（入れ替えなし・終日）`
    }
    return zoneLabel
  }
  return `${name} / ${zoneLabel}`
}

export function initialAllocationsForSeat(
  seat: Pick<Seat, 'zone' | 'category' | 'section'>,
  segments: string[],
): AllocationContext[] {
  if (!segments.length || !isSwappableSeat(seat)) return [ALL_DAY]
  return segments.map(segmentId)
}

/** ヘッダーの会場タブ。日付ではなく会場名。 */
export function eventTabLabel(
  event: Pick<VenueEvent, 'slug' | 'title'>,
): string {
  if (event.slug === '2025-12-11') return '駒オリ'
  if (event.slug === '2025-12-12' || event.slug === '2025-12-13') return '太田'
  if (event.slug === 'yoyogi') return '代々木'
  return event.title.replace(/\s*試合\s*/g, ' ').trim()
}
