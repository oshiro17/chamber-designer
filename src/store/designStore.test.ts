import { beforeEach, describe, expect, it } from 'vitest'
import { computeFabrication } from '../geometry/fabrication'
import { foldAngle, foldParams } from '../geometry/fold'
import { computeProfile } from '../geometry/profile'
import { SAMPLE_POINTS } from '../geometry/sample'
import { defaultDesign, newId, parseDesign } from './design'
import { axisOf, foldsByIndex as foldsByIdx, designWithStations, editedRange, foldablePoints, partialRange, pieceLabels, spreadFolds, startPartial, steepFolds, useDesignStore, wireFolds, wireMirrored, withWireFolds } from './designStore'
import { foldFromParams } from '../geometry/fold'
import type { Design } from './design'

const S = () => useDesignStore.getState()
const profile = () => {
  const { points, diameterKind, thickness } = S().design
  const r = computeProfile(points, { diameterKind, thickness })
  if (!r.ok) throw new Error('invalid')
  return r.profile
}

/** 測定点 → 方向 → 角度 の 3 手順で曲げを追加する。index は測定点の番号（0 始まり） */
function bend(index: number, phiDeg: number, thetaDeg: number) {
  S().startBend()
  S().pickPoint(index)
  S().confirmPick()
  S().setPhi(phiDeg)
  S().confirmDir()
  S().setAmount({ thetaDeg })
  S().confirmAmount()
}
const parts = () => {
  const st = profile().stations
  return computeFabrication(st, axisOf(S().design, st), { seam: 180, allowance: 0 })
}

beforeEach(() => useDesignStore.setState({ design: { ...defaultDesign(), points: SAMPLE_POINTS.map((p) => ({ id: newId(), ...p })) }, draft: null }))

describe('寸法の編集', () => {
  it('途中への挿入は区間を二等分し、全長と容積を変えない', () => {
    const before = profile()
    S().insertAfter(3)
    expect(S().design.points).toHaveLength(9)
    expect(profile().length).toBe(before.length)
    expect(profile().volume).toBeCloseTo(before.volume, 6)
  })

  it('中間点の削除は後続の点の累積位置を保つ', () => {
    S().removePoint(2)
    expect(profile().stations.map((s) => s.s)).toEqual([0, 150, 320, 450, 615, 765, 1025])
  })

  it('測定点は 1 点未満にできない', () => {
    for (let i = 0; i < 10; i++) S().removePoint(0)
    expect(S().design.points).toHaveLength(1)
  })

  it('初期状態とクリア後は入口の 1 点だけで、直径は未入力', () => {
    S().clearAll()
    expect(S().design.points).toHaveLength(1)
    expect(S().design.points[0].diameter).toBeNaN()
    expect(S().design.folds).toHaveLength(0)
  })

  it('追加した測定点は距離・直径とも未入力', () => {
    S().addPoint()
    const last = S().design.points[S().design.points.length - 1]
    expect(last.distance).toBeNaN()
    expect(last.diameter).toBeNaN()
  })
})

describe('曲げの 3 手順（測定点で折る）', () => {
  it('選んだ測定点で、指定の方向・角度に折れ、部品は必ず「測定点の数 − 1」個', () => {
    bend(4, 90, 40)
    expect(S().draft).toBeNull()
    expect(S().design.folds).toHaveLength(1)
    expect(S().design.folds[0].pointId).toBe(S().design.points[4].id)
    const p = foldParams(S().design.folds[0])
    expect(p.phiDeg).toBeCloseTo(90, 9)
    expect(p.thetaDeg).toBeCloseTo(40, 9)
    const f = parts()
    expect(f.unrolled).toHaveLength(S().design.points.length - 1)
    expect(f.fab.totalLength).toBeCloseTo(1025, 9)
  })

  it('同じ測定点にもう一度曲げを決めると置き換わる', () => {
    bend(4, 0, 20)
    bend(4, 180, 10)
    expect(S().design.folds).toHaveLength(1)
    expect(foldParams(S().design.folds[0]).thetaDeg).toBeCloseTo(10, 9)
  })

  it('3D のタップ位置からは、最も近い測定点（先頭・末尾以外）を選ぶ', () => {
    S().startBend()
    S().pickS(440)
    expect(S().draft).toEqual({ step: 'pick', index: 4 })
    S().pickS(5)
    expect(S().draft).toEqual({ step: 'pick', index: 1 })
    S().pickS(5000)
    expect(S().draft).toEqual({ step: 'pick', index: 6 })
  })

  it('測定点を選ぶまでは決定できない', () => {
    S().startBend()
    S().confirmPick()
    expect(S().draft?.step).toBe('pick')
  })

  it('上限（80°）を超える角度は決定できず、入力中のまま残る', () => {
    bend(4, 0, 85)
    expect(S().design.folds).toHaveLength(0)
    expect(S().draft?.step).toBe('amount')
    expect(S().message).not.toBe('')
  })

  it('取消で何も変わらない', () => {
    S().startBend()
    S().pickPoint(3)
    S().confirmPick()
    S().cancelBend()
    expect(S().draft).toBeNull()
    expect(S().design.folds).toHaveLength(0)
  })
})

