import {
  eventHasGenderSwap,
  initialAllocationsForSeat,
  isSwappableZone,
  stateStorageKey,
} from './allocation'
import { isSeatSellable } from './seatStatus'
import type { AllocationContext, Seat, SeatState } from '../types'

export type PresoldTarget = {
  key: string
  seat: Seat
  allocation: AllocationContext
}

export type PresoldImportPreview = {
  targets: PresoldTarget[]
  alreadyPresold: number
  blockedByDaySale: number
  skippedSecondFloor: number
  unmatched: string[]
  detectedDates: string[]
  dateMismatch: string | null
  fileNames: string[]
}

type ParsedSeatRef = {
  labelHint: string
  block: string
  row: number | null
  seatFrom: number | null
  seatTo: number | null
  gender: AllocationContext | null
  secondFloor: boolean
  source: string
}

const DATE_TO_SLUG: Record<string, string> = {
  '12/11': '2025-12-11',
  '12/12': '2025-12-12',
  '12/13': '2025-12-13',
}

function normalizeText(value: string): string {
  return value.normalize('NFKC').replace(/\s+/g, '').trim()
}

function cellText(value: string | undefined): string {
  return (value ?? '').replace(/^\uFEFF/, '').trim()
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  const src = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"'
          i++
        } else {
          quoted = false
        }
      } else {
        cell += ch
      }
      continue
    }
    if (ch === '"') {
      quoted = true
      continue
    }
    if (ch === ',') {
      row.push(cell)
      cell = ''
      continue
    }
    if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++
      row.push(cell)
      if (row.some((item) => item.trim())) rows.push(row)
      row = []
      cell = ''
      continue
    }
    cell += ch
  }
  row.push(cell)
  if (row.some((item) => item.trim())) rows.push(row)
  return rows
}

function decodeCsvBytes(bytes: ArrayBuffer): string {
  const utf8 = new TextDecoder('utf-8', { fatal: false }).decode(bytes)
  const bad = (utf8.match(/\uFFFD/g) ?? []).length
  if (bad === 0) return utf8
  try {
    return new TextDecoder('shift-jis').decode(bytes)
  } catch {
    return utf8
  }
}

function toInt(value: string): number | null {
  const text = normalizeText(value)
  if (!/^\d+$/.test(text)) return null
  return Number(text)
}

function detectDates(text: string): string[] {
  const found = new Set<string>()
  const normalized = text.normalize('NFKC')
  for (const match of normalized.matchAll(/12\s*[/月]\s*(1[123])/g)) {
    found.add(`12/${match[1]}`)
  }
  for (const match of normalized.matchAll(/2026\s*12\s*(1[123])/g)) {
    found.add(`12/${match[1]}`)
  }
  return [...found]
}

function genderFromText(text: string): AllocationContext | null {
  const normalized = normalizeText(text)
  if (normalized.includes('女子')) return 'women'
  if (normalized.includes('男子')) return 'men'
  if (normalized === '女' || normalized === 'women') return 'women'
  if (normalized === '男' || normalized === 'men') return 'men'
  return null
}

function headerIndex(row: string[], names: string[]): number {
  const wanted = names.map(normalizeText)
  return row.findIndex((cell) => wanted.includes(normalizeText(cell)))
}

function expandRange(from: number, to: number): number[] {
  const start = Math.min(from, to)
  const end = Math.max(from, to)
  const out: number[] = []
  for (let n = start; n <= end; n++) out.push(n)
  return out
}

function parseRakutenRows(rows: string[][]): ParsedSeatRef[] {
  const out: ParsedSeatRef[] = []
  let gender: AllocationContext | null = null
  let header: {
    product: number
    block: number
    row: number
    seatFrom: number
    seatTo: number
    count: number
  } | null = null

  for (const row of rows) {
    const performance = row.find((cell) => normalizeText(cell).includes('公演名'))
    if (performance) {
      gender = genderFromText(performance)
      continue
    }
    const productAt = headerIndex(row, ['商品明細名'])
    if (productAt >= 0 && headerIndex(row, ['ブロック']) >= 0) {
      const seatCols = row
        .map((cell, index) => (normalizeText(cell) === '席番' ? index : -1))
        .filter((index) => index >= 0)
      header = {
        product: productAt,
        block: headerIndex(row, ['ブロック']),
        row: headerIndex(row, ['列']),
        seatFrom: seatCols[0] ?? -1,
        seatTo: seatCols[1] ?? seatCols[0] ?? -1,
        count: headerIndex(row, ['席数']),
      }
      continue
    }
    if (!header) continue
    const product = cellText(row[header.product])
    if (!product || normalizeText(product) === '計') continue
    const block = cellText(row[header.block])
    const rowNo = header.row >= 0 ? toInt(cellText(row[header.row])) : null
    const seatFrom = header.seatFrom >= 0 ? toInt(cellText(row[header.seatFrom])) : null
    const seatTo = header.seatTo >= 0 ? toInt(cellText(row[header.seatTo])) : seatFrom
    const count = header.count >= 0 ? toInt(cellText(row[header.count])) : null
    const secondFloor =
      normalizeText(product).includes('2階') || normalizeText(block).includes('2階')
    if (seatFrom == null) {
      if (secondFloor && count != null) {
        out.push({
          labelHint: product,
          block,
          row: rowNo,
          seatFrom: 1,
          seatTo: count,
          gender,
          secondFloor: true,
          source: `${product} ${count}席`,
        })
      }
      continue
    }
    out.push({
      labelHint: product,
      block,
      row: rowNo,
      seatFrom,
      seatTo: seatTo ?? seatFrom,
      gender,
      secondFloor,
      source: [product, block, rowNo ?? '', `${seatFrom}-${seatTo ?? seatFrom}`]
        .filter((part) => part !== '')
        .join(' '),
    })
  }
  return out
}

