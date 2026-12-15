import type { Pt2 } from './wireTrace'

/** 明るさの画像（0〜255、行ごとに並べる） */
export interface Gray {
  w: number
  h: number
  data: Float32Array
}

/** 一辺 2r+1 の正方形の平均（積分画像で求める）。画像の外は端の画素で埋める */
function boxBlur(src: Gray, r: number): Gray {
  const { w, h, data } = src
  const W = w + 1
  const sum = new Float64Array(W * (h + 1))
  for (let y = 0; y < h; y++) {
    let row = 0
    for (let x = 0; x < w; x++) {
      row += data[y * w + x]
      sum[(y + 1) * W + x + 1] = sum[y * W + x + 1] + row
    }
  }
  const out = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r)
    const y1 = Math.min(h, y + r + 1)
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r)
      const x1 = Math.min(w, x + r + 1)
      const s = sum[y1 * W + x1] - sum[y0 * W + x1] - sum[y1 * W + x0] + sum[y0 * W + x0]
      out[y * w + x] = s / ((y1 - y0) * (x1 - x0))
    }
  }
  return { w, h, data: out }
}

/** 周り（大きくぼかした背景）よりどれだけ暗いか。床の明るさのムラを打ち消す */
export function darkness(gray: Gray, bgRadius = 15): Gray {
  const fine = boxBlur(gray, 1)
  const bg = boxBlur(fine, bgRadius)
  const out = new Float32Array(gray.w * gray.h)
  for (let i = 0; i < out.length; i++) out[i] = Math.max(0, bg.data[i] - fine.data[i])
  return { w: gray.w, h: gray.h, data: out }
}

function sample(img: Gray, x: number, y: number): number {
  if (!(x >= 0 && y >= 0 && x <= img.w - 1 && y <= img.h - 1)) return 0
  const x0 = Math.min(Math.floor(x), img.w - 2)
  const y0 = Math.min(Math.floor(y), img.h - 2)
  const fx = x - x0
  const fy = y - y0
  const i = y0 * img.w + x0
  const d = img.data
  return (d[i] * (1 - fx) + d[i + 1] * fx) * (1 - fy) + (d[i + img.w] * (1 - fx) + d[i + img.w + 1] * fx) * fy
}

function resample(pts: readonly Pt2[], step: number): Pt2[] {
  const out: Pt2[] = [pts[0]]
  let carry = 0
  for (let k = 0; k + 1 < pts.length; k++) {
    const [ax, ay] = pts[k]
    const [bx, by] = pts[k + 1]
    const len = Math.hypot(bx - ax, by - ay)
    let t = step - carry
    while (t <= len) {
      out.push([ax + ((bx - ax) * t) / len, ay + ((by - ay) * t) / len])
      t += step
    }
    carry = len - (t - step)
  }
  const last = pts[pts.length - 1]
  const tail = out[out.length - 1]
  if (Math.hypot(last[0] - tail[0], last[1] - tail[1]) > step * 0.3) out.push(last)
  return out
}

export interface SnapResult {
  /** 補正した線（dark と同じ座標） */
  points: Pt2[]
  /** 線がかすれて見つけにくかった点の番号（points の番号） */
  weak: number[]
}

export interface SnapOptions {
  /** 目印をたどる間隔 [px] */
  step?: number
  /** 目印から左右に探す幅 [px] */
  radius?: number
  /** 隣の点との横ずれ 1px あたりの重み */
  smooth?: number
}

/**
 * 手でなぞった目印に沿って、針金（周りより暗い細い線）を探す。
 * 目印の各点から直角方向に探し、隣どうしの横ずれが小さいことを条件に、暗さの合計が最大になる並びを一度に選ぶ（動的計画法）。
 */
