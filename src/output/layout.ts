import type { FabPiece } from '../geometry/segmentation'
import type { Pt, UnrolledPiece } from '../geometry/unroll'
import { dot, type Vec3 } from '../geometry/vec3'

/** 1mm = 72/25.4 pt（PDF の 1pt = 1/72 inch） */
export const MM_TO_PT = 72 / 25.4
export const mmToPt = (mm: number): number => mm * MM_TO_PT

export const A3 = { long: 420, short: 297 }

export interface PrintSettings {
  orientation: 'landscape' | 'portrait'
  /** プリンターの印刷可能領域を考えた余白 [mm] */
  margin: number
  /** タイル分割したときのページ間の重なり幅 [mm] */
  overlap: number
  /** 透かしの文字。未指定なら保存した名前を使う */
  watermark?: string
  /** 透かしの濃さ（0 = 白、1 = 黒） */
  watermarkShade?: number
  /** 部分編集した設計で、all = 全部品、edited = 編集した部品だけを印刷する。未指定は edited */
  scope?: 'all' | 'edited'
}

export type Layer = 'cut' | 'mark' | 'guide' | 'frame' | 'info' | 'watermark'

export interface LineItem {
  kind: 'line'
  pts: Pt[]
  closed?: boolean
  width: number
  dash?: number[]
  layer: Layer
}

export interface TextItem {
  kind: 'text'
  x: number
  y: number
  text: string
  size: number
  anchor: 'start' | 'middle' | 'end'
  layer: Layer
  /** 文字の回転 [deg]。ページ座標（y 下向き）で正の値は時計回り。図形と一緒に回したときに付く */
  angle?: number
  /** 透かしの濃さ（0 = 白、1 = 黒）。layer が watermark のときだけ使う */
  shade?: number
  bold?: boolean
}

export type DrawItem = LineItem | TextItem

export interface Page {
  index: number
  width: number
  height: number
  items: DrawItem[]
  title: string
}

/** PDF の標準フォント（WinAnsi）で書けない文字（日本語など）を消し、空白を詰める */
export const printable = (t: string): string =>
  t
    .replace(/[^\x20-\x7e\u00b0]/g, '')
    .replace(/ {2,}/g, ' ')
    .trim()

/** 透かしの濃さの初期値 */
export const WM_SHADE = 0.18

const CUT_W = 0.35
const MARK_W = 0.25
const FOOTER = 16
const PAD = 6

/** 部品 1 つ分の図形。座標は mm、原点は左上、y は下向き（外側から見た向き） */
/** 継ぎ目での管の折れ角 [deg]。切断面の法線は前後の軸の二等分なので、軸との角度の 2 倍になる */
export function foldAngleDeg(dir: Vec3, n: Vec3): number {
  return (2 * Math.acos(Math.min(1, Math.max(-1, dot(dir, n)))) * 180) / Math.PI
}

/**
 * 部品 1 つ分の図形。座標は mm、原点は左上、y は下向き（外側から見た向き）。
 * 中央にチャンバー名・エンジン側からの部品番号・次の部品との折れ角を、部品の大きさに合わせて重ならないように置く
 */