describe('寸法ロック', () => {
  it('曲げがあると寸法は変更できない', () => {
    bend(3, 0, 30)
    const before = S().design.points
    S().updatePoint(1, { distance: 999 })
    S().addPoint()
    S().removePoint(3)
    S().setThickness(3)
    expect(S().design.points).toBe(before)
    expect(S().design.thickness).toBe(1)
  })

  it('曲げがあっても「挿入」はでき、全長と曲げはそのまま', () => {
    bend(3, 0, 30)
    S().insertAfter(5)
    expect(S().design.points).toHaveLength(9)
    expect(profile().length).toBe(1025)
    expect(S().design.folds).toHaveLength(1)
    expect(parts().unrolled).toHaveLength(8)
  })

  it('曲げをすべて削除すれば寸法を編集できる', () => {
    bend(3, 0, 30)
    S().removeAllBends()
    S().updatePoint(1, { distance: 100 })
    expect(profile().length).toBe(975)
  })
})

describe('全体の向き', () => {
  it('曲げがあっても向きは変えられ、寸法と曲げはそのまま', () => {
    bend(3, 0, 30)
    const before = S().design
    S().setOrient({ zDeg: -35 })
    S().setOrient({ xDeg: 10 })
    expect(S().design.orient).toEqual({ zDeg: -35, xDeg: 10 })
    expect(S().design.points).toBe(before.points)
    expect(S().design.folds).toBe(before.folds)
  })
  it('向きのない以前の保存データは 0° として読み込む', () => {
    const old = JSON.parse(JSON.stringify(defaultDesign()))
    delete old.orient
    const r = parseDesign(old)
    expect(r.ok && r.design.orient).toEqual({ zDeg: 0, xDeg: 0 })
  })
})

describe('保存データ', () => {
  it('自動保存したデータを読み戻せる', () => {
    bend(3, 45, 30)
    const r = parseDesign(JSON.parse(JSON.stringify(S().design)))
    expect(r.ok && r.design.folds).toHaveLength(1)
  })
  it('以前の滑らかな曲げは、最も近い測定点での折れとして読み込む', () => {
    const old = { ...JSON.parse(JSON.stringify(S().design)), folds: undefined, bends: [{ id: 'b', s: 470, width: 100, a: 0.5, b: 0 }] }
    const r = parseDesign(old)
    expect(r.ok && r.design.folds).toHaveLength(1)
    if (r.ok) expect(r.design.folds[0].pointId).toBe(r.design.points[4].id)
  })
  it('未入力（NaN → null）を含むデータも読み戻せる', () => {
    const r = parseDesign(JSON.parse(JSON.stringify(defaultDesign())))
    expect(r.ok && r.design.points[0].diameter).toBeNaN()
  })
  it('以前の溶接線の設定（inner / outer）は角度の初期値（下 = 180°）として読み込む', () => {
    const old = { ...JSON.parse(JSON.stringify(defaultDesign())), fabrication: { mode: 'stations', maxAngleDeg: 12, count: 12, seam: 'inner', allowance: 0 } }
    const r = parseDesign(old)
    expect(r.ok && r.design.fabrication.seam).toBe(180)
  })
  it('以前に保存した溶接用の余白は 0 として読み込む', () => {
    const old = { ...JSON.parse(JSON.stringify(defaultDesign())), fabrication: { mode: 'stations', maxAngleDeg: 12, count: 12, seam: 90, allowance: 10 } }
    const r = parseDesign(old)
    expect(r.ok && r.design.fabrication.allowance).toBe(0)
  })
  it('部品ごとの溶接線の角度を読み込み、以前のデータは上書きなしとして読み込む', () => {
    const saved = { ...JSON.parse(JSON.stringify(defaultDesign())), fabrication: { seam: 180, pieceSeams: { 1: 90, 3: 'x' }, allowance: 0 } }
    const r = parseDesign(saved)
    expect(r.ok && r.design.fabrication.pieceSeams).toEqual({ 1: 90 })
    const old = { ...JSON.parse(JSON.stringify(defaultDesign())), fabrication: { seam: 90, allowance: 0 } }
    const r2 = parseDesign(old)
    expect(r2.ok && r2.design.fabrication.pieceSeams).toEqual({})
  })
  it('壊れたデータは理由付きで拒否する', () => {
    expect(parseDesign({ version: 1, points: [{ distance: 'x', diameter: 1 }, { distance: 1, diameter: 1 }] }).ok).toBe(false)
    expect(parseDesign({ version: 2 }).ok).toBe(false)
  })
})

