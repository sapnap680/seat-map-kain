import {
  ALL_DAY,
  courtsidePublicName,
  isSwappableSeat,
  isValidSegmentName,
  segmentId,
  stateStorageKey,
} from './allocation'
import { groupBySeatCategory, seatCategoryLabel } from './seatCategorySummary'
import { isSeatSellable } from './seatStatus'
import type { AllocationContext, Seat, SeatState } from '../types'

export type PresoldTarget = {
  key: string
  seat: Seat
  allocation: AllocationContext
}

export type PresoldImportPreview = {
  targets: PresoldTarget[]
  /** CSVの「試合」欄から読み取った入れ替え区分。空なら入れ替えなし。 */
  segments: string[]
  /** 区分が1つも書かれていなければ、今の区分をそのまま残す。 */
  segmentsDefined: boolean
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
  /** CSVの「試合」欄の文字。空なら全区分（入れ替えなしなら終日）。 */
  split: string
  side: '上' | '下' | null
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

/** 「終日」は入れ替えなしの意味なので区分にはしない。 */
function splitFromText(text: string): string {
  const trimmed = text.trim()
  if (!trimmed) return ''
  if (normalizeText(trimmed) === '終日') return ''
  return trimmed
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
  let split = ''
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
      const normalized = normalizeText(performance)
      split = normalized.includes('女子') ? '女子' : normalized.includes('男子') ? '男子' : ''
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
          split,
          side: null,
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
      split,
      side: null,
      secondFloor,
      source: [product, block, rowNo ?? '', `${seatFrom}-${seatTo ?? seatFrom}`]
        .filter((part) => part !== '')
        .join(' '),
    })
  }
  return out
}

function parseSimpleRows(
  rows: string[][],
  declared: string[] = [],
): ParsedSeatRef[] {
  if (!rows.length) return []
  const header = rows[0].map(cellText)
  const labelAt = headerIndex(header, ['席', '座席', '席名', 'label', 'ラベル'])
  const blockAt = headerIndex(header, ['ブロック', 'block', 'section'])
  const rowAt = headerIndex(header, ['列', 'row'])
  const seatAt = headerIndex(header, ['番', '席番', '番号', 'seat'])
  const splitAt = headerIndex(header, ['試合', '区分', '入れ先', '男女', '性別'])
  const sideAt = headerIndex(header, ['側', '上下'])
  const soldAt = headerIndex(header, ['前売り', '売れた', '販売'])
  const start = labelAt >= 0 || blockAt >= 0 || seatAt >= 0 ? 1 : 0
  const out: ParsedSeatRef[] = []
  for (const row of rows.slice(start)) {
    const label = labelAt >= 0 ? cellText(row[labelAt]) : cellText(row[0])
    const block = blockAt >= 0 ? cellText(row[blockAt]) : ''
    const rowNo = rowAt >= 0 ? toInt(cellText(row[rowAt])) : null
    const seatNo = seatAt >= 0 ? toInt(cellText(row[seatAt])) : null
    const split = splitAt >= 0 ? splitFromText(cellText(row[splitAt])) : ''
    const side = sideAt >= 0 ? sideFromText(cellText(row[sideAt])) : null
    if (!label && !block && seatNo == null) continue
    // 区分の数は売れた行だけでなく、一覧に並んでいる名前から決める。
    if (split && !declared.includes(split)) declared.push(split)
    if (soldAt >= 0 && !isSoldMark(cellText(row[soldAt]))) continue
    out.push({
      labelHint: label,
      block,
      row: rowNo,
      seatFrom: seatNo,
      seatTo: seatNo,
      split,
      side,
      secondFloor: normalizeText(label).includes('2階') || normalizeText(block).includes('2階'),
      source: [side ?? '', label || [block, rowNo ?? '', seatNo ?? ''].join(' ')]
        .filter((part) => part !== '')
        .join(' '),
    })
  }
  return out
}

function sideFromText(text: string): '上' | '下' | null {
  const normalized = normalizeText(text)
  if (normalized === '上' || normalized === 'うえ') return '上'
  if (normalized === '下' || normalized === 'した') return '下'
  return null
}

function isSoldMark(text: string): boolean {
  const normalized = normalizeText(text).toLowerCase()
  return ['1', '済', '前売', '前売り', '○', '〇', 'yes', 'true', '売'].includes(normalized)
}

