import { create } from 'zustand'
import { buildFoldedCenterline, foldAngle, foldedAxis, foldFromParams, isFolded, MAX_FOLD_DEG, MIN_FOLD_PIECE, type Fold, type FoldedAxis } from '../geometry/fold'
import { gentleOf, type FabricationSettings } from '../geometry/fabrication'
import { computeProfile, type DiameterKind, type MeasurementPoint, type Station } from '../geometry/profile'
import { checkShape } from '../geometry/shapeCheck'
import type { Pt2 } from '../geometry/wireTrace'
import type { PrintSettings } from '../output/layout'
import { baseOf, defaultDesign, newId, type Design } from './design'

export type Tab = 'dimension' | 'bend' | 'unroll' | 'output' | 'part'

/** 3D の視点。横 = バイクの側面（手前側）から見た向き */
export type ViewDir = 'iso' | 'side' | 'back' | 'top' | 'front'

/** 曲げの入力手順。折る測定点を選ぶ → 方向を決定 → 角度を決定。index は測定点の番号（0 始まり） */
export type BendDraft =
  | { step: 'pick'; index: number | null }
  | { step: 'dir'; index: number; phiDeg: number }
  | { step: 'amount'; index: number; phiDeg: number; thetaDeg: number }

/** 写真から読み取り中の針金。写真は保存しない */
export interface WireTrace {
  url: string
  /** 入口側から順にタップした針金上の点（写真の座標 [px]） */
  points: Pt2[]
  /** 写真の表示の回転 [deg]（時計回り） */
  rot: 0 | 90 | 180 | 270
  /** 写真の表示の左右反転・上下反転（回転より先にかける） */
  flipH: boolean
  flipV: boolean
  /** なぞった点を目印に、写真の針金に吸い付けた線を使う */
  snap: boolean
  /** auto = 写真から自動で見つけた線を使う、tap = タップした点を使う */
  mode: 'auto' | 'tap'
  /** 自動で見つけた線（写真の座標）。undefined は探している途中、null は見つからなかった */
  autoTrace: Pt2[] | null | undefined
  /** 自動で見つけた線でよいと確認済み */
  autoOk: boolean
}

/** 反転が片方だけなら写真は裏返しで、曲がる向きの上下が逆になる。回転では変わらない */
export const wireMirrored = (w: Pick<WireTrace, 'flipH' | 'flipV'>): boolean => w.flipH !== w.flipV

interface State {
  design: Design
  wire: WireTrace | null
  tab: Tab
  draft: BendDraft | null
  fitNonce: number
  viewDir: ViewDir
  /** 組み立て演出の開始時刻（performance.now()）。再生していなければ null */
  assembleAt: number | null
  message: string
  /** いま開いている保存ファイルの id。一度も保存していなければ null */
  savedId: string | null

  addPoint: () => void
  insertAfter: (index: number) => void
  updatePoint: (index: number, patch: Partial<Omit<MeasurementPoint, 'id'>>) => void
  removePoint: (index: number) => void
  setDiameterKind: (kind: DiameterKind) => void
  setThickness: (t: number) => void
  clearAll: () => void
  loadDesign: (d: Design, name: string, savedId: string) => void
  setSavedId: (id: string | null) => void

  startBend: () => void
  pickPoint: (index: number) => void
  pickS: (s: number) => void
  confirmPick: () => void
  setPhi: (deg: number) => void
  confirmDir: () => void
  setAmount: (patch: { thetaDeg?: number }) => void
  /** 角度を決めて曲げを追加する。spread なら、折れ角が目安を超える曲げを測定点を足して数か所に分ける */
  confirmAmount: (spread?: boolean) => void
  cancelBend: () => void
  removeBend: (id: string) => void
  removeAllBends: () => void
  /** 折れ角が目安を超える曲げを、測定点を足して数か所に分ける */
  spreadSteepFolds: () => void
  /** 継ぎ目 1 か所の折れ角の上限を変え、自動で分けた曲げを分け直す */
  setGentle: (deg: number) => void

  openWire: (url: string) => void
  addWirePoint: (p: Pt2) => void
  undoWirePoint: () => void
  clearWirePoints: () => void
  reverseWirePoints: () => void
  rotateWire: () => void
  toggleWireFlip: (axis: 'h' | 'v') => void
  setWireSnap: (snap: boolean) => void
  setAutoTrace: (trace: Pt2[] | null) => void
  confirmAutoTrace: () => void
  switchToTapMode: () => void
  closeWire: () => void
  applyWire: (stationS: number[], foldDeg: number[]) => void

