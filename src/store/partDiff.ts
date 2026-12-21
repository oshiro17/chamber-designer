import { computeFabrication, type Fabrication } from '../geometry/fabrication'
import { computeProfile } from '../geometry/profile'
import type { BaseShape } from './design'
import { axisOf } from './designStore'

/** 型紙の切断線がこれ以上ずれたら、作り直す部品とみなす [mm] */
const TOL = 0.05

export function shapeFabrication(d: BaseShape): Fabrication | null {
  const r = computeProfile(d.points, { diameterKind: d.diameterKind, thickness: d.thickness })
  if (!r.ok) return null
  const fab = computeFabrication(r.profile.stations, axisOf(d, r.profile.stations), d.fabrication)
  return fab.errors.length === 0 ? fab : null
}

const pieceKey = (d: Pick<BaseShape, 'points'>, k: number) => `${d.points[k].id}>${d.points[k + 1].id}`

/**
 * 基準の形から型紙が変わった部品の番号（0 始まり）。両端の測定点が同じ基準の部品と切断線を比べ、
 * ずれていなければ印刷済みの部品をそのまま使える。先の部品は向きと位置が変わっても型紙は同じ
 */
export function changedPieces(base: BaseShape, baseFab: Fabrication, cur: BaseShape, curFab: Fabrication): number[] {
  const index = new Map(baseFab.unrolled.map((_, k) => [pieceKey(base, k), k]))
  return curFab.unrolled
    .map((u, k) => {
      const b = index.get(pieceKey(cur, k))
      if (b === undefined) return k
      const o0 = baseFab.unrolled[b].outline
      const o1 = u.outline
      if (o0.length !== o1.length) return k
      return o0.some((p, m) => Math.hypot(p[0] - o1[m][0], p[1] - o1[m][1]) > TOL) ? k : -1
    })
    .filter((k) => k >= 0)
}
