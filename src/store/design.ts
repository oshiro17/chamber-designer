import type { Fold } from '../geometry/fold'
import type { FabricationSettings } from '../geometry/fabrication'
import type { DiameterKind, MeasurementPoint } from '../geometry/profile'
import type { PrintSettings } from '../output/layout'

export interface Design {
  version: 1
  /** チャンバーの名前（例: RZ421）。型紙の中央に印刷する */
  name: string
  points: MeasurementPoint[]
  diameterKind: DiameterKind
  thickness: number
  /** 測定点での折れ */
  folds: Fold[]
  /** 表示上のチャンバー全体の向き [deg]。入口を中心に、奥行きの軸（z）→ 横の軸（x）の順に回す。形と寸法は変わらない */
  orient: { zDeg: number; xDeg: number }
  fabrication: FabricationSettings
  print: PrintSettings
  /** 部品番号。キーは部品の始端の測定点の id。部分編集を始めたときに決め、ないときは入口から 1, 2, 3… */
  labels?: Record<string, string>
  /** 部分編集中なら、曲げ直す範囲の始端と終端の測定点の id。範囲の外の曲げと寸法は変えない */
  partial?: { from: string; to: string }
  /** 部分編集で曲げ直した範囲。部分編集を終えても残し、印刷で編集した部品だけを選ぶのに使う */
  edited?: { from: string; to: string }
}

let seq = 0
// crypto.randomUUID は http の LAN アクセスでは使えないため自前で採番する
export const newId = (prefix = 'p'): string => `${prefix}${Date.now().toString(36)}${(seq++).toString(36)}`

export function defaultDesign(): Design {
  return {
    version: 1,
    name: '',
    // 未入力は NaN。入口の 1 点だけから始める
    points: [{ id: newId(), distance: 0, diameter: NaN }],
    diameterKind: 'outer',
    thickness: 1,
    folds: [],
    orient: { zDeg: 0, xDeg: 0 },
    fabrication: { seam: 180, pieceSeams: {}, allowance: 0 },
    print: { orientation: 'landscape', margin: 30, overlap: 0 },
  }
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
/** 未入力（NaN）は JSON で null になるため NaN に戻す */
const numOrBlank = (v: unknown): number | null => (v === null ? NaN : isNum(v) ? v : null)

function orientOf(raw: unknown): Design['orient'] {
  const o = (raw ?? {}) as Record<string, unknown>
  return { zDeg: isNum(o.zDeg) ? o.zDeg : 0, xDeg: isNum(o.xDeg) ? o.xDeg : 0 }
}

/** 溶接線の角度だけを読み込む。以前の 'inner' / 'outer' は初期値にし、溶接用の余白は設定をなくしたので 0 にする */
function fabricationOf(base: Design, raw: unknown): Design['fabrication'] {
  const f = (raw ?? {}) as Record<string, unknown>
  const pieceSeams: Record<string, number> = {}
  for (const [k, v] of Object.entries((f.pieceSeams ?? {}) as Record<string, unknown>)) if (isNum(v)) pieceSeams[k] = v
  return { seam: isNum(f.seam) ? f.seam : base.fabrication.seam, pieceSeams, allowance: 0, ...(isNum(f.gentleDeg) ? { gentleDeg: f.gentleDeg } : {}) }
}

function labelsOf(raw: unknown, points: MeasurementPoint[]): Pick<Design, 'labels'> {
  if (typeof raw !== 'object' || raw === null) return {}
  const labels: Record<string, string> = {}
  for (const [k, v] of Object.entries(raw)) if (typeof v === 'string' && points.some((p) => p.id === k)) labels[k] = v
  return { labels }
}

function rangeOf(key: 'partial' | 'edited', raw: unknown, points: MeasurementPoint[]): Partial<Pick<Design, 'partial' | 'edited'>> {
  const r = (raw ?? {}) as Record<string, unknown>
  const i = points.findIndex((p) => p.id === r.from)
  const j = points.findIndex((p) => p.id === r.to)
  return i >= 0 && j > i ? { [key]: { from: r.from as string, to: r.to as string } } : {}
}

/** 保存データを読み込む。型が合わない項目があれば理由付きで失敗させる */
export function parseDesign(raw: unknown): { ok: true; design: Design } | { ok: false; error: string } {
  if (typeof raw !== 'object' || raw === null) return { ok: false, error: '形式が正しくありません' }
  const d = raw as Record<string, unknown>
  if (d.version !== 1) return { ok: false, error: '対応していないバージョンです' }
  const base = defaultDesign()
  if (!Array.isArray(d.points) || d.points.length < 1) return { ok: false, error: '測定点がありません' }
  const points: MeasurementPoint[] = []
  for (const p of d.points as Record<string, unknown>[]) {
    const distance = numOrBlank(p.distance)
    const diameter = numOrBlank(p.diameter)
    if (distance === null || diameter === null) return { ok: false, error: '測定点の距離・直径が数値ではありません' }
    points.push({ id: typeof p.id === 'string' ? p.id : newId(), distance, diameter, ...(p.auto === true ? { auto: true } : {}) })
  }
  const folds: Fold[] = []
  for (const f of (Array.isArray(d.folds) ? d.folds : []) as Record<string, unknown>[]) {
    if (typeof f.pointId !== 'string' || !isNum(f.a) || !isNum(f.b)) return { ok: false, error: '曲げのデータが正しくありません' }
    const group = typeof f.group === 'string' && typeof f.groupPoint === 'string' ? { group: f.group, groupPoint: f.groupPoint } : {}
    folds.push({ id: typeof f.id === 'string' ? f.id : newId('f'), pointId: f.pointId, a: f.a, b: f.b, ...group })
  }
  // 以前の滑らかな曲げは、中心に最も近い測定点（先頭・末尾以外）での折れに置き換える
  for (const b of (Array.isArray(d.bends) ? d.bends : []) as Record<string, unknown>[]) {
    if (!isNum(b.s) || !isNum(b.a) || !isNum(b.b) || points.length < 3) continue
    let acc = 0
    const pos = points.map((p, i) => (i === 0 ? 0 : (acc += Number.isFinite(p.distance) ? p.distance : 0)))
    let best = 1
    for (let i = 1; i < points.length - 1; i++) if (Math.abs(pos[i] - b.s) < Math.abs(pos[best] - b.s)) best = i
    if (!folds.some((f) => f.pointId === points[best].id)) folds.push({ id: newId('f'), pointId: points[best].id, a: b.a, b: b.b })
  }
  return {
    ok: true,
    design: {
      version: 1,
      name: typeof d.name === 'string' ? d.name : '',
      points,
      diameterKind: d.diameterKind === 'inner' ? 'inner' : 'outer',
      thickness: isNum(d.thickness) ? d.thickness : base.thickness,
      folds,
      orient: orientOf(d.orient),
      fabrication: fabricationOf(base, d.fabrication),
      print: { ...base.print, ...(d.print as object) },
      ...labelsOf(d.labels, points),
      ...rangeOf('partial', d.partial, points),
      ...rangeOf('edited', d.edited, points),
    },
  }
}