  setOrient: (patch: Partial<Design['orient']>) => void
  setName: (name: string) => void
  setFabrication: (patch: Partial<FabricationSettings>) => void
  setPrint: (patch: Partial<PrintSettings>) => void
  setTab: (t: Tab) => void
  /** 部品 k（0 始まり）の長さ [mm] を変える。その先の部品は形を保ったまま動く */
  setPieceLength: (k: number, mm: number) => void
  /** 測定点 i の直径 [mm] を変える。測定点を共有する前後の部品の端の直径が変わる */
  setPointDiameter: (i: number, mm: number) => void
  /** 測定点 i での折れを、方向 phi と折れ角 theta [deg] で置き換える */
  setJointFold: (i: number, phiDeg: number, thetaDeg: number) => void
  /** 今の形を部分編集の差分の基準にする */
  setBase: () => void
  /** 部品 k（0 始まり）の長さ・両端の直径・両端の折れ・溶接位置を基準の形に戻す */
  revertPiece: (k: number) => void
  /** 形を基準の形に戻す */
  revertAll: () => void
  /** 部品 k（0 始まり）を真ん中で 2 つに分ける。形は変わらない */
  splitPiece: (k: number) => void
  fit: (dir?: ViewDir) => void
  playAssemble: () => void
  say: (text: string) => void
}

const LOCKED = '曲げがあるため寸法は変更できません。寸法を変える場合は「曲げ」タブで曲げをすべて削除してください'

const profileOf = (d: Design) => computeProfile(d.points, { diameterKind: d.diameterKind, thickness: d.thickness })

export function draftFold(d: Design, draft: BendDraft | null): Fold | null {
  if (!draft || draft.step !== 'amount') return null
  return foldFromParams('draft', d.points[draft.index].id, draft.phiDeg, draft.thetaDeg)
}

/** 測定点ごとの折れ。同じ測定点の折れは extra で置き換える */
export function foldsByIndex(d: Pick<Design, 'points' | 'folds'>, extra: Fold | null = null): (Fold | undefined)[] {
  const all = extra ? [...d.folds.filter((f) => f.pointId !== extra.pointId), extra] : d.folds
  return d.points.map((p) => all.find((f) => f.pointId === p.id))
}

export function axisOf(d: Pick<Design, 'points' | 'folds'>, stations: Station[], extra: Fold | null = null): FoldedAxis {
  return foldedAxis(stations, foldsByIndex(d, extra))
}

/** 折れる位置の測定点の番号。先頭と末尾は除く */
export function foldablePoints(d: Pick<Design, 'points'>): number[] {
  return d.points.map((_, i) => i).filter((i) => i > 0 && i < d.points.length - 1)
}

/** 部品ごとの番号（入口から順） */
export const pieceLabels = (d: Pick<Design, 'points' | 'labels'>): string[] => d.points.slice(0, -1).map((p, i) => d.labels?.[p.id] ?? String(i + 1))

/**
 * 測定点を足したり消したりした設計に、部品ごとの溶接線の角度と部品番号を引き継ぐ。
 * 分かれた部品は元の部品の値を使い、番号は「5-1」「5-2」のような枝番にする
 */
export function carryPieceData(old: Design, next: Design): Design {
  const oldStart = new Map(old.points.slice(0, -1).map((p, i) => [p.id, i]))
  let cur = 0
  const origin = next.points.slice(0, -1).map((p) => (cur = oldStart.get(p.id) ?? cur))
  const seams = old.fabrication.pieceSeams ?? {}
  const pieceSeams: Record<string, number> = {}
  origin.forEach((k, i) => {
    if (seams[k] !== undefined) pieceSeams[i] = seams[k]
  })
  let out: Design = { ...next, fabrication: { ...next.fabrication, pieceSeams } }
  if (old.labels) {
    const oldLabels = pieceLabels(old)
    const base = origin.map((k) => oldLabels[k].split('-')[0])
    const total = new Map<string, number>()
    for (const b of base) total.set(b, (total.get(b) ?? 0) + 1)
    const seen = new Map<string, number>()
    const labels: Record<string, string> = {}
    base.forEach((b, i) => {
      const n = (seen.get(b) ?? 0) + 1
      seen.set(b, n)
      labels[next.points[i].id] = total.get(b)! > 1 ? `${b}-${n}` : b
    })
    out = { ...out, labels }
  }
  return out
}


