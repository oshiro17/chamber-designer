import { describe, expect, it } from 'vitest'
import { foldedAxis, foldFromParams } from './fold'
import { fitWire, refineForWire, smoothWire, type Pt2 } from './wireTrace'

const stations = (s: number[]) => s.map((v, i) => ({ index: i, s: v, outer: 50, inner: 48, mid: 49 }))

describe('fitWire', () => {
  it('まっすぐな針金なら折れ角はすべて 0 で、縮尺は全長の比', () => {
    const fit = fitWire(
      [
        [0, 0],
        [200, 0],
      ],
      [0, 100, 250, 400],
    )!
    expect(fit.mmPerPx).toBeCloseTo(2, 9)
    for (const d of fit.foldDeg) expect(d).toBeCloseTo(0, 9)
    expect(fit.vertices[2][0]).toBeCloseTo(125, 9)
  })

  it('L 字の角に測定点があれば 90° で、写真で上（y が小さい側）に曲がると正', () => {
    const trace: Pt2[] = [
      [0, 100],
      [100, 100],
      [100, 0],
    ]
    const fit = fitWire(trace, [0, 100, 200])!
    expect(fit.foldDeg[1]).toBeCloseTo(90, 9)
    const down = fitWire(
      trace.map(([x, y]) => [x, -y] as Pt2),
      [0, 100, 200],
    )!
    expect(down.foldDeg[1]).toBeCloseTo(-90, 9)
  })

  it('折れた中心軸を写真に戻すと、測定点はなぞった針金の上に乗る', () => {
    // 半径 100 の半円をなぞり、等間隔に 7 点置く
    const trace: Pt2[] = []
    for (let k = 0; k <= 180; k++) {
      const t = (k * Math.PI) / 180
      trace.push([100 - 100 * Math.cos(t), -100 * Math.sin(t)])
    }
    const S = [0, 50, 100, 150, 200, 250, 300]
    const fit = fitWire(trace, S)!
    for (const v of fit.vertices.slice(0, -1)) expect(Math.hypot(v[0] - 100, v[1])).toBeCloseTo(100, 1)
    // 折れ角で組んだ中心軸と、写真上の測定点（mm・上向きに直した座標）の形が一致する
    const st = stations(S)
    const ax = foldedAxis(
      st,
      fit.foldDeg.map((d, i) => (i > 0 ? foldFromParams('f', String(i), d >= 0 ? 0 : 180, Math.abs(d)) : undefined)),
    )
    const v0 = fit.vertices[0]
    const t0 = [fit.vertices[1][0] - v0[0], -(fit.vertices[1][1] - v0[1])]
    const a0 = Math.atan2(t0[1], t0[0])
    for (let j = 0; j < ax.starts.length; j++) {
      const v = fit.vertices[j]
      const x = (v[0] - v0[0]) * fit.mmPerPx
      const y = -(v[1] - v0[1]) * fit.mmPerPx
      // 入口の向きを +x にそろえて比べる
      const rx = x * Math.cos(-a0) - y * Math.sin(-a0)
      const ry = x * Math.sin(-a0) + y * Math.cos(-a0)
      expect(ax.starts[j][0]).toBeCloseTo(rx, 6)
      expect(ax.starts[j][1]).toBeCloseTo(ry, 6)
    }
  })

  it('出口は針金の先端に一致し、全長は針金より少し短い縮尺になる', () => {
    const trace: Pt2[] = [
      [0, 0],
      [50, 0],
      [50, -50],
    ]
    const fit = fitWire(trace, [0, 60, 100])!
    const last = fit.vertices[2]
    expect(last[0]).toBeCloseTo(50, 9)
    expect(last[1]).toBeCloseTo(-50, 9)
    expect(fit.mmPerPx).toBeGreaterThan(1)
    // 部品の長さ（測定点の間隔）は写真上の弦の長さと一致する
    const d = (a: Pt2, b: Pt2) => Math.hypot(a[0] - b[0], a[1] - b[1]) * fit.mmPerPx
    expect(d(fit.vertices[0], fit.vertices[1])).toBeCloseTo(60, 6)
    expect(d(fit.vertices[1], fit.vertices[2])).toBeCloseTo(40, 6)
  })
})