export function pieceDrawing(u: UnrolledPiece, fab: FabPiece, name = '', watermark = '', watermarkShade = WM_SHADE): Drawing {
  const H = u.bbox.maxY
  const f = (p: Pt): Pt => [p[0], H - p[1]]
  const items: DrawItem[] = []
  items.push({ kind: 'line', pts: u.outline.map(f), closed: true, width: CUT_W, layer: 'cut' })
  if (u.seamLine) items.push({ kind: 'line', pts: u.seamLine.map(f), width: MARK_W, dash: [3, 2], layer: 'guide' })

  for (const m of u.marks) {
    items.push({ kind: 'line', pts: [f(m.at0), f(m.at1)], width: 0.15, dash: [1.5, 2.5], layer: 'guide' })
    items.push({ kind: 'line', pts: [f(m.at0), f(m.in0)], width: MARK_W, layer: 'mark' })
    items.push({ kind: 'line', pts: [f(m.at1), f(m.in1)], width: MARK_W, layer: 'mark' })
    const l0 = f(m.in0)
    const l1 = f(m.in1)
    items.push({ kind: 'text', x: l0[0] + 1.2, y: l0[1] - 1, text: m.label, size: 3, anchor: 'start', layer: 'mark' })
    items.push({ kind: 'text', x: l1[0] + 1.2, y: l1[1] + 3.5, text: m.label, size: 3, anchor: 'start', layer: 'mark' })
  }

  const n = u.edge0.length - 1
  const mid0 = f(u.edge0[Math.floor(n / 2)])
  const mid1 = f(u.edge1[Math.floor(n / 2)])
  const cx = (mid0[0] + mid1[0]) / 2
  const cy = (mid0[1] + mid1[1]) / 2
  const no = fab.label

  // 中央の文字のまとまり。上下は切り口の文字と A〜D の印の分を空け、左右は短いほうの切り口の弦の長さに収める
  // 前後の部品との折れ角。0 に近ければまっすぐつなぐ
  const foldIn = fab.prevLabel ? foldAngleDeg(fab.dir, fab.n0) : 0
  const fold = fab.nextLabel ? foldAngleDeg(fab.dir, fab.n1) : 0
  const rows: { text: string; size: number; circle?: boolean }[] = []
  if (printable(name)) rows.push({ text: printable(name), size: 7 })
  rows.push({ text: no, size: 16, circle: true })
  if (fab.prevLabel && foldIn > 0.05) rows.push({ text: `${foldIn.toFixed(1)}\u00b0 to PART ${fab.prevLabel}`, size: 5 })
  if (fab.nextLabel && fold > 0.05) rows.push({ text: `${fold.toFixed(1)}\u00b0 to PART ${fab.nextLabel}`, size: 5 })
  rows.push({ text: `L ${fab.length.toFixed(1)}  OD ${fab.d0Outer.toFixed(1)}-${fab.d1Outer.toFixed(1)}`, size: 2.6 })
  const rowH = (r: (typeof rows)[number]) => (r.circle ? r.size * 1.6 + 2 : r.size * 1.35)
  const rowW = (r: (typeof rows)[number]) => (r.circle ? r.size * 1.6 : r.text.length * r.size * 0.58)
  const chord = (e: Pt[]) => Math.hypot(e[n][0] - e[0][0], e[n][1] - e[0][1])
  const band = mid0[1] - mid1[1]
  const availH = Math.max(0, band - 2 * Math.min(7, band * 0.25))
  const availW = Math.min(chord(u.edge0), chord(u.edge1), u.bbox.maxX) * 0.8
  // 縦に積む並べ方と、背の低い部品向けに横一列に並べる並べ方のうち、大きく書けるほうを使う
  const GAP = 4
  const stackH = rows.reduce((a, r) => a + rowH(r), 0)
  const stackW = Math.max(...rows.map(rowW))
  const lineW = rows.reduce((a, r) => a + rowW(r), 0) + GAP * (rows.length - 1)
  const lineH = Math.max(...rows.map(rowH))
  const kStack = Math.min(1, availH / stackH, availW / stackW)
  const kLine = Math.min(1, availH / lineH, availW / lineW)
  const horizontal = kLine > kStack
  const k = horizontal ? kLine : kStack
  const maxW = horizontal ? lineW : stackW
  const drawRow = (r: (typeof rows)[number], x: number, top: number, anchor: TextItem['anchor']) => {
    const size = r.size * k
    if (r.circle) {
      const rad = (r.size * 1.6 * k) / 2
      const ccx = anchor === 'start' ? x + rad : x
      const ccy = top + rad + k
      const circle: Pt[] = []
      for (let i = 0; i < 48; i++) circle.push([ccx + rad * Math.cos((2 * Math.PI * i) / 48), ccy + rad * Math.sin((2 * Math.PI * i) / 48)])
      items.push({ kind: 'line', pts: circle, closed: true, width: 0.6, layer: 'info' })
      const ns = size * (r.text.length >= 2 ? 0.75 : 1)
      items.push({ kind: 'text', x: ccx, y: ccy + ns * 0.36, text: r.text, size: ns, anchor: 'middle', layer: 'info' })
    } else {
      items.push({ kind: 'text', x, y: top + size * 1.05, text: r.text, size, anchor, layer: 'info' })
    }
  }
  if (horizontal) {
    let x = cx - (lineW * k) / 2
    for (const r of rows) {
      drawRow(r, x, cy - (rowH(r) * k) / 2, 'start')
      x += (rowW(r) + GAP) * k
    }
  } else {
    let y = cy - (stackH * k) / 2
    for (const r of rows) {
      drawRow(r, cx, y, 'middle')
      y += rowH(r) * k
    }
  }

  // 流れ方向（排気側）を示す矢印。y が小さい方向が排気側。中央の文字の右に入る場合だけ描く
  const ax = cx + (maxW * k) / 2 + 6
  const arrow = ax + 3 < cx + availW / 2 + 6
  // 透かしはほかの線や文字の下に描く
  items.unshift(...watermarkItems(u.outline.map(f), printable(watermark), watermarkShade))
  if (arrow) {
    const ay0 = cy + 6
    const ay1 = cy - 6
    items.push({ kind: 'line', pts: [[ax, ay0], [ax, ay1]], width: MARK_W, layer: 'info' })
    items.push({ kind: 'line', pts: [[ax - 1.5, ay1 + 2.5], [ax, ay1], [ax + 1.5, ay1 + 2.5]], width: MARK_W, layer: 'info' })
    items.push({ kind: 'text', x: ax, y: ay1 - 1.5, text: 'FLOW', size: 2.5, anchor: 'middle', layer: 'info' })
  }

  // 切り口ごとに、つなぐ部品との折れ角（BEND）と、切り口が軸の直角から傾く角度（CUT = 折れ角の半分）を書く
  const angles = (deg: number) => (deg > 0.05 ? `  BEND ${deg.toFixed(1)}\u00b0  CUT ${(deg / 2).toFixed(1)}\u00b0` : '  STRAIGHT')
  const j = fab.index + 1
  const t0 = fab.prevLabel ? `J${j} to PART ${fab.prevLabel}${angles(foldIn)}` : 'J1 ENGINE'
  const t1 = fab.nextLabel ? `J${j + 1} to PART ${fab.nextLabel}${angles(fold)}` : `J${j + 1} OUTLET`
  items.push({ kind: 'text', x: mid0[0], y: mid0[1] - 2, text: t0, size: 2.6, anchor: 'middle', layer: 'info' })
  items.push({ kind: 'text', x: mid1[0], y: mid1[1] + 4.5, text: t1, size: 2.6, anchor: 'middle', layer: 'info' })

  return { items, w: u.bbox.maxX, h: H, label: no }
}