/** 折れを加えても製作できる形状かを調べる。問題があれば理由を返す */
export function bendProblem(d: Design, f: Fold): string | null {
  const pr = profileOf(d)
  if (!pr.ok) return '寸法にエラーがあります'
  if (foldAngle(f) > (MAX_FOLD_DEG * Math.PI) / 180 + 1e-9) return `折れ角は ${MAX_FOLD_DEG}° までにしてください`
  const stations = pr.profile.stations
  const chk = checkShape(buildFoldedCenterline(stations, axisOf(d, stations, f)), stations)
  return chk.issues.find((i) => i.level === 'error')?.message ?? null
}

/**
 * 測定点の位置を stationS [mm] に増やした設計を返す。もとからある測定点はそのまま残し、
 * 足した点の直径は前後の点から直線で補うので、円すい台の形は変わらない
 */
export function designWithStations(d: Design, stationS: number[]): Design {
  const pr = profileOf(d)
  if (!pr.ok) return d
  const old = pr.profile.stations.map((st) => st.s)
  const points: MeasurementPoint[] = []
  let j = 0
  stationS.forEach((s, i) => {
    while (j < old.length - 1 && old[j + 1] <= s + 1e-6) j++
    const distance = i === 0 ? 0 : s - stationS[i - 1]
    if (Math.abs(old[j] - s) <= 1e-6) {
      points.push({ ...d.points[j], distance })
      return
    }
    const t = (s - old[j]) / (old[j + 1] - old[j])
    points.push({ id: newId(), distance, diameter: d.points[j].diameter + t * (d.points[j + 1].diameter - d.points[j].diameter) })
  })
  return carryPieceData(d, { ...d, points })
}

const DEG = Math.PI / 180
/** 曲げを分けるときの折る位置の間隔の目安 [mm] */
const SPREAD_STEP = 40
export const MIN_PIECE_LEN = MIN_FOLD_PIECE

/** 折れ角が maxDeg を超える測定点の番号 */
export const steepFolds = (d: Design, maxDeg = gentleOf(d.fabrication)): number[] =>
  foldsByIndex(d)
    .map((f, i) => (f && foldAngle(f) > maxDeg * DEG + 1e-9 ? i : -1))
    .filter((i) => i >= 0)

/**
 * 折れ角が maxDeg を超える曲げを、前後に測定点を足して k か所（奇数）に等しく分けて折る。
 * 同じ向きの小さな折れを重ねるので、その先の向きは変わらない。角が少し丸くなる分だけ、その先の位置がわずかに動く。
 * 隣の曲げや端との間に入りきらない場合は分けられる数だけ分け、maxDeg を超えたままの測定点を stuck に返す。
 * only に測定点の id を渡すと、その測定点の曲げだけを分ける。分けた折れにはもとの曲げの印を付け、足した測定点には auto を付ける
 */
