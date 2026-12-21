/** 写真上の座標 [px]（右が +x、下が +y） */
export type Pt2 = readonly [number, number]

const DEG = 180 / Math.PI

export function polylineLength(pts: readonly Pt2[]): number {
  let l = 0
  for (let k = 0; k + 1 < pts.length; k++) l += Math.hypot(pts[k + 1][0] - pts[k][0], pts[k + 1][1] - pts[k][1])
  return l
}

export interface WireFit {
  /** 写真 1px あたりの mm */
  mmPerPx: number
  /** 各測定点の位置（写真の座標 [px]） */
  vertices: Pt2[]
  /** 各測定点での折れ角 [deg]。写真で見て反時計回りが正。先頭と末尾は 0 */
  foldDeg: number[]
  /** 各区間で、針金がまっすぐな部品から最も離れる距離 [mm] */
  segDeviation: number[]
}

/** 点 c を中心とする半径 r の円と、線分 a→b の交点のうち、u ≥ uMin で最も先のもの */
function exitParam(a: Pt2, b: Pt2, c: Pt2, r: number, uMin: number): number | null {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const fx = a[0] - c[0]
  const fy = a[1] - c[1]
  const A = dx * dx + dy * dy
  if (A === 0) return null
  const B = 2 * (fx * dx + fy * dy)
  const C = fx * fx + fy * fy - r * r
  const disc = B * B - 4 * A * C
  if (disc < 0) return null
  const u = (-B + Math.sqrt(disc)) / (2 * A)
  return u >= uMin - 1e-12 && u <= 1 + 1e-12 ? Math.max(u, uMin) : null
}

function distToSegment(p: Pt2, a: Pt2, b: Pt2): number {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const l2 = dx * dx + dy * dy
  const u = l2 === 0 ? 0 : Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2))
  return Math.hypot(p[0] - a[0] - u * dx, p[1] - a[1] - u * dy)
}

/** 入口から順に、前の測定点から区間の長さだけ離れた針金上の点を次の測定点にする。届かなければ null */
function walk(trace: readonly Pt2[], stationS: readonly number[], mmPerPx: number): { vertices: Pt2[]; params: number[] } | null {
  const vertices: Pt2[] = [trace[0]]
  // 各測定点がなぞり線のどこにあるか（線分の番号 + 線分内の比率）
  const params = [0]
  // 針金上の現在位置（線分の番号と線分内の比率）
  let k = 0
  let u = 0
  for (let j = 1; j < stationS.length; j++) {
    const prev = vertices[j - 1]
    const r = (stationS[j] - stationS[j - 1]) / mmPerPx
    let found: Pt2 | null = null
    while (k < trace.length - 1) {
      const e = exitParam(trace[k], trace[k + 1], prev, r, u)
      if (e !== null) {
        u = e
        found = [trace[k][0] + u * (trace[k + 1][0] - trace[k][0]), trace[k][1] + u * (trace[k + 1][1] - trace[k][1])]
        break
      }
      k++
      u = 0
    }
    if (!found) return null
    vertices.push(found)
    params.push(k + u)
  }
  return { vertices, params }
}

/**
 * なぞった針金に測定点を載せ、各測定点での折れ角を求める。
 * 部品の端（測定点）はすべて針金の上に乗り、入口と出口は針金の両端に一致するように縮尺を決める。
 * 部品はまっすぐなので、曲がった針金の長さよりチャンバーの全長が少し短い縮尺になる。
 */
export function fitWire(trace: readonly Pt2[], stationS: readonly number[]): WireFit | null {
  const n = stationS.length
  const wireLen = polylineLength(trace)
  const total = stationS[n - 1] - stationS[0]
  if (trace.length < 2 || n < 2 || !(wireLen > 0) || !(total > 0)) return null
  const tip = trace[trace.length - 1]
  if (Math.hypot(tip[0] - trace[0][0], tip[1] - trace[0][1]) === 0) return null

  // 縮尺が大きいほど区間は写真上で短くなり、最後まで針金に収まる。収まる最小の縮尺を二分法で求める
  let lo = total / wireLen
  if (walk(trace, stationS, lo)) lo *= 0.999
  let hi = lo
  while (!walk(trace, stationS, hi)) {
    hi *= 2
    if (hi > lo * 1e6) return null
  }
  for (let it = 0; it < 60; it++) {
    const mid = (lo + hi) / 2
    if (walk(trace, stationS, mid)) hi = mid
    else lo = mid
  }
  const mmPerPx = hi
  const { vertices, params } = walk(trace, stationS, mmPerPx)!
  vertices[n - 1] = tip
  params[n - 1] = trace.length - 1

  const foldDeg = vertices.map((_, j) => {
    if (j === 0 || j === n - 1) return 0
    const ax = vertices[j][0] - vertices[j - 1][0]
    const ay = vertices[j][1] - vertices[j - 1][1]
    const bx = vertices[j + 1][0] - vertices[j][0]
    const by = vertices[j + 1][1] - vertices[j][1]
    // 写真の y は下向きなので、上向きに直してから符号付きの角度を取る
    return Math.atan2(-(ax * by - ay * bx), ax * bx + ay * by) * DEG
  })

  // 区間の両端の間にあるタップ点が、まっすぐな部品からどれだけ離れているか
  const segDeviation = vertices.slice(1).map((b, j) => {
    const a = vertices[j]
    let d = 0
    for (let m = Math.ceil(params[j]); m <= params[j + 1] && m < trace.length; m++) d = Math.max(d, distToSegment(trace[m], a, b))
    return d * mmPerPx
  })

  return { mmPerPx, vertices, foldDeg, segDeviation }
}