function parseSimpleRows(rows: string[][]): ParsedSeatRef[] {
  if (!rows.length) return []
  const header = rows[0].map(cellText)
  const labelAt = headerIndex(header, ['席', '座席', '席名', 'label', 'ラベル'])
  const blockAt = headerIndex(header, ['ブロック', 'block', 'section'])
  const rowAt = headerIndex(header, ['列', 'row'])
  const seatAt = headerIndex(header, ['番', '席番', '番号', 'seat'])
  const genderAt = headerIndex(header, ['男女', '性別', '区分'])
  const start = labelAt >= 0 || blockAt >= 0 || seatAt >= 0 ? 1 : 0
  const out: ParsedSeatRef[] = []
  for (const row of rows.slice(start)) {
    const label = labelAt >= 0 ? cellText(row[labelAt]) : cellText(row[0])
    const block = blockAt >= 0 ? cellText(row[blockAt]) : ''
    const rowNo = rowAt >= 0 ? toInt(cellText(row[rowAt])) : null
    const seatNo = seatAt >= 0 ? toInt(cellText(row[seatAt])) : null
    const gender = genderAt >= 0 ? genderFromText(cellText(row[genderAt])) : null
    if (!label && !block && seatNo == null) continue
    out.push({
      labelHint: label,
      block,
      row: rowNo,
      seatFrom: seatNo,
      seatTo: seatNo,
      gender,
      secondFloor: normalizeText(label).includes('2階') || normalizeText(block).includes('2階'),
      source: label || [block, rowNo ?? '', seatNo ?? ''].join(' '),
    })
  }
  return out
}

function looksLikeRakuten(rows: string[][]): boolean {
  return rows.some(
    (row) => headerIndex(row, ['商品明細名']) >= 0 && headerIndex(row, ['ブロック']) >= 0,
  )
}

function blockLetter(block: string): string {
  const normalized = normalizeText(block).replace(/ブロック|席/g, '')
  const match = normalized.match(/[A-Z]/)
  return match ? match[0] : normalized
}

function candidateLabels(
  eventSlug: string,
  ref: ParsedSeatRef,
  seatNo: number,
): string[] {
  const labels = new Set<string>()
  const hint = normalizeText(ref.labelHint)
  const block = normalizeText(ref.block)
  if (hint) labels.add(hint)
  if (ref.seatFrom != null && !block && ref.row == null && hint && /\d/.test(hint)) {
    labels.add(hint)
  }

  if (eventSlug === '2025-12-12' || eventSlug === '2025-12-13') {
    const letter = blockLetter(ref.block || ref.labelHint)
    if (letter && ref.row != null) {
      // 図の列番号は楽天の列番号より3大きい。
      labels.add(`${letter}${ref.row + 3}列${seatNo}番`)
    }
    if (block.includes('コートサイドA') || hint.includes('コートサイド1')) {
      labels.add(`コートサイドA${seatNo}番`)
    }
    if (block.includes('コートサイドB') || hint.includes('コートサイド2')) {
      labels.add(`コートサイドB${seatNo}番`)
    }
    if (block.includes('コートエンド') || hint.includes('コートエンド')) {
      labels.add(`コートエンド${seatNo}番`)
    }
    if (block.includes('スペシャル') || hint.includes('スペシャル')) {
      labels.add(`${seatNo}番`)
    }
  }

  if (eventSlug === 'yoyogi') {
    if (block.includes('コートサイド1') || hint.includes('コートサイド1')) {
      labels.add(`コートサイド1列目${seatNo}番`)
    }
    if (block.includes('コートサイド2') || hint.includes('コートサイド2')) {
      labels.add(`コートサイド2列目${seatNo}番`)
    }
    if (block.includes('コートエンド') || hint.includes('コートエンド')) {
      labels.add(`コートエンド${seatNo}番`)
    }
    const letter = blockLetter(ref.block)
    if (letter && ref.row != null) {
      labels.add(`${letter}${String.fromCharCode(64 + ref.row)}列${seatNo}番`)
    }
  }

  if (eventSlug === '2025-12-11') {
    const letter = blockLetter(ref.block || ref.labelHint)
    if (letter) labels.add(`${letter}列${seatNo}番`)
  }

  return [...labels]
}