describe('designWithStations', () => {
  it('もとの測定点は id ごと残し、足した点の直径は前後から直線で補う。容積は変わらない', () => {
    const d = { ...defaultDesign(), points: [
      { id: 'a', distance: 0, diameter: 40 },
      { id: 'b', distance: 100, diameter: 60 },
      { id: 'c', distance: 100, diameter: 60 },
    ] }
    const next = designWithStations(d, [0, 25, 100, 150, 200])
    expect(next.points.map((p) => p.distance)).toEqual([0, 25, 75, 50, 50])
    expect(next.points[0].id).toBe('a')
    expect(next.points[2].id).toBe('b')
    expect(next.points[4].id).toBe('c')
    expect(next.points[1].diameter).toBeCloseTo(45, 9)
    expect(next.points[3].diameter).toBeCloseTo(60, 9)
    const vol = (x: typeof d) => {
      const r = computeProfile(x.points, { diameterKind: x.diameterKind, thickness: x.thickness })
      if (!r.ok) throw new Error('invalid')
      return r.profile.volume
    }
    expect(vol(next)).toBeCloseTo(vol(d), 6)
  })
})

describe('急な曲げを分ける', () => {
  it('上限の初期値は 15° で、35° の曲げは 15° 以下の 3 か所に分ける', () => {
    bend(4, 0, 35)
    expect(steepFolds(S().design)).toEqual([4])
    const { design } = spreadFolds(S().design)
    expect(steepFolds(design)).toEqual([])
    expect(design.folds).toHaveLength(3)
  })

  describe('上限 10°', () => {
  beforeEach(() => useDesignStore.setState((st) => ({ design: { ...st.design, fabrication: { ...st.design.fabrication, gentleDeg: 10 } } })))

  it('10° を超える曲げを、測定点を足して 10° 以下の曲げに分ける。出口の向きは変わらない', () => {
    bend(4, 0, 35)
    const before = S().design
    expect(steepFolds(before)).toEqual([4])
    const dirOut = (d: typeof before) => {
      const r = computeProfile(d.points, { diameterKind: d.diameterKind, thickness: d.thickness })
      if (!r.ok) throw new Error('invalid')
      const ax = axisOf(d, r.profile.stations)
      return ax.dirs[ax.dirs.length - 1]
    }
    const { design, stuck } = spreadFolds(before)
    expect(stuck).toEqual([])
    expect(steepFolds(design)).toEqual([])
    expect(design.folds.length).toBeGreaterThanOrEqual(5)
    const total = design.folds.reduce((a, f) => a + foldAngle(f), 0)
    expect((total * 180) / Math.PI).toBeCloseTo(35, 6)
    const [a, b] = [dirOut(before), dirOut(design)]
    for (let k = 0; k < 3; k++) expect(b[k]).toBeCloseTo(a[k], 9)
    // もとの測定点は残り、部品は 25mm 以上
    for (const p of before.points) expect(design.points.some((q) => q.id === p.id)).toBe(true)
    const st = computeProfile(design.points, { diameterKind: 'outer', thickness: 1 })
    if (!st.ok) throw new Error('invalid')
    const ss = st.profile.stations.map((x) => x.s)
    for (let j = 0; j + 1 < ss.length; j++) expect(ss[j + 1] - ss[j]).toBeGreaterThanOrEqual(7 - 1e-6)
  })

  it('曲げを決めるときに分けるを選ぶと、その曲げだけを 10° 以下に分け、足した部品は 7mm 以上', () => {
    bend(6, 90, 14)
    const before = S().design
    S().startBend()
    S().pickPoint(3)
    S().confirmPick()
    S().setPhi(0)
    S().confirmDir()
    S().setAmount({ thetaDeg: 45 })
    S().confirmAmount(true)
    const d = S().design
    const folds = foldsByIdx(d)
    // 分けなかった 14° の曲げはそのまま、45° は 10° 以下に分かれ、合計は 45°
    expect(steepFolds(d).map((i) => d.points[i].id)).toEqual([before.points[6].id])
    const sum = d.folds.filter((f) => f.pointId !== before.points[6].id).reduce((acc, f) => acc + foldAngle(f), 0)
    expect((sum * 180) / Math.PI).toBeCloseTo(45, 6)
    expect(folds.filter(Boolean).length).toBeGreaterThanOrEqual(6)
    const r = computeProfile(d.points, { diameterKind: 'outer', thickness: 1 })
    if (!r.ok) throw new Error('invalid')
    const ss = r.profile.stations.map((x) => x.s)
    const oldIds = new Set(before.points.map((p) => p.id))
    for (let j = 0; j + 1 < ss.length; j++) {
      if (oldIds.has(d.points[j].id) && oldIds.has(d.points[j + 1].id)) continue
      expect(ss[j + 1] - ss[j]).toBeGreaterThanOrEqual(7 - 1e-6)
    }
  })

  it('分けないを選ぶと、そのまま 1 か所で曲げる', () => {
    bend(4, 0, 35)
    expect(S().design.folds).toHaveLength(1)
    expect(steepFolds(S().design)).toHaveLength(1)
  })

  it('ストアの操作で分けられ、10° 以下の曲げはそのまま', () => {
    bend(4, 0, 35)
    bend(6, 90, 8)
    S().spreadSteepFolds()
    expect(steepFolds(S().design)).toEqual([])
    expect(S().design.folds.some((f) => Math.abs((foldAngle(f) * 180) / Math.PI - 8) < 1e-9)).toBe(true)
  })
})
})