function insidePolygon([x, y]: Pt, poly: readonly Pt[]): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]
    const [xj, yj] = poly[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

function distToPolygon([x, y]: Pt, poly: readonly Pt[]): number {
  let d = Infinity
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[j]
    const dx = poly[i][0] - ax
    const dy = poly[i][1] - ay
    const l2 = dx * dx + dy * dy
    const t = l2 === 0 ? 0 : Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / l2))
    d = Math.min(d, Math.hypot(x - ax - t * dx, y - ay - t * dy))
  }
  return d
}

/** 透かしの文字の高さ [mm]。大きいほうから試し、3 つ以上入る最初の大きさを使う */
const WM_SIZES = [12, 9, 6]
/** 右上がりに傾ける角度 [deg]（ページ座標では反時計回りなので負） */
const WM_ANGLE = -20
const WM_EDGE = 2

/** 太字の透かしを斜めに傾け、互い違いの格子で輪郭の内側に敷き詰める。輪郭からはみ出す位置は飛ばす */
function watermarkItems(outline: readonly Pt[], text: string, shade: number): DrawItem[] {
  if (!text || outline.length < 3) return []
  const xs = outline.map((p) => p[0])
  const ys = outline.map((p) => p[1])
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const a = (WM_ANGLE * Math.PI) / 180
  const c = Math.cos(a)
  const sn = Math.sin(a)
  let best: DrawItem[] = []
  for (const size of WM_SIZES) {
    const w = text.length * size * 0.68
    const dx = w + size * 2.5
    const dy = size * 3.5
    // 文字の中央下（基準点）から見た、傾けたあとの文字の四隅
    const corners = (
      [
        [-w / 2, 0],
        [w / 2, 0],
        [-w / 2, -size * 0.75],
        [w / 2, -size * 0.75],
      ] as Pt[]
    ).map(([px, py]): Pt => [px * c - py * sn, px * sn + py * c])
    // 部品の中心に 1 つ来るように格子をそろえる
    const x0 = (minX + maxX) / 2
    const y0 = (minY + maxY) / 2 + size * 0.375
    const out: DrawItem[] = []
    for (let row = Math.floor((minY - y0) / dy); y0 + row * dy <= maxY + size; row++) {
      const y = y0 + row * dy
      const shift = Math.abs(row) % 2 ? dx / 2 : 0
      for (let x = x0 + shift + Math.floor((minX - x0 - shift) / dx) * dx; x <= maxX; x += dx) {
        if (!corners.every(([qx, qy]) => insidePolygon([x + qx, y + qy], outline) && distToPolygon([x + qx, y + qy], outline) >= WM_EDGE)) continue
        out.push({ kind: 'text', x, y, text, size, anchor: 'middle', layer: 'watermark', shade, bold: true, angle: WM_ANGLE })
      }
    }
    if (out.length >= 3) return out
    if (out.length > best.length) best = out
  }
  return best
}