function findSeat(
  seats: Seat[],
  labels: string[],
): { seat: Seat | null; ambiguous: boolean } {
  const wanted = new Set(labels.map(normalizeText).filter(Boolean))
  const hits = seats.filter((seat) => wanted.has(normalizeText(seat.label)))
  if (hits.length === 1) return { seat: hits[0], ambiguous: false }
  if (hits.length > 1) {
    const sellable = hits.filter((seat) => isSeatSellable(seat))
    if (sellable.length === 1) return { seat: sellable[0], ambiguous: false }
    if (sellable.length > 1) return { seat: null, ambiguous: true }
  }
  return { seat: null, ambiguous: false }
}

function allocationFor(
  eventSlug: string,
  seat: Seat,
  gender: AllocationContext | null,
): AllocationContext | { error: string } {
  if (!eventHasGenderSwap(eventSlug) || !isSwappableZone(seat.zone)) {
    return initialAllocationsForSeat(eventSlug, seat.zone)[0] ?? 'all_day'
  }
  if (gender === 'men' || gender === 'women') return gender
  return { error: '男女の区別がありません' }
}

export async function readCsvFile(file: File): Promise<string> {
  return decodeCsvBytes(await file.arrayBuffer())
}

export function previewPresoldCsv(args: {
  eventSlug: string
  files: { name: string; text: string }[]
  seats: Seat[]
  states: Record<string, SeatState>
}): PresoldImportPreview {
  const refs: ParsedSeatRef[] = []
  const detected = new Set<string>()
  for (const file of args.files) {
    for (const date of detectDates(`${file.name}\n${file.text}`)) detected.add(date)
    const rows = parseCsv(file.text)
    refs.push(...(looksLikeRakuten(rows) ? parseRakutenRows(rows) : parseSimpleRows(rows)))
  }

  const detectedDates = [...detected]
  let dateMismatch: string | null = null
  if (detectedDates.length === 1) {
    const expected = DATE_TO_SLUG[detectedDates[0]]
    if (expected && expected !== args.eventSlug) {
      dateMismatch = `CSVの日付は ${detectedDates[0]} です。今開いている会場と違います。`
    }
    if (!expected && args.eventSlug !== 'yoyogi') {
      dateMismatch = `CSVの日付は ${detectedDates[0]} です。今開いている会場と違います。`
    }
    if (args.eventSlug === 'yoyogi' && expected) {
      dateMismatch = `CSVの日付は ${detectedDates[0]} です。代々木のファイルか確認してください。`
    }
  } else if (detectedDates.length > 1) {
    dateMismatch = `CSVに複数の日付があります（${detectedDates.join('、')}）。`
  }

  const targets = new Map<string, PresoldTarget>()
  const unmatched: string[] = []
  let alreadyPresold = 0
  let blockedByDaySale = 0
  let skippedSecondFloor = 0

  for (const ref of refs) {
    if (ref.secondFloor) {
      const count =
        ref.seatFrom != null && ref.seatTo != null
          ? Math.abs(ref.seatTo - ref.seatFrom) + 1
          : 1
      skippedSecondFloor += count
      continue
    }
    if (ref.seatFrom == null) {
      const found = findSeat(
        args.seats,
        candidateLabels(args.eventSlug, ref, 0).concat(normalizeText(ref.labelHint)),
      )
      if (!found.seat) {
        unmatched.push(found.ambiguous ? `${ref.source}（同じ席名が複数）` : ref.source)
        continue
      }
      applySeat(found.seat, ref)
      continue
    }
    const seatNos = expandRange(ref.seatFrom, ref.seatTo ?? ref.seatFrom)
    for (const seatNo of seatNos) {
      const found = findSeat(args.seats, candidateLabels(args.eventSlug, ref, seatNo))
      if (!found.seat) {
        unmatched.push(
          found.ambiguous
            ? `${ref.source} / ${seatNo}番（同じ席名が複数）`
            : `${ref.source} / ${seatNo}番`,
        )
        continue
      }
      applySeat(found.seat, ref)
    }
  }

  function applySeat(seat: Seat, ref: ParsedSeatRef) {
    if (!isSeatSellable(seat)) {
      unmatched.push(`${ref.source}（販売対象外 ${seat.label}）`)
      return
    }
    const allocation = allocationFor(args.eventSlug, seat, ref.gender)
    if (typeof allocation !== 'string') {
      unmatched.push(`${ref.source}（${allocation.error}）`)
      return
    }
    const key = stateStorageKey(seat.id, allocation)
    const current = args.states[key]
    if (current?.status === 'presold') {
      alreadyPresold++
      return
    }
    if (current?.status === 'daysold' || current?.status === 'hold') {
      blockedByDaySale++
      return
    }
    targets.set(key, { key, seat, allocation })
  }

  return {
    targets: [...targets.values()],
    alreadyPresold,
    blockedByDaySale,
    skippedSecondFloor,
    unmatched,
    detectedDates,
    dateMismatch,
    fileNames: args.files.map((file) => file.name),
  }
}
