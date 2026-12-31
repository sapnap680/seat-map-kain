import {
  deleteField,
  doc,
  FieldPath,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  Timestamp,
  type Unsubscribe,
} from 'firebase/firestore'
import { parseStateStorageKey } from './allocation'
import { db } from './firebase'
import type { SeatState, SeatStatus, SeatZone } from '../types'

/**
 * 日付ごとに1ドキュメント。中身は売れた席と入れ替え区分。
 * キーは `席ID::all_day` か `席ID::区分ID`。
 * 区分は前売りCSVの「試合」欄から作られ、コートサイド・エンド・スペシャルだけに効く。
 * 1階指定席は常に終日（all_day）ひとつ。
 */
const COLLECTION = 'seatStatus'

export type SoldEntry = {
  status: Extract<SeatStatus, 'presold' | 'daysold' | 'hold'>
  at: string
  note: string | null
  label: string
  category: string | null
  zone: SeatZone
}

type SoldWrite = Omit<SoldEntry, 'at'>

type RawSold = Record<string, Record<string, unknown>>

/** segments が null または [] なら入れ替えなし */
export type SeatStatusSnapshot = {
  sold: Record<string, SoldEntry>
  segments: string[] | null
}

const cache = new Map<string, SeatStatusSnapshot>()
const listeners = new Map<string, Set<(snapshot: SeatStatusSnapshot) => void>>()
const errorHandlers = new Map<string, Set<(error: Error) => void>>()
const unsubs = new Map<string, Unsubscribe>()

function statusDoc(slug: string) {
  if (!db) throw new Error('Firestore が未設定です')
  return doc(db, COLLECTION, slug)
}

function atToIso(value: unknown): string {
  if (value instanceof Timestamp) return value.toDate().toISOString()
  if (typeof value === 'string' && value) return value
  return new Date().toISOString()
}

function parseSold(raw: unknown): Record<string, SoldEntry> {
  if (!raw || typeof raw !== 'object') return {}
  const out: Record<string, SoldEntry> = {}
  for (const [key, value] of Object.entries(raw as RawSold)) {
    if (!value || typeof value !== 'object') continue
    const status = value.status
    if (status !== 'presold' && status !== 'daysold' && status !== 'hold') continue
    const zone = value.zone
    out[key] = {
      status,
      at: atToIso(value.at),
      note: typeof value.note === 'string' ? value.note : null,
      label: typeof value.label === 'string' ? value.label : '',
      category: typeof value.category === 'string' ? value.category : null,
      zone:
        zone === 'floor1' ||
        zone === 'floor2' ||
        zone === 'team_ticket' ||
        zone === 'courtside' ||
        zone === 'end' ||
        zone === 'special'
          ? zone
          : 'floor1',
    }
  }
  return out
}

function parseSegments(raw: unknown): string[] | null {
  if (!Array.isArray(raw)) return null
  return raw
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter(Boolean)
}

function publish(slug: string, snapshot: SeatStatusSnapshot) {
  cache.set(slug, snapshot)
  for (const listener of listeners.get(slug) ?? []) listener(snapshot)
}

export function getCachedSold(slug: string): Record<string, SoldEntry> {
  return cache.get(slug)?.sold ?? {}
}

/** 同じ日付を複数箇所から購読してもリスナーは1本 */
export function subscribeSeatStatus(
  slug: string,
  onSold: (snapshot: SeatStatusSnapshot) => void,
  onError?: (error: Error) => void,
): () => void {
  let set = listeners.get(slug)
  if (!set) {
    set = new Set()
    listeners.set(slug, set)
    const unsub = onSnapshot(
      statusDoc(slug),
      (snap) =>
        publish(slug, {
          sold: parseSold(snap.data()?.sold),
          segments: parseSegments(snap.data()?.segments),
        }),
      (error) => {
        console.error(error)
        for (const handler of errorHandlers.get(slug) ?? []) handler(error)
      },
    )
    unsubs.set(slug, unsub)
  }
  set.add(onSold)
  if (onError) {
    const errors = errorHandlers.get(slug) ?? new Set()
    errors.add(onError)
    errorHandlers.set(slug, errors)
  }
  const cached = cache.get(slug)
  if (cached) onSold(cached)

  return () => {
    set?.delete(onSold)
    if (onError) errorHandlers.get(slug)?.delete(onError)
    if (set && set.size === 0) {
      unsubs.get(slug)?.()
      unsubs.delete(slug)
      listeners.delete(slug)
      errorHandlers.delete(slug)
    }
  }
}