/** 線分を矩形でクリップする（Liang-Barsky） */
function clipSegment(a: Pt, b: Pt, x0: number, y0: number, x1: number, y1: number): [Pt, Pt] | null {
  let t0 = 0
  let t1 = 1
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const p = [-dx, dx, -dy, dy]
  const q = [a[0] - x0, x1 - a[0], a[1] - y0, y1 - a[1]]
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i] < 0) return null
    } else {
      const r = q[i] / p[i]
      if (p[i] < 0) t0 = Math.max(t0, r)
      else t1 = Math.min(t1, r)
      if (t0 > t1) return null
    }
  }
  return [
    [a[0] + t0 * dx, a[1] + t0 * dy],
    [a[0] + t1 * dx, a[1] + t1 * dy],
  ]
}

export function clipItems(items: DrawItem[], x0: number, y0: number, x1: number, y1: number): DrawItem[] {
  const out: DrawItem[] = []
  for (const it of items) {
    if (it.kind === 'text') {
      if (it.x >= x0 && it.x <= x1 && it.y >= y0 && it.y <= y1) out.push(it)
      continue
    }
    const pts = it.closed ? [...it.pts, it.pts[0]] : it.pts
    let run: Pt[] = []
    const flush = () => {
      if (run.length > 1) out.push({ ...it, pts: run, closed: false })
      run = []
    }
    for (let i = 0; i + 1 < pts.length; i++) {
      const seg = clipSegment(pts[i], pts[i + 1], x0, y0, x1, y1)
      if (!seg) {
        flush()
        continue
      }
      const last = run[run.length - 1]
      if (last && Math.hypot(last[0] - seg[0][0], last[1] - seg[0][1]) < 1e-9) run.push(seg[1])
      else {
        flush()
        run = [seg[0], seg[1]]
      }
      if (seg[1][0] !== pts[i + 1][0] || seg[1][1] !== pts[i + 1][1]) flush()
    }
    flush()
  }
  return out
}

const translate = (items: DrawItem[], dx: number, dy: number): DrawItem[] =>
  items.map((it) => (it.kind === 'text' ? { ...it, x: it.x + dx, y: it.y + dy } : { ...it, pts: it.pts.map(([x, y]) => [x + dx, y + dy] as Pt) }))

export function pageSize(s: PrintSettings): { width: number; height: number } {
  return s.orientation === 'landscape' ? { width: A3.long, height: A3.short } : { width: A3.short, height: A3.long }
}