describe('部分編集', () => {
  const fabOf = (d: Design) => {
    const r = computeProfile(d.points, { diameterKind: d.diameterKind, thickness: d.thickness })
    if (!r.ok) throw new Error('invalid')
    return computeFabrication(r.profile.stations, axisOf(d, r.profile.stations), d.fabrication, pieceLabels(d))
  }

  it('選んだ部品だけを枝番付きで分け、範囲の内側だけ曲げられる', () => {
    bend(3, 0, 8)
    bend(6, 90, 9)
    const base = { ...S().design, fabrication: { ...S().design.fabrication, pieceSeams: { 5: 90 } } }
    const d = startPartial(base, 3, 4)!
    const labels = pieceLabels(d)
    expect(labels.slice(0, 3)).toEqual(['1', '2', '3'])
    expect(labels.filter((l) => l.startsWith('4-')).length).toBeGreaterThan(1)
    expect(labels).toContain('6')
    expect(labels.at(-1)).toBe(String(base.points.length - 1))
    // 溶接線の個別設定は、番号がずれても同じ部品に付いたまま
    expect(d.fabrication.pieceSeams?.[labels.indexOf('6')]).toBe(90)
    expect(Object.keys(d.fabrication.pieceSeams ?? {})).toHaveLength(1)
    const ids = foldablePoints(d).map((i) => d.points[i].id)
    expect(ids).not.toContain(base.points[3].id)
    expect(ids).not.toContain(base.points[5].id)
    expect(ids.length).toBeGreaterThan(0)
  })

  it('範囲の内側を曲げ直しても、選んでいない部品の型紙は変わらない', () => {
    bend(3, 0, 8)
    bend(6, 90, 9)
    const base = S().design
    const before = fabOf(base)
    const d = startPartial(base, 3, 4)!
    const inner = foldablePoints(d)
    const folds = [...d.folds, ...inner.slice(0, 2).map((i, k) => foldFromParams(`x${k}`, d.points[i].id, 30 + 60 * k, 7))]
    const after = fabOf({ ...d, folds })
    expect(after.errors).toEqual([])
    for (const [k, p] of before.fab.pieces.entries()) {
      if (p.label === '4' || p.label === '5') continue
      const q = after.fab.pieces.findIndex((x) => x.label === p.label)
      expect(q).toBeGreaterThanOrEqual(0)
      const o0 = before.unrolled[k].outline
      const o1 = after.unrolled[q].outline
      expect(o1.length).toBe(o0.length)
      o0.forEach((pt, m) => {
        expect(o1[m][0]).toBeCloseTo(pt[0], 6)
        expect(o1[m][1]).toBeCloseTo(pt[1], 6)
      })
    }
  })

  it('写真から読んだ折れは範囲の内側だけを置き換え、範囲の外の折れは残す', () => {
    bend(3, 0, 8)
    bend(6, 90, 9)
    const d = startPartial(S().design, 3, 4)!
    const deg = d.points.map(() => 5)
    const folds = withWireFolds(d, deg, false)
    const outside = d.folds.map((f) => f.pointId)
    for (const id of outside) expect(folds.some((f) => f.pointId === id)).toBe(true)
    expect(folds.length).toBe(outside.length + foldablePoints(d).length)
  })

  it('部分編集中は寸法を変えられず、範囲の外の曲げは消せない', () => {
    bend(3, 0, 8)
    const d = startPartial(S().design, 3, 4)!
    useDesignStore.setState({ design: d })
    S().updatePoint(1, { diameter: 99 })
    expect(S().design.points[1].diameter).toBe(d.points[1].diameter)
    S().removeBend(d.folds[0].id)
    expect(S().design.folds.length).toBe(1)
    S().removeAllBends()
    expect(S().design.folds.length).toBe(1)
    S().endPartial()
    expect(S().design.partial).toBeUndefined()
    expect(editedRange(S().design)).toEqual(partialRange(d))
    expect(pieceLabels(S().design)).toEqual(pieceLabels(d))
  })
})