export function soldToSeatStates(
  sold: Record<string, SoldEntry>,
): Record<string, SeatState> {
  const map: Record<string, SeatState> = {}
  for (const [key, entry] of Object.entries(sold)) {
    const parsed = parseStateStorageKey(key)
    map[key] = {
      seat_id: parsed.seatId,
      allocation: parsed.allocation,
      status: entry.status,
      note: entry.note,
      updated_at: entry.at,
    }
  }
  return map
}

function assertKey(key: string) {
  if (key.includes('.')) {
    throw new Error('席キーにピリオドは使えません')
  }
}

export async function writeSoldEntry(
  slug: string,
  key: string,
  entry: SoldWrite,
): Promise<void> {
  assertKey(key)
  if (!db) throw new Error('Firestore が未設定です')
  const ref = statusDoc(slug)
  const stored = {
    status: entry.status,
    at: serverTimestamp(),
    note: entry.note,
    label: entry.label,
    category: entry.category,
    zone: entry.zone,
  }
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref)
    if (!snap.exists()) {
      tx.set(ref, { sold: { [key]: stored } })
      return
    }
    tx.update(ref, new FieldPath('sold', key), stored)
  })
}

export type SoldClearScope = 'all' | 'presold' | 'daysold'

/** その会場の販売済を消す。scope で前売りだけ・当日券だけ・全部を選べる。 */
export async function clearSold(
  slug: string,
  scope: SoldClearScope,
): Promise<void> {
  if (!db) throw new Error('Firestore が未設定です')
  const ref = statusDoc(slug)
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref)
    if (!snap.exists()) {
      tx.set(ref, { sold: {} })
      return
    }
    if (scope === 'all') {
      // 区分を消すと入れ替えなしの状態に戻る。
      tx.update(ref, { sold: {}, segments: deleteField() })
      return
    }
    const raw = snap.data()?.sold
    const next: Record<string, unknown> = {}
    if (raw && typeof raw === 'object') {
      for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
        const status =
          value && typeof value === 'object'
            ? (value as { status?: unknown }).status
            : undefined
        if (status === scope) continue
        next[key] = value
      }
    }
    tx.update(ref, { sold: next })
  })
}

export type PresoldImportEntry = {
  key: string
  label: string
  category: string | null
  zone: SeatZone
}

/**
 * 前売りCSVの席をまとめて販売済にする。当日券・押さえはそのまま残す。
 * segments を渡すと、その会場の入れ替え区分も一緒に書き換える。
 */
export async function importPresoldEntries(
  slug: string,
  entries: PresoldImportEntry[],
  segments?: string[],
): Promise<{ imported: number; skipped: number }> {
  if (!db) throw new Error('Firestore が未設定です')
  if (entries.length === 0 && !segments) return { imported: 0, skipped: 0 }
  for (const entry of entries) assertKey(entry.key)
  const ref = statusDoc(slug)
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(ref)
    const raw = snap.exists() ? snap.data()?.sold : null
    const sold: Record<string, unknown> =
      raw && typeof raw === 'object' ? { ...(raw as Record<string, unknown>) } : {}
    let imported = 0
    let skipped = 0
    for (const entry of entries) {
      const current = sold[entry.key]
      const status =
        current && typeof current === 'object'
          ? (current as { status?: unknown }).status
          : undefined
      if (status === 'presold' || status === 'daysold' || status === 'hold') {
        skipped++
        continue
      }
      sold[entry.key] = {
        status: 'presold',
        at: serverTimestamp(),
        note: null,
        label: entry.label,
        category: entry.category,
        zone: entry.zone,
      }
      imported++
    }
    const payload = segments ? { sold, segments } : { sold }
    if (!snap.exists()) tx.set(ref, payload)
    else tx.update(ref, payload)
    return { imported, skipped }
  })
}

export async function clearSoldEntry(slug: string, key: string): Promise<void> {
  assertKey(key)
  if (!db) throw new Error('Firestore が未設定です')
  const ref = statusDoc(slug)
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref)
    if (!snap.exists()) return
    tx.update(ref, new FieldPath('sold', key), deleteField())
  })
}