export function spreadFolds(d: Design, maxDeg = gentleOf(d.fabrication), minLen = MIN_PIECE_LEN, only?: string | Set<string>): { design: Design; stuck: number[] } {
  const onlySet = typeof only === 'string' ? new Set([only]) : only
  const pr = profileOf(d)
  if (!pr.ok) return { design: d, stuck: [] }
  const S = pr.profile.stations.map((st) => st.s)
  const L = S[S.length - 1]
  const byIdx = foldsByIndex(d)
  const folded = byIdx.map((f, i) => (f && foldAngle(f) > 1e-9 ? i : -1)).filter((i) => i >= 0)
  const editable = new Set(foldablePoints(d))
  type Target = { s: number; a: number; b: number; from: number; group?: string; groupPoint?: string }
  const targets: Target[] = []
  const stuck: number[] = []
  folded.forEach((i, n) => {
    const f = byIdx[i]!
    const th = foldAngle(f) / DEG
    if (th <= maxDeg + 1e-9 || !editable.has(i) || (onlySet && !onlySet.has(d.points[i].id))) {
      targets.push({ s: S[i], a: f.a, b: f.b, from: i, group: f.group, groupPoint: f.groupPoint })
      return
    }
    const group = f.group ?? f.id
    const groupPoint = f.groupPoint ?? d.points[i].id
    // 隣の曲げとは間を半分ずつ使い、入口・出口からは minLen 離す
    const left = n > 0 ? (S[i] - S[folded[n - 1]]) / 2 : S[i] - minLen
    const right = n < folded.length - 1 ? (S[folded[n + 1]] - S[i]) / 2 : L - minLen - S[i]
    const half = Math.max(0, Math.min(left, right))
    let k = Math.ceil(th / maxDeg)
    if (k % 2 === 0) k++
    let m = (k - 1) / 2
    let h = Math.min(SPREAD_STEP, half / m)
    if (h < minLen) {
      m = Math.max(0, Math.floor(half / minLen))
      k = 2 * m + 1
      h = minLen
    }
    if (th / k > maxDeg + 1e-9) stuck.push(i)
    for (let q = -m; q <= m; q++) targets.push({ s: S[i] + q * h, a: f.a / k, b: f.b / k, from: i, group, groupPoint })
  })
  // 折る位置から minLen 未満に曲げのない測定点があれば、新しく足さずにその点で折る（部品を minLen より短くしない）
  const foldedSet = new Set(folded)
  for (const t of targets) {
    let near = -1
    S.forEach((v, j) => {
      const ok = !foldedSet.has(j) || j === t.from
      if (ok && Math.abs(v - t.s) < minLen && (near < 0 || Math.abs(v - t.s) < Math.abs(S[near] - t.s))) near = j
    })
    if (near >= 0) t.s = S[near]
  }
  // 同じ測定点に寄った折れはまとめる（同じ向きの折れの和なので、その先の向きは変わらない）
  const merged = new Map<number, Target>()
  for (const t of targets) {
    const key = Math.round(t.s * 1e6)
    const m = merged.get(key)
    if (m) {
      m.a += t.a
      m.b += t.b
    } else merged.set(key, { ...t })
  }
  const all = [...S, ...targets.map((t) => t.s)].sort((x, y) => x - y)
  const stationS = all.filter((v, j) => j === 0 || v - all[j - 1] > 1e-6)
  const oldIds = new Set(d.points.map((p) => p.id))
  const widened = designWithStations(d, stationS)
  const next = { ...widened, points: widened.points.map((p) => (oldIds.has(p.id) ? p : { ...p, auto: true })) }
  const idOf = (v: number) => next.points[stationS.findIndex((x) => Math.abs(x - v) <= 1e-6)].id
  const folds: Fold[] = [...merged.values()].map((t) => ({
    id: newId('f'),
    pointId: idOf(t.s),
    a: t.a,
    b: t.b,
    ...(t.group && t.groupPoint ? { group: t.group, groupPoint: t.groupPoint } : {}),
  }))
  const stuckIdx = stuck.map((i) => stationS.findIndex((x) => Math.abs(x - S[i]) <= 1e-6))
  return { design: { ...next, folds }, stuck: stuckIdx }
}

/**
 * 自動で分けた曲げをもとの 1 か所の曲げにまとめ直し、使わなくなった自動の測定点を消してから、上限 maxDeg で分け直す。
 * 上限を大きくするほど部品は少なくなる
 */
export function respread(d: Design, maxDeg: number): Design {
  const editable = new Set(foldablePoints(d).map((i) => d.points[i].id))
  const groups = new Map<string, { pointId: string; a: number; b: number }>()
  const rest: Fold[] = []
  for (const f of d.folds) {
    if (f.group && f.groupPoint && editable.has(f.groupPoint) && editable.has(f.pointId)) {
      const g = groups.get(f.group) ?? { pointId: f.groupPoint, a: 0, b: 0 }
      g.a += f.a
      g.b += f.b
      groups.set(f.group, g)
    } else rest.push(f)
  }
  if (groups.size === 0) return d
  const folds: Fold[] = [...rest, ...[...groups].map(([group, g]) => ({ id: newId('f'), pointId: g.pointId, a: g.a, b: g.b, group, groupPoint: g.pointId }))]
  const used = new Set(folds.map((f) => f.pointId))
  const points: MeasurementPoint[] = []
  let carry = 0
  d.points.forEach((p, i) => {
    const keep = i === 0 || i === d.points.length - 1 || !p.auto || used.has(p.id)
    if (!keep) {
      carry += p.distance
      return
    }
    points.push(i === 0 ? p : { ...p, distance: p.distance + carry })
    carry = 0
  })
  const merged = carryPieceData(d, { ...d, points, folds })
  return spreadFolds(merged, maxDeg, MIN_PIECE_LEN, new Set([...groups.values()].map((g) => g.pointId))).design
}

