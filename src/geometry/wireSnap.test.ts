import { describe, expect, it } from 'vitest'
import { darkness, detectWire, snapTrace, type Gray } from './wireSnap'
import type { Pt2 } from './wireTrace'

/** 灰色の床に、太さ 4px の暗い曲線（中心 y = cy + amp·sin(x/period)）を x0〜x1 に描く */
function canvas(w: number, h: number, curve: (x: number) => number, x0: number, x1: number): Gray {
  const data = new Float32Array(w * h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      // 床の明るさのムラ（左から右へ暗くなる）
      const floor = 170 - (x / w) * 50
      const on = x >= x0 && x <= x1 && Math.abs(y - curve(x)) <= 2
      data[y * w + x] = on ? 60 : floor
    }
  return { w, h, data }
}

const curve = (x: number) => 150 + 50 * Math.sin(x / 60)

describe('snapTrace', () => {
  it('目印を 10px ずらしてなぞっても、針金の中心から 1.5px 以内に戻る', () => {
    const img = darkness(canvas(400, 300, curve, 20, 380))
    const hint: Pt2[] = []
    for (let x = 30; x <= 370; x += 40) hint.push([x, curve(x) + 10])
    const r = snapTrace(img, hint)!
    for (const [x, y] of r.points) if (x > 25 && x < 375) expect(Math.abs(y - curve(x))).toBeLessThan(1.5)
    expect(r.weak).toEqual([])
  })

  it('目印が先端の手前で止まっていても、線が途切れるところまで延ばす', () => {
    const img = darkness(canvas(400, 300, curve, 20, 380))
    const hint: Pt2[] = []
    for (let x = 60; x <= 340; x += 40) hint.push([x, curve(x) - 6])
    const r = snapTrace(img, hint)!
    const xs = r.points.map((p) => p[0])
    expect(Math.min(...xs)).toBeLessThan(25)
    expect(Math.max(...xs)).toBeGreaterThan(375)
    expect(Math.min(...xs)).toBeGreaterThan(14)
    expect(Math.max(...xs)).toBeLessThan(386)
  })

  it('目印の近くに線がない区間はかすれとして返す', () => {
    const img = darkness(canvas(400, 300, curve, 20, 200))
    const hint: Pt2[] = []
    for (let x = 30; x <= 370; x += 40) hint.push([x, curve(x)])
    const r = snapTrace(img, hint)!
    expect(r.weak.length).toBeGreaterThan(10)
  })
})

describe('detectWire', () => {
  it('タップなしで、床の汚れより長い針金を見つける', () => {
    const g = canvas(400, 300, curve, 20, 380)
    // 短い汚れの線と、大きめの黒い塊
    for (let x = 50; x < 90; x++) for (let y = 40; y < 43; y++) g.data[y * 400 + x] = 50
    for (let x = 300; x < 340; x++) for (let y = 250; y < 290; y++) g.data[y * 400 + x] = 30
    const pts = detectWire(darkness(g))!
    const xs = pts.map((p) => p[0])
    expect(Math.min(...xs)).toBeLessThan(30)
    expect(Math.max(...xs)).toBeGreaterThan(370)
    for (const [x, y] of pts) if (x > 25 && x < 375) expect(Math.abs(y - curve(x))).toBeLessThan(2)
  })

  it('針金らしい線がなければ null', () => {
    const g = canvas(400, 300, curve, 0, -1)
    expect(detectWire(darkness(g))).toBeNull()
  })
})