function csvEscape(value: string): string {
  if (/[",\n\r]/.test(value)) return `"${value.replace(/"/g, '""')}"`
  return value
}

function templateSeatName(seat: Seat): string {
  if ((seat.category ?? '').includes('スペシャル') || seat.section === 'スペシャルシート') {
    return `スペシャルシート${seat.label}`
  }
  return courtsidePublicName(seat.label)
}

function komazawaSide(seat: Seat): '上' | '下' {
  return seat.y < 0.5 ? '上' : '下'
}

/** 入れ替え回数に合わせた区分名。 */
export function templateSegmentNames(_eventSlug: string, count: number): string[] {
  return Array.from({ length: count }, (_, index) => `${index + 1}試合目`)
}

/** その会場に入れ替えできる席（コートサイド・エンド・スペシャル）があるか */
export function hasSwappableSeats(seats: Seat[]): boolean {
  return seats.some((seat) => isSeatSellable(seat) && isSwappableSeat(seat))
}

/** 売れた席の前売り欄に 1 を入れるための一覧。 */
export function presoldTemplateCsv(
  eventSlug: string,
  seats: Seat[],
  swapCount: number,
): string {
  const sellable = seats.filter((seat) => isSeatSellable(seat))
  const order = groupBySeatCategory(sellable).map((row) => row.category)
  const sorted = [...sellable].sort((a, b) => {
    const ca = order.indexOf(seatCategoryLabel(a.category))
    const cb = order.indexOf(seatCategoryLabel(b.category))
    if (ca !== cb) return ca - cb
    if (eventSlug === '2025-12-11' && a.label === b.label) return a.y - b.y
    return templateSeatName(a).localeCompare(templateSeatName(b), 'ja', { numeric: true })
  })
  const names = templateSegmentNames(eventSlug, Math.max(0, swapCount))
  const withMatch = names.length > 0 && hasSwappableSeats(sellable)
  const withSide = eventSlug === '2025-12-11'
  const header = [withMatch ? '試合' : '', withSide ? '側' : '', '席', '前売り']
  const lines = [header.filter(Boolean).join(',')]
  const push = (match: string, side: string, name: string) => {
    const row = [withMatch ? match : null, withSide ? side : null, name, '']
    lines.push(row.filter((cell) => cell != null).map(csvEscape).join(','))
  }
  for (const seat of sorted) {
    const name = templateSeatName(seat)
    const side = withSide ? komazawaSide(seat) : ''
    if (withMatch && isSwappableSeat(seat)) {
      for (const segment of names) push(segment, side, name)
      continue
    }
    push(withMatch ? '終日' : '', side, name)
  }
  return `\uFEFF${lines.join('\n')}\n`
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

function seatMatchNames(seat: Seat): string[] {
  const names = new Set<string>([
    normalizeText(seat.label),
    normalizeText(courtsidePublicName(seat.label)),
    normalizeText(templateSeatName(seat)),
  ])
  return [...names]
}

function findSeat(
  seats: Seat[],
  labels: string[],
  side: '上' | '下' | null = null,
): { seat: Seat | null; ambiguous: boolean } {
  const wanted = new Set(labels.map(normalizeText).filter(Boolean))
  let hits = seats.filter((seat) => seatMatchNames(seat).some((name) => wanted.has(name)))
  if (side) hits = hits.filter((seat) => komazawaSide(seat) === side)
  if (hits.length === 1) return { seat: hits[0], ambiguous: false }
  if (hits.length > 1) {
    const sellable = hits.filter((seat) => isSeatSellable(seat))
    if (sellable.length === 1) return { seat: sellable[0], ambiguous: false }
    if (sellable.length > 1) return { seat: null, ambiguous: true }
  }
  return { seat: null, ambiguous: false }
}

/** 区分欄が空の入れ替え席は、全区分で売れたものとして入れる。 */
function allocationsFor(
  seat: Seat,
  segments: string[],
  split: string,
): AllocationContext[] {
  if (!segments.length || !isSwappableSeat(seat)) return [ALL_DAY]
  if (!split) return segments.map(segmentId)
  return [segmentId(split)]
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
  const declared: string[] = []
  const detected = new Set<string>()
  for (const file of args.files) {
    for (const date of detectDates(`${file.name}\n${file.text}`)) detected.add(date)
    const rows = parseCsv(file.text)
    if (looksLikeRakuten(rows)) {
      refs.push(...parseRakutenRows(rows))
      continue
    }
    refs.push(...parseSimpleRows(rows, declared))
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

  // 区分を決めるには先に席を特定する必要があるので、照合と書き込みを2段に分ける。
  const matched: { seat: Seat; ref: ParsedSeatRef }[] = []
  const unmatched: string[] = []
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
        ref.side,
      )
      if (!found.seat) {
        unmatched.push(found.ambiguous ? `${ref.source}（同じ席名が複数）` : ref.source)
        continue
      }
      matched.push({ seat: found.seat, ref })
      continue
    }
    const seatNos = expandRange(ref.seatFrom, ref.seatTo ?? ref.seatFrom)
    for (const seatNo of seatNos) {
      const found = findSeat(args.seats, candidateLabels(args.eventSlug, ref, seatNo), ref.side)
      if (!found.seat) {
        unmatched.push(
          found.ambiguous
            ? `${ref.source} / ${seatNo}番（同じ席名が複数）`
            : `${ref.source} / ${seatNo}番`,
        )
        continue
      }
      matched.push({ seat: found.seat, ref })
    }
  }

  const segments: string[] = []
  const seenSegments = new Set<string>()
  if (hasSwappableSeats(args.seats)) {
    const names = declared.length ? declared : refs.map((ref) => ref.split)
    for (const name of names) {
      if (!name) continue
      if (!isValidSegmentName(name)) {
        unmatched.push(`区分名に使えない文字が入っています: ${name}`)
        continue
      }
      const id = segmentId(name)
      if (seenSegments.has(id)) continue
      seenSegments.add(id)
      segments.push(name.trim())
    }
  }

  const targets = new Map<string, PresoldTarget>()
  let alreadyPresold = 0
  let blockedByDaySale = 0

  for (const { seat, ref } of matched) {
    if (!isSeatSellable(seat)) {
      unmatched.push(`${ref.source}（販売対象外 ${seat.label}）`)
      continue
    }
    for (const allocation of allocationsFor(seat, segments, ref.split)) {
      const key = stateStorageKey(seat.id, allocation)
      const current = args.states[key]
      if (current?.status === 'presold') {
        alreadyPresold++
        continue
      }
      if (current?.status === 'daysold' || current?.status === 'hold') {
        blockedByDaySale++
        continue
      }
      targets.set(key, { key, seat, allocation })
    }
  }

  return {
    targets: [...targets.values()],
    segments,
    segmentsDefined: segments.length > 0,
    alreadyPresold,
    blockedByDaySale,
    skippedSecondFloor,
    unmatched,
    detectedDates,
    dateMismatch,
    fileNames: args.files.map((file) => file.name),
  }
}