/** 線を step [px] ごとの等間隔の点に置き直す。両端は残す */
function resampleEven(pts: readonly Pt2[], step: number): Pt2[] {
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
  else out[out.length - 1] = last
  return out
}

/** 針金の線を道のりに沿って幅 windowMm [mm] の移動平均でならす。端に近いほど幅を縮め、両端は動かさない */
export function smoothWire(trace: readonly Pt2[], totalMm: number, windowMm: number): Pt2[] {
  const wireLen = polylineLength(trace)
  if (trace.length < 2 || !(wireLen > 0) || !(totalMm > 0) || !(windowMm > 0)) return [...trace]
  const halfPx = (windowMm / 2) * (wireLen / totalMm)
  const pts = resampleEven(trace, halfPx / 10)
  const m = pts.length
  const k = 10
  const cx = [0]
  const cy = [0]
  for (const [x, y] of pts) {
    cx.push(cx[cx.length - 1] + x)
    cy.push(cy[cy.length - 1] + y)
  }
  return pts.map((p, i) => {
    const w = Math.min(k, i, m - 1 - i)
    if (w === 0) return p
    const c = 2 * w + 1
    return [(cx[i + w + 1] - cx[i - w]) / c, (cy[i + w + 1] - cy[i - w]) / c] as Pt2
  })
}

export interface WireRefine {
  /** 点を足したあとの測定点の位置 s [mm] */
  stationS: number[]
  fit: WireFit
  /** 計算に使った、ならしたあとの線（写真の座標） */
  trace: Pt2[]
  /** ずれが残っているが、部品が短くなりすぎるため分けなかった区間の番号 */
  stuck: number[]
  /** 折れ角が maxFoldDeg を超えたままの測定点の番号 */
  stuckFold: number[]
}

/**
 * 針金の線を smoothMm [mm] 幅でならしてから、ずれが tol [mm] を超える区間と、端の折れ角が maxFoldDeg を超える区間を
 * 等分して測定点を足し、読み取り直すことを繰り返す。部品は、ずれで分けるときは minLen、折れ角で分けるときは minFoldLen [mm] より短くしない
 */
export function refineForWire(
  raw: readonly Pt2[],
  stationS: readonly number[],
  tol = 3,
  minLen = 25,
  smoothMm = 0,
  maxFoldDeg = Infinity,
  minFoldLen = minLen,
  maxRounds = 24,
): WireRefine | null {
  const trace = smoothMm > 0 ? smoothWire(raw, stationS[stationS.length - 1] - stationS[0], smoothMm) : [...raw]
  let s = [...stationS]
  let fit = fitWire(trace, s)
  if (!fit) return null
  for (let round = 0; round < maxRounds; round++) {
    const f = fit.foldDeg
    // 区間を何等分するか。折れ角が大きいほど細かく分ける（折れ角は両隣の部品の長さにほぼ比例する）。部品は minLen より短くしない
    const parts = fit.segDeviation.map((d, j) => {
      const fold = Math.max(Math.abs(f[j]), Math.abs(f[j + 1]))
      const len = s[j + 1] - s[j]
      const byFold = fold > maxFoldDeg ? Math.min(Math.max(2, Math.ceil(fold / (maxFoldDeg * 0.9))), Math.floor(len / minFoldLen)) : 1
      const byDev = d > tol && len / 2 >= minLen ? 2 : 1
      return Math.max(1, byFold, byDev)
    })
    if (parts.every((n) => n === 1)) break
    const next: number[] = []
    for (let j = 0; j < s.length; j++) {
      next.push(s[j])
      for (let k = 1; k < (parts[j] ?? 1); k++) next.push(s[j] + ((s[j + 1] - s[j]) * k) / parts[j])
    }
    const nf = fitWire(trace, next)
    if (!nf) break
    s = next
    fit = nf
  }
  const stuck = fit.segDeviation.map((d, j) => (d > tol ? j : -1)).filter((j) => j >= 0)
  const stuckFold = fit.foldDeg.map((d, j) => (Math.abs(d) > maxFoldDeg ? j : -1)).filter((j) => j >= 0)
  return { stationS: s, fit, trace, stuck, stuckFold }
}