const arc = (radius: number, deg: number): Pt2[] => {
  const pts: Pt2[] = []
  for (let k = 0; k <= deg; k++) {
    const t = (k * Math.PI) / 180
    pts.push([radius * Math.sin(t), -(radius - radius * Math.cos(t))])
  }
  return pts
}

describe('refineForWire', () => {
  it('ずれが 3mm 以内になるまで区間を二等分して測定点を足す。もとの測定点は残る', () => {
    const r = refineForWire(arc(100, 180), [0, 150, 300])!
    expect(r.stationS.length).toBeGreaterThan(3)
    expect(r.stationS).toContain(150)
    expect(r.stuck).toEqual([])
    for (const d of r.fit.segDeviation) expect(d).toBeLessThanOrEqual(3)
  })

  it('部品は 25mm より短くせず、分けきれない区間は stuck に返す', () => {
    // 写真上の半径 10 の小さな輪を、全長 300mm のチャンバーで読む
    const r = refineForWire(arc(10, 300), [0, 300])!
    for (let j = 0; j + 1 < r.stationS.length; j++) expect(r.stationS[j + 1] - r.stationS[j]).toBeGreaterThanOrEqual(25)
    expect(r.stuck.length).toBeGreaterThan(0)
  })

  it('折れ角の上限を渡すと、継ぎ目の折れ角がその角度以内になるまで区間を分ける', () => {
    const loose = refineForWire(arc(300, 180), [0, 300, 600], 3, 25)!
    expect(Math.max(...loose.fit.foldDeg.map(Math.abs))).toBeGreaterThan(10)
    const r = refineForWire(arc(300, 180), [0, 300, 600], 3, 25, 0, 10)!
    expect(r.stuckFold).toEqual([])
    for (const d of r.fit.foldDeg) expect(Math.abs(d)).toBeLessThanOrEqual(10)
    for (let j = 0; j + 1 < r.stationS.length; j++) expect(r.stationS[j + 1] - r.stationS[j]).toBeGreaterThanOrEqual(25)
  })

  it('まっすぐなら測定点は足さない', () => {
    const r = refineForWire(
      [
        [0, 0],
        [100, 0],
        [200, 0],
      ],
      [0, 400],
    )!
    expect(r.stationS).toEqual([0, 400])
  })
})

describe('smoothWire', () => {
  // 全長 1000mm を 1px = 1mm で読む、振幅 4mm・間隔 20mm のゴツゴツがある直線
  const bumpy: Pt2[] = []
  for (let x = 0; x <= 1000; x += 2) bumpy.push([x, 4 * Math.sin((2 * Math.PI * x) / 20)])

  it('両端は動かさない', () => {
    const sm = smoothWire(bumpy, 1000, 50)
    expect(sm[0]).toEqual(bumpy[0])
    expect(sm[sm.length - 1]).toEqual(bumpy[bumpy.length - 1])
  })

  it('50mm 幅でならすと、細かいゴツゴツでは測定点を足さない', () => {
    expect(refineForWire(bumpy, [0, 500, 1000], 3, 25, 0)!.stationS.length).toBeGreaterThan(3)
    const r = refineForWire(bumpy, [0, 500, 1000], 3, 25, 50)!
    expect(r.stationS).toEqual([0, 500, 1000])
    expect(r.stuck).toEqual([])
  })

  it('大きな曲がりはならしても残る', () => {
    const total = (smoothMm: number) => refineForWire(arc(300, 180), [0, 300, 600], 3, 25, smoothMm)!.fit.foldDeg.reduce((a, b) => a + b, 0)
    expect(Math.abs(total(50) - total(0))).toBeLessThan(5)
  })
})

describe('入口と出口の入れ替え', () => {
  it('なぞった順を逆にすると、同じ形でも曲がる向きの符号が逆になる', () => {
    const trace: Pt2[] = [
      [0, 100],
      [100, 100],
      [100, 0],
    ]
    expect(fitWire(trace, [0, 100, 200])!.foldDeg[1]).toBeCloseTo(90, 9)
    expect(fitWire([...trace].reverse(), [0, 100, 200])!.foldDeg[1]).toBeCloseTo(-90, 9)
  })
})