describe('上限の変更で分け直す', () => {
  const total = () => (S().design.folds.reduce((acc, f) => acc + foldAngle(f), 0) * 180) / Math.PI
  it('上限を大きくすると部品が減り、小さくすると増え、合計の角度と元の測定点は変わらない', () => {
    const original = S().design.points.map((p) => p.id)
    useDesignStore.setState((st) => ({ design: { ...st.design, fabrication: { ...st.design.fabrication, gentleDeg: 10 } } }))
    S().startBend()
    S().pickPoint(3)
    S().confirmPick()
    S().setPhi(0)
    S().confirmDir()
    S().setAmount({ thetaDeg: 45 })
    S().confirmAmount(true)
    const at10 = S().design.points.length
    expect(steepFolds(S().design)).toEqual([])
    S().setGentle(15)
    const at15 = S().design.points.length
    expect(at15).toBeLessThan(at10)
    expect(steepFolds(S().design)).toEqual([])
    expect(total()).toBeCloseTo(45, 6)
    S().setGentle(80)
    expect(S().design.points.map((p) => p.id)).toEqual(original)
    expect(S().design.folds).toHaveLength(1)
    expect(total()).toBeCloseTo(45, 6)
    S().setGentle(10)
    expect(S().design.points.length).toBe(at10)
    expect(steepFolds(S().design)).toEqual([])
    expect(total()).toBeCloseTo(45, 6)
  })

  it('分けなかった曲げは、上限を変えてもそのまま', () => {
    bend(4, 0, 35)
    const n = S().design.points.length
    S().setGentle(10)
    expect(S().design.points.length).toBe(n)
    expect(S().design.folds).toHaveLength(1)
    expect(S().design.fabrication.gentleDeg).toBe(10)
  })
})

describe('写真の反転', () => {
  it('片方だけ反転すると曲がる向きが逆になり、両方なら（180° 回転と同じ）変わらない', () => {
    expect(wireMirrored({ flipH: false, flipV: false })).toBe(false)
    expect(wireMirrored({ flipH: true, flipV: false })).toBe(true)
    expect(wireMirrored({ flipH: false, flipV: true })).toBe(true)
    expect(wireMirrored({ flipH: true, flipV: true })).toBe(false)
    const d = { ...defaultDesign(), points: [
      { id: 'a', distance: 0, diameter: 40 },
      { id: 'b', distance: 100, diameter: 40 },
      { id: 'c', distance: 100, diameter: 40 },
    ] }
    expect(foldParams(wireFolds(d, [0, 30, 0], false)[0]).phiDeg).toBeCloseTo(0, 9)
    expect(foldParams(wireFolds(d, [0, 30, 0], true)[0]).phiDeg).toBeCloseTo(180, 9)
  })
})