/** 右下に実寸確認用の 1cm の物差し（1mm 目盛り）、左下にページ情報 */
function footer(width: number, height: number, margin: number, label: string): DrawItem[] {
  const y = height - margin - 5
  const x = width - margin - 10
  const items: DrawItem[] = [
    { kind: 'line', pts: [[x, y], [x + 10, y]], width: 0.2, layer: 'frame' },
  ]
  for (let i = 0; i <= 10; i++) {
    const t = i === 0 || i === 10 ? 4 : i === 5 ? 3 : 1.5
    items.push({ kind: 'line', pts: [[x + i, y], [x + i, y - t]], width: 0.15, layer: 'frame' })
  }
  items.push({ kind: 'text', x: x + 5, y: y + 3.5, text: '1 cm', size: 2.6, anchor: 'middle', layer: 'frame' })
  items.push({ kind: 'text', x: x - 3, y: y, text: 'Print at 100% (Actual size)', size: 2.6, anchor: 'end', layer: 'frame' })
  items.push({ kind: 'text', x: margin, y: y, text: label, size: 2.6, anchor: 'start', layer: 'frame' })
  items.push({ kind: 'line', pts: [[margin, height - margin - FOOTER + 2], [width - margin, height - margin - FOOTER + 2]], width: 0.1, dash: [1, 1], layer: 'frame' })
  return items
}

interface Drawing {
  items: DrawItem[]
  w: number
  h: number
  /** 部品番号。ページの見出しに使う */
  label?: string
}

/** 図形を原点まわりに回して、左上が (0, 0) に来るよう平行移動する。文字も同じ角度だけ回すので、丸と番号などの位置関係は崩れない */
export function rotateDrawing(d: Drawing, deg: number): Drawing {
  if (deg === 0) return d
  const a = (deg * Math.PI) / 180
  const c = Math.cos(a)
  const sn = Math.sin(a)
  const rot = ([x, y]: Pt): Pt => [x * c - y * sn, x * sn + y * c]
  const items = d.items.map((it) => (it.kind === 'text' ? { ...it, ...xy(rot([it.x, it.y])), angle: (it.angle ?? 0) + deg } : { ...it, pts: it.pts.map(rot) }))
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const it of items) {
    if (it.kind !== 'line') continue
    for (const [x, y] of it.pts) {
      minX = Math.min(minX, x)
      minY = Math.min(minY, y)
      maxX = Math.max(maxX, x)
      maxY = Math.max(maxY, y)
    }
  }
  return { items: translate(items, -minX, -minY), w: maxX - minX, h: maxY - minY }
}
const xy = ([x, y]: Pt) => ({ x, y })

/** 試す回転角。まずはそのまま、次に 90°、それでも入らなければ 3° 刻みで探す */
const ANGLES = [0, 90, ...Array.from({ length: 59 }, (_, i) => 3 * (i + 1)).filter((a) => a !== 90)]

function fitAngle(d: Drawing, W: number, H: number, pad = MIN_PAD): Drawing | null {
  for (const a of ANGLES) {
    const r = rotateDrawing(d, a)
    if (r.w + 2 * pad <= W && r.h + 2 * pad <= H) return r
  }
  return null
}

interface Block extends Drawing {
  piece: number
  /** 周囲の余白。用紙ぎりぎりの部品は余白を詰めて 1 ページに収める */
  pad: number
}

const MIN_PAD = 1
/** 1 ページに収めるために詰めてよい余白の下限 [mm]。プリンターが印刷できない端の幅より広くする */
const MIN_MARGIN = 5

/**
 * 長さ total を n 等分し、各ページに載せる範囲 [a, b] を返す。隣のページとは overlap だけ重ねる。
 * 1 ページに入るときは、用紙の中央に来るよう前後に空きを付ける
 */
function evenWindows(total: number, size: number, overlap: number): [number, number][] {
  if (total <= size) return [[(total - size) / 2, (total + size) / 2]]
  const n = Math.ceil(total / (size - overlap))
  const seg = total / n
  return Array.from({ length: n }, (_, i) => [i * seg - (i > 0 ? overlap / 2 : 0), (i + 1) * seg + (i < n - 1 ? overlap / 2 : 0)])
}

