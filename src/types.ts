export type SeatStatus =
  | 'available'
  | 'presold'
  | 'daysold'
  | 'hold'
  | 'blocked'

/** 1階は終日共通。コートサイド/エンド/スペシャルは入れ替え区分ごとに在庫を分ける */
export type SeatZone =
  | 'floor1'
  | 'floor2'
  | 'team_ticket'
  | 'courtside'
  | 'end'
  | 'special'

export type GenderView = 'men' | 'women'

/**
 * 在庫を分ける単位。'all_day' は入れ替えなしの終日在庫。
 * それ以外は前売りCSVの「試合」欄から作られる入れ替え区分のID。
 */
export type AllocationContext = string

export interface VenueEvent {
  id: string
  slug: string
  title: string
  /** 表示は PDF 原稿を優先（色再現） */
  pdf_path: string
  /** PNG フォールバック（任意） */
  background_path?: string
  map_width: number
  map_height: number
}

export interface Seat {
  id: string
  event_id: string
  label: string
  section: string | null
  /** 3D会場図と同じ券種名（大田プレミアム席など） */
  category?: string
  zone: SeatZone
  /** false = 2階・チーム席など販売対象外 */
  sellable?: boolean
  x: number
  y: number
  w: number
  h: number
}

export interface SeatState {
  seat_id: string
  allocation: AllocationContext
  status: SeatStatus
  note: string | null
  updated_at: string
}

export interface SeatWithState extends Seat {
  state: SeatState
  /** 現在の入れ替え区分で有効な allocation */
  effectiveAllocation: AllocationContext
}