export function snapTrace(dark: Gray, hint: readonly Pt2[], opt: SnapOptions = {}): SnapResult | null {
  const step = opt.step ?? 4
  const R = Math.round(opt.radius ?? 30)
  const lambda = opt.smooth ?? 1.5
  const maxJump = Math.max(1, Math.round(step * 0.6))
  if (hint.length < 2) return null
  const base = resample(hint, step)
  const n = base.length
  if (n < 2) return null

  const normals: Pt2[] = base.map((_, i) => {
    const a = base[Math.max(0, i - 2)]
    const b = base[Math.min(n - 1, i + 2)]
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    return [-(b[1] - a[1]) / l, (b[0] - a[0]) / l]
  })
  const M = 2 * R + 1
  const val = new Float32Array(n * M)
  for (let i = 0; i < n; i++)
    for (let o = -R; o <= R; o++) val[i * M + o + R] = sample(dark, base[i][0] + o * normals[i][0], base[i][1] + o * normals[i][1])

  const cost = new Float32Array(n * M)
  const from = new Int16Array(n * M)
  for (let o = 0; o < M; o++) cost[o] = -val[o]
  for (let i = 1; i < n; i++) {
    for (let o = 0; o < M; o++) {
      let best = Infinity
      let arg = o
      for (let d = -maxJump; d <= maxJump; d++) {
        const p = o + d
        if (p < 0 || p >= M) continue
        const c = cost[(i - 1) * M + p] + lambda * Math.abs(d)
        if (c < best) {
          best = c
          arg = p
        }
      }
      cost[i * M + o] = best - val[i * M + o]
      from[i * M + o] = arg
    }
  }
  let o = 0
  for (let k = 1; k < M; k++) if (cost[(n - 1) * M + k] < cost[(n - 1) * M + o]) o = k
  const offs = new Array<number>(n)
  for (let i = n - 1; i >= 0; i--) {
    offs[i] = o - R
    o = from[i * M + o]
  }

  let pts: Pt2[] = base.map((p, i) => [p[0] + offs[i] * normals[i][0], p[1] + offs[i] * normals[i][1]])
  const strength = offs.map((v, i) => val[i * M + v + R])
  const sorted = [...strength].sort((a, b) => a - b)
  const median = sorted[Math.floor(sorted.length / 2)]
  const thr = Math.max(4, median * 0.35)

  // 目印の端が針金の先端より手前で止まっていても、暗い線が途切れるところまで延ばす
  const extend = (line: Pt2[]): Pt2[] => {
    const out: Pt2[] = []
    const k = Math.min(line.length - 1, 4)
    let p = line[line.length - 1]
    const q0 = line[line.length - 1 - k]
    let l = Math.hypot(p[0] - q0[0], p[1] - q0[1]) || 1
    let ux = (p[0] - q0[0]) / l
    let uy = (p[1] - q0[1]) / l
    for (let it = 0; it < 40; it++) {
      let bestV = -1
      let best: Pt2 = p
      for (let s = -3; s <= 3; s++) {
        const q: Pt2 = [p[0] + ux * 2 - uy * s * 0.5, p[1] + uy * 2 + ux * s * 0.5]
        const v = sample(dark, q[0], q[1])
        if (v > bestV) {
          bestV = v
          best = q
        }
      }
      if (bestV < thr) break
      l = Math.hypot(best[0] - p[0], best[1] - p[1]) || 1
      const vx = ux * 0.7 + ((best[0] - p[0]) / l) * 0.3
      const vy = uy * 0.7 + ((best[1] - p[1]) / l) * 0.3
      const m = Math.hypot(vx, vy) || 1
      ux = vx / m
      uy = vy / m
      p = best
      out.push(p)
    }
    return out
  }
  const head = extend([...pts].reverse()).reverse()
  const tail = extend(pts)
  pts = [...head, ...pts, ...tail]
  const allStrength = [...head.map(() => thr), ...strength, ...tail.map(() => thr)]

  // 画素の段差で細かく揺れるので、前後 2 点ずつの平均でならす（両端はそのまま）
  const smooth = pts.map((p, i) => {
    if (i < 2 || i > pts.length - 3) return p
    let x = 0
    let y = 0
    for (let k = -2; k <= 2; k++) {
      x += pts[i + k][0]
      y += pts[i + k][1]
    }
    return [x / 5, y / 5] as Pt2
  })
  const weak = allStrength.map((v, i) => (v < thr ? i : -1)).filter((i) => i >= 0)
  return { points: smooth, weak }
}