/**
 * 部品をA3ページへ割り付ける。
 * 1. 下の帯（ページ情報と物差し）にかからずに入る部品は、棚詰めでまとめる（入らなければ回転も試す）
 * 2. 下の帯に重なれば入る部品は、1 ページに 1 部品で置く
 * 3. 指定の向きで入らなければ、そのページだけ縦横を入れ替えて 1 ページに収める
 * 4. それでも入らなければ、そのページだけ余白を MIN_MARGIN まで詰めて 1 ページに収める
 * 5. それでも入らない部品は、ページ数で均等に分けて重なり幅を付け、重なり部分に合わせマーク（+）を置く
 */
export function layoutPages(drawings: Drawing[], s: PrintSettings): Page[] {
  const { width, height } = pageSize(s)
  const W = width - 2 * s.margin
  const H = height - 2 * s.margin - FOOTER
  const Hfull = height - 2 * s.margin
  const m = s.margin
  const alt: PrintSettings = { ...s, orientation: s.orientation === 'landscape' ? 'portrait' : 'landscape' }
  const altSize = pageSize(alt)
  const pages: { items: DrawItem[]; title: string; turned?: boolean; margin?: number }[] = []
  const lab = (i: number) => drawings[i]?.label ?? String(i + 1)
  const fits: Block[] = []
  const big: Block[] = []
  const single = (b: Drawing, i: number, pw: number, ph: number, turned: boolean, mm = m) => {
    const w = pw - 2 * mm
    const h = ph - 2 * mm
    pages.push({ items: translate(b.items, mm + (w - b.w) / 2, mm + (h - b.h) / 2), title: `PART ${lab(i)}`, turned, margin: mm })
  }
  drawings.forEach((d0, i) => {
    const a = fitAngle(d0, W, H)
    if (a) {
      fits.push({ ...a, piece: i, pad: Math.max(MIN_PAD, Math.min(PAD, (W - a.w) / 2, (H - a.h) / 2)) })
      return
    }
    const b = fitAngle(d0, W, Hfull, 0)
    if (b) {
      single(b, i, width, height, false)
      return
    }
    const c = fitAngle(d0, altSize.width - 2 * m, altSize.height - 2 * m, 0)
    if (c) {
      single(c, i, altSize.width, altSize.height, true)
      return
    }
    // 余白を 1mm ずつ詰めて、入る中で最も広い余白を使う
    for (let mm = Math.floor(m) - 1; mm >= MIN_MARGIN; mm--) {
      const d = fitAngle(d0, width - 2 * mm, height - 2 * mm, 0)
      if (d) return single(d, i, width, height, false, mm)
      const e = fitAngle(d0, altSize.width - 2 * mm, altSize.height - 2 * mm, 0)
      if (e) return single(e, i, altSize.width, altSize.height, true, mm)
    }
    // 均等分割のページ数が最も少ない向きを選ぶ
    let best: Drawing = d0
    let bestN = Infinity
    for (const ang of ANGLES) {
      const r = rotateDrawing(d0, ang)
      const n = evenWindows(r.w + 2 * PAD, W, s.overlap).length * evenWindows(r.h + 2 * PAD, H, s.overlap).length
      if (n < bestN) {
        best = r
        bestN = n
      }
    }
    big.push({ ...best, piece: i, pad: PAD })
  })

  fits.sort((a, b) => b.h - a.h)
  let cur: { items: DrawItem[]; parts: number[] } | null = null
  let x = 0
  let y = 0
  let rowH = 0
  const flushPage = () => {
    if (cur) pages.push({ items: cur.items, title: `PART ${cur.parts.map(lab).join(', ')}` })
    cur = null
  }
  for (const b of fits) {
    const bw = b.w + 2 * b.pad
    const bh = b.h + 2 * b.pad
    if (cur && x + bw > W) {
      x = 0
      y += rowH
      rowH = 0
    }
    if (cur && y + bh > H) flushPage()
    if (!cur) {
      cur = { items: [], parts: [] }
      x = 0
      y = 0
      rowH = 0
    }
    const c = cur as { items: DrawItem[]; parts: number[] }
    c.items.push(...translate(b.items, m + x + b.pad, m + y + b.pad))
    c.parts.push(b.piece)
    x += bw
    rowH = Math.max(rowH, bh)
  }
  flushPage()

  for (const b of big) {
    const ov = s.overlap
    const xs = evenWindows(b.w + 2 * PAD, W, ov)
    const ys = evenWindows(b.h + 2 * PAD, H, ov)
    const cols = xs.length
    const rows = ys.length
    const shifted = translate(b.items, PAD, PAD)
    const reg: DrawItem[] = []
    const cross = (cx: number, cy: number) => {
      reg.push({ kind: 'line', pts: [[cx - 4, cy], [cx + 4, cy]], width: 0.2, layer: 'frame' })
      reg.push({ kind: 'line', pts: [[cx, cy - 4], [cx, cy + 4]], width: 0.2, layer: 'frame' })
    }
    // 重なり部分の中央（ページの境目）に、両側のページに同じ位置で印刷される合わせマークを置く
    for (let c = 1; c < cols; c++) {
      const cx = (xs[c][0] + xs[c - 1][1]) / 2
      for (const [y0, y1] of ys) {
        cross(cx, y0 + (y1 - y0) * 0.25)
        cross(cx, y0 + (y1 - y0) * 0.75)
      }
    }
    for (let r = 1; r < rows; r++) {
      const cy = (ys[r][0] + ys[r - 1][1]) / 2
      for (const [x0, x1] of xs) {
        cross(x0 + (x1 - x0) * 0.25, cy)
        cross(x0 + (x1 - x0) * 0.75, cy)
      }
    }
    const all = [...shifted, ...reg]
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const [x0, x1] = xs[c]
        const [y0, y1] = ys[r]
        const pw = x1 - x0
        const ph = y1 - y0
        const items = translate(clipItems(all, x0, y0, x1, y1), m - x0, m - y0)
        if (c > 0) items.push({ kind: 'line', pts: [[m + ov, m], [m + ov, m + ph]], width: 0.15, dash: [2, 2], layer: 'frame' })
        if (r > 0) items.push({ kind: 'line', pts: [[m, m + ov], [m + pw, m + ov]], width: 0.15, dash: [2, 2], layer: 'frame' })
        if (c > 0) items.push({ kind: 'text', x: m + 1, y: m + ph / 2, text: `< R${r + 1}C${c}`, size: 3, anchor: 'start', layer: 'frame' })
        if (c < cols - 1) items.push({ kind: 'text', x: m + pw - 1, y: m + ph / 2, text: `R${r + 1}C${c + 2} >`, size: 3, anchor: 'end', layer: 'frame' })
        if (r > 0) items.push({ kind: 'text', x: m + pw / 2, y: m + 4, text: `^ R${r}C${c + 1}`, size: 3, anchor: 'middle', layer: 'frame' })
        if (r < rows - 1) items.push({ kind: 'text', x: m + pw / 2, y: m + ph - 1, text: `v R${r + 2}C${c + 1}`, size: 3, anchor: 'middle', layer: 'frame' })
        // 分割したページは、どの部品の何枚目かを下の帯の中央に大きく書く
        items.push({ kind: 'text', x: width / 2, y: height - m - 5, text: `PART ${lab(b.piece)}   ${r * cols + c + 1} / ${rows * cols}`, size: 6, anchor: 'middle', layer: 'info' })
        pages.push({ items, title: `PART ${lab(b.piece)}  tile R${r + 1}C${c + 1} (${rows}x${cols}, overlap ${ov}mm)` })
      }
    }
  }

  return pages.map((p, i) => {
    const sz = p.turned ? altSize : { width, height }
    const o = p.turned ? alt.orientation : s.orientation
    return {
      index: i,
      width: sz.width,
      height: sz.height,
      title: p.title,
      items: [...p.items, ...footer(sz.width, sz.height, p.margin ?? s.margin, `${p.title}   page ${i + 1}/${pages.length}   A3 ${o}`)],
    }
  })
}