/** 針金から読んだ折れ角 [deg]（写真で反時計回りが正）を、測定点ごとの折れにする */
export function wireFolds(d: Design, foldDeg: number[], mirrored: boolean): Fold[] {
  return foldablePoints(d)
    .filter((i) => Math.abs(foldDeg[i] ?? 0) >= 0.05)
    .map((i) => foldFromParams(newId('f'), d.points[i].id, foldDeg[i] >= 0 !== mirrored ? 0 : 180, Math.abs(foldDeg[i])))
}

/** 折れの組をまとめて置き換えても製作できるかを調べる。問題があれば理由を返す */
export function foldsProblem(d: Design, folds: Fold[]): string | null {
  const pr = profileOf(d)
  if (!pr.ok) return '寸法にエラーがあります'
  const over = d.points.map((p, i) => ({ i, f: folds.find((x) => x.pointId === p.id) })).filter((x) => x.f && foldAngle(x.f) > (MAX_FOLD_DEG * Math.PI) / 180 + 1e-9)
  if (over.length > 0) return `測定点 ${over.map((x) => `No.${x.i + 1}`).join('、')} の折れ角が ${MAX_FOLD_DEG}° を超えています。前後に測定点を挿入してください`
  const stations = pr.profile.stations
  const chk = checkShape(buildFoldedCenterline(stations, foldedAxis(stations, foldsByIndex({ ...d, folds }))), stations)
  return chk.issues.find((i) => i.level === 'error')?.message ?? null
}

