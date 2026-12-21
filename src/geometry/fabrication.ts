import { buildFoldPieces, GENTLE_FOLD_DEG, MIN_FOLD_PIECE, type FoldedAxis } from './fold'
import type { Station } from './profile'
import type { FabResult } from './segmentation'
import { jointMismatch, unrollPiece, type UnrolledPiece } from './unroll'

export interface FabricationSettings {
  /** 溶接線の角度 [deg]（0 = 上, 90 = 手前, 180 = 下, 270 = 奥） */
  seam: number
  /** 部品ごとの溶接線の角度 [deg]。キーは部品番号（0 始まり）。ない部品は seam を使う */
  pieceSeams?: Record<string, number>
  allowance: number
  /** 継ぎ目 1 か所の折れ角の目安 [deg]。ない設計は GENTLE_FOLD_DEG */
  gentleDeg?: number
}

/** 溶接線の向きの選択肢 [deg] */
export const SEAM_DIRS = [
  { deg: 0, label: '上' },
  { deg: 90, label: '手前' },
  { deg: 180, label: '下' },
  { deg: 270, label: '奥' },
]

export const gentleOf = (settings: FabricationSettings): number => settings.gentleDeg ?? GENTLE_FOLD_DEG

export const seamOf = (settings: FabricationSettings, index: number): number => settings.pieceSeams?.[index] ?? settings.seam

export interface Fabrication {
  fab: FabResult
  unrolled: UnrolledPiece[]
  /** 継ぎ目 i（部品 i と i+1 の間）の切断線のずれ [mm] */
  mismatch: number[]
  errors: string[]
  warnings: string[]
}

export const SHORT_PIECE = MIN_FOLD_PIECE

/** 測定点の間ごとに 1 部品を作って展開する。部品の数は必ず「測定点の数 − 1」 */
export function computeFabrication(stations: Station[], axis: FoldedAxis, settings: FabricationSettings, labels: readonly string[] = []): Fabrication {
  const fab = buildFoldPieces(stations, axis, labels)
  const unrolled: UnrolledPiece[] = []
  const errors: string[] = []
  const warnings: string[] = []
  for (const p of fab.pieces) {
    const r = unrollPiece(p, { seam: seamOf(settings, p.index), allowance: settings.allowance })
    if (r.ok) unrolled.push(r.piece)
    else errors.push(r.error)
    if (p.length < SHORT_PIECE) warnings.push(`部品 ${p.label} の軸長が ${p.length.toFixed(1)}mm と短く、切断・溶接が難しい可能性があります`)
  }
  const mismatch: number[] = []
  if (errors.length === 0) {
    for (let i = 0; i + 1 < fab.pieces.length; i++) {
      mismatch.push(jointMismatch(unrolled[i], fab.pieces[i], unrolled[i + 1], fab.pieces[i + 1]))
    }
  }
  return { fab, unrolled, mismatch, errors, warnings }
}