export const useDesignStore = create<State>((set, get) => {
  const edit = (fn: (d: Design) => Design) => set({ design: fn(get().design), message: '' })
  /** 部分編集タブの変更を反映する。寸法のエラーや製作できない形になるなら反映せず理由を出す */
  const applyShape = (next: Design) => {
    const pr = profileOf(next)
    if (!pr.ok) {
      set({ message: pr.issues[0]?.message ?? '寸法にエラーがあります' })
      return
    }
    const problem = foldsProblem(next, next.folds)
    if (problem) {
      set({ message: `反映できません: ${problem}` })
      return
    }
    set({ design: next, message: '' })
  }
  const locked = () => {
    if (isFolded(get().design.folds)) {
      set({ message: LOCKED })
      return true
    }
    return false
  }

  return {
    design: defaultDesign(),
    wire: null,
    tab: 'dimension',
    draft: null,
    fitNonce: 0,
    viewDir: 'iso',
    assembleAt: null,
    message: '',
    savedId: null,

    addPoint: () => {
      if (locked()) return
      edit((d) => ({ ...d, points: [...d.points, { id: newId(), distance: NaN, diameter: NaN }] }))
    },
    // 区間を二等分して測定点を足すだけなので、折れがあっても形と長さは変わらない
    insertAfter: (index) => {
      edit((d) => {
        const cur = d.points[index]
        const next = d.points[index + 1]
        if (!next) return { ...d, points: [...d.points, { id: newId(), distance: NaN, diameter: NaN }] }
        // 次の点までの区間を二等分し、以降の点の累積位置は変えない
        const half = next.distance / 2
        const points = [...d.points]
        points.splice(index + 1, 1, { id: newId(), distance: half, diameter: (cur.diameter + next.diameter) / 2 }, { ...next, distance: next.distance - half })
        return carryPieceData(d, { ...d, points })
      })
    },
    updatePoint: (index, patch) => {
      if (locked()) return
      edit((d) => ({ ...d, points: d.points.map((p, i) => (i === index ? { ...p, ...patch } : p)) }))
    },
    removePoint: (index) => {
      if (locked()) return
      edit((d) => {
        if (d.points.length <= 1) return d
        const points = d.points.filter((_, i) => i !== index)
        // 削除した点の距離を次の点へ足し、以降の点の累積位置を保つ
        if (index > 0 && index < d.points.length - 1) points[index] = { ...points[index], distance: points[index].distance + d.points[index].distance }
        if (index === 0) points[0] = { ...points[0], distance: 0 }
        return carryPieceData(d, { ...d, points })
      })
    },
    setDiameterKind: (diameterKind) => {
      if (locked()) return
      edit((d) => ({ ...d, diameterKind }))
    },
    setThickness: (thickness) => {
      if (locked()) return
      edit((d) => ({ ...d, thickness }))
    },
    clearAll: () => set({ design: defaultDesign(), draft: null, savedId: null, message: 'すべてクリアしました' }),
    loadDesign: (design, name, savedId) => set({ design, draft: null, savedId, message: `「${name}」を開きました` }),
    setSavedId: (savedId) => set({ savedId }),

    startBend: () => set({ draft: { step: 'pick', index: null }, message: '折る測定点を選んでください（3D をタップしても選べます）' }),
    pickPoint: (index) => {
      const { draft, design } = get()
      if (draft?.step !== 'pick' || !foldablePoints(design).includes(index)) return
      set({ draft: { step: 'pick', index }, message: `測定点 ${index + 1} を選びました。よければ［決定］` })
    },
    pickS: (s) => {
      const { design } = get()
      const pr = profileOf(design)
      const cand = foldablePoints(design)
      if (!pr.ok || cand.length === 0) return
      const best = cand.reduce((a, b) => (Math.abs(pr.profile.stations[b].s - s) < Math.abs(pr.profile.stations[a].s - s) ? b : a))
      get().pickPoint(best)
    },
    confirmPick: () => {
      const dr = get().draft
      if (dr?.step !== 'pick' || dr.index === null) return
      set({ draft: { step: 'dir', index: dr.index, phiDeg: 0 }, message: '曲げる方向を決めてください（矢印の向きに曲がります）' })
    },
    setPhi: (phiDeg) => {
      const dr = get().draft
      if (dr?.step === 'dir') set({ draft: { ...dr, phiDeg: ((phiDeg % 360) + 360) % 360 } })
    },
    confirmDir: () => {
      const dr = get().draft
      if (dr?.step !== 'dir') return
      set({ draft: { step: 'amount', index: dr.index, phiDeg: dr.phiDeg, thetaDeg: 15 }, message: '曲げる角度を決めてください' })
    },
    setAmount: (patch) => {
      const dr = get().draft
      if (dr?.step === 'amount') set({ draft: { ...dr, ...patch } })
    },
    confirmAmount: (spread = false) => {
      const { draft, design } = get()
      const f = draftFold(design, draft)
      if (!f) return
      const problem = bendProblem(design, f)
      if (problem) {
        set({ message: problem })
        return
      }
      const added: Design = { ...design, folds: [...design.folds.filter((x) => x.pointId !== f.pointId), { ...f, id: newId('f') }] }
      const gentle = gentleOf(design.fabrication)
      if (spread && foldAngle(f) > gentle * DEG + 1e-9) {
        const { design: next, stuck } = spreadFolds(added, gentle, MIN_PIECE_LEN, f.pointId)
        if (!foldsProblem(next, next.folds)) {
          const n = next.points.length - design.points.length
          set({
            design: next,
            draft: null,
            message:
              `曲げを追加し、部品を細かく分けました（測定点を ${n} 点追加）` +
              (stuck.length > 0 ? `。隣の曲げや端との間が狭く、${gentle}° を超えたままの箇所があります` : ''),
          })
          return
        }
      }
      set({ design: added, draft: null, message: '曲げを追加しました' })
    },
    cancelBend: () => set({ draft: null, message: '' }),
    removeBend: (id) => {
      const d = get().design
      const f = d.folds.find((x) => x.id === id)
      if (!f) return
      edit((x) => ({ ...x, folds: x.folds.filter((g) => g.id !== id) }))
    },
    removeAllBends: () => edit((d) => ({ ...d, folds: [] })),
    setGentle: (deg) => {
      const { design } = get()
      const withDeg: Design = { ...design, fabrication: { ...design.fabrication, gentleDeg: deg } }
      const next = respread(withDeg, deg)
      if (next === withDeg) {
        set({ design: withDeg, message: '' })
        return
      }
      const problem = foldsProblem(next, next.folds)
      if (problem) {
        set({ design: withDeg, message: `上限を ${deg}° にしましたが、曲げは分け直せませんでした: ${problem}` })
        return
      }
      const before = design.points.length - 1
      const after = next.points.length - 1
      set({ design: next, message: `上限を ${deg}° にして曲げを分け直しました（部品 ${before} → ${after}）` })
    },
    spreadSteepFolds: () => {
      const { design } = get()
      const before = steepFolds(design).length
      if (before === 0) return
      const { design: next, stuck } = spreadFolds(design)
      const problem = foldsProblem(next, next.folds)
      if (problem) {
        set({ message: `分けられません: ${problem}` })
        return
      }
      const added = next.points.length - design.points.length
      set({
        design: next,
        message:
          `${before} か所の曲げを分けました（測定点を ${added} 点追加）` +
          (stuck.length > 0 ? `。No.${stuck.map((i) => i + 1).join('、')} は部品が ${MIN_PIECE_LEN}mm より短くなるため、${gentleOf(design.fabrication)}° を超えたままです` : ''),
      })
    },

    openWire: (url) => {
      const old = get().wire
      if (old) URL.revokeObjectURL(old.url)
      set({ wire: { url, points: [], rot: 0, flipH: false, flipV: false, snap: true, mode: 'auto', autoTrace: undefined, autoOk: false }, draft: null, message: '写真から針金を探しています' })
    },
    addWirePoint: (p) => {
      const w = get().wire
      if (w?.mode === 'tap') set({ wire: { ...w, points: [...w.points, p] } })
    },
    undoWirePoint: () => {
      const w = get().wire
      if (w) set({ wire: { ...w, points: w.points.slice(0, -1) } })
    },
    clearWirePoints: () => {
      const w = get().wire
      if (w) set({ wire: { ...w, points: [] } })
    },
    reverseWirePoints: () => {
      const w = get().wire
      if (!w) return
      if (w.mode === 'auto' && w.autoTrace) set({ wire: { ...w, autoTrace: [...w.autoTrace].reverse() } })
      else set({ wire: { ...w, points: [...w.points].reverse() } })
    },
    rotateWire: () => {
      const w = get().wire
      if (w) set({ wire: { ...w, rot: ((w.rot + 90) % 360) as WireTrace['rot'] } })
    },
    setAutoTrace: (autoTrace) => {
      const w = get().wire
      if (!w) return
      if (autoTrace) set({ wire: { ...w, autoTrace }, message: '黄色の線が針金に重なっているか確認してください' })
      else set({ wire: { ...w, autoTrace: null, mode: 'tap' }, message: '針金を自動で見つけられませんでした。入口側の端から順に、針金に沿って大まかにタップしてください' })
    },
    confirmAutoTrace: () => {
      const w = get().wire
      if (w) set({ wire: { ...w, autoOk: true }, message: '' })
    },
    switchToTapMode: () => {
      const w = get().wire
      if (w) set({ wire: { ...w, mode: 'tap', points: [] }, message: '入口側の端から順に、針金に沿って大まかにタップしてください' })
    },
    setWireSnap: (snap) => {
      const w = get().wire
      if (w) set({ wire: { ...w, snap } })
    },
    toggleWireFlip: (axis) => {
      const w = get().wire
      if (w) set({ wire: axis === 'h' ? { ...w, flipH: !w.flipH } : { ...w, flipV: !w.flipV } })
    },
    closeWire: () => {
      const w = get().wire
      if (w) URL.revokeObjectURL(w.url)
      set({ wire: null, message: '' })
    },
    applyWire: (stationS, foldDeg) => {
      const { design, wire } = get()
      if (!wire) return
      const next = designWithStations(design, stationS)
      const folds = wireFolds(next, foldDeg, wireMirrored(wire))
      const problem = foldsProblem(next, folds)
      if (problem) {
        set({ message: `反映できません: ${problem}` })
        return
      }
      const added = next.points.length - design.points.length
      set({ design: { ...next, folds }, message: `針金の形を反映しました（曲げ ${folds.length} か所${added > 0 ? `、測定点を ${added} 点追加` : ''}）` })
    },

    setName: (name) => edit((d) => ({ ...d, name })),
    setOrient: (patch) => edit((d) => ({ ...d, orient: { ...d.orient, ...patch } })),
    setFabrication: (patch) => edit((d) => ({ ...d, fabrication: { ...d.fabrication, ...patch } })),
    setPrint: (patch) => edit((d) => ({ ...d, print: { ...d.print, ...patch } })),
    setTab: (tab) => {
      const { design } = get()
      // 部分編集タブを初めて開いたときの形を差分の基準にする
      if (tab === 'part' && !design.base && profileOf(design).ok) set({ design: { ...design, base: baseOf(design) } })
      set({ tab, draft: null, message: '' })
    },
    setPieceLength: (k, mm) => {
      const d = get().design
      if (!(Number.isFinite(mm) && mm > 0) || !d.points[k + 1]) {
        set({ message: '長さは 0 より大きい数値にしてください' })
        return
      }
      applyShape({ ...d, points: d.points.map((p, i) => (i === k + 1 ? { ...p, distance: mm } : p)) })
    },
    setPointDiameter: (i, mm) => {
      const d = get().design
      if (!d.points[i]) return
      applyShape({ ...d, points: d.points.map((p, j) => (j === i ? { ...p, diameter: mm } : p)) })
    },
    setJointFold: (i, phiDeg, thetaDeg) => {
      const d = get().design
      if (!foldablePoints(d).includes(i) || !Number.isFinite(phiDeg) || !(Number.isFinite(thetaDeg) && thetaDeg >= 0)) {
        set({ message: '角度は 0 以上の数値にしてください' })
        return
      }
      const id = d.points[i].id
      const rest = d.folds.filter((f) => f.pointId !== id)
      // 自動で分けた曲げの印は外し、この継ぎ目だけの折れにする
      const folds = thetaDeg > 1e-9 ? [...rest, foldFromParams(newId('f'), id, phiDeg, thetaDeg)] : rest
      applyShape({ ...d, folds })
    },
    revertPiece: (k) => {
      const d = get().design
      const base = d.base
      const b = base ? base.points.findIndex((p, j) => p.id === d.points[k]?.id && base.points[j + 1]?.id === d.points[k + 1]?.id) : -1
      if (!base || b < 0) {
        set({ message: '基準の形にない部品なので戻せません。「すべて戻す」を使ってください' })
        return
      }
      const ends = new Set([d.points[k].id, d.points[k + 1].id])
      const points = d.points.map((p, i) =>
        i === k ? { ...p, diameter: base.points[b].diameter } : i === k + 1 ? { ...p, distance: base.points[b + 1].distance, diameter: base.points[b + 1].diameter } : p,
      )
      const folds = [...d.folds.filter((f) => !ends.has(f.pointId)), ...base.folds.filter((f) => ends.has(f.pointId))]
      const pieceSeams = { ...d.fabrication.pieceSeams }
      const baseSeam = base.fabrication.pieceSeams?.[b]
      if (baseSeam === undefined) delete pieceSeams[k]
      else pieceSeams[k] = baseSeam
      applyShape({ ...d, points, folds, fabrication: { ...d.fabrication, pieceSeams } })
    },
    splitPiece: (k) => {
      const d = get().design
      const len = d.points[k + 1]?.distance
      if (!(len >= 2 * MIN_PIECE_LEN)) {
        set({ message: `部品が ${2 * MIN_PIECE_LEN}mm より短いため、これ以上分けられません（部品は最短 ${MIN_PIECE_LEN}mm）` })
        return
      }
      const label = pieceLabels(d)[k]
      get().insertAfter(k)
      set({ message: `部品 ${label} を真ん中で 2 つに分けました` })
    },
    revertAll: () => {
      const d = get().design
      if (!d.base) return
      const { points, folds, diameterKind, thickness, fabrication } = d.base
      set({ design: { ...d, points, folds, diameterKind, thickness, fabrication }, message: '基準の形に戻しました' })
    },
    setBase: () => {
      const d = get().design
      if (!profileOf(d).ok) return
      set({ design: { ...d, base: baseOf(d) }, message: '今の形を差分の基準にしました' })
    },
    playAssemble: () => set({ assembleAt: performance.now() }),
    fit: (dir) => set((st) => ({ fitNonce: st.fitNonce + 1, viewDir: dir ?? st.viewDir })),
    say: (message) => set({ message }),
  }
})
