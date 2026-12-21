import { create } from 'zustand'
import { buildFoldedCenterline, foldAngle, foldedAxis, foldFromParams, isFolded, MAX_FOLD_DEG, type Fold, type FoldedAxis } from '../geometry/fold'
import type { FabricationSettings } from '../geometry/fabrication'
import { computeProfile, type DiameterKind, type MeasurementPoint, type Station } from '../geometry/profile'
import { checkShape } from '../geometry/shapeCheck'
import type { Pt2 } from '../geometry/wireTrace'
import type { PrintSettings } from '../output/layout'
import { defaultDesign, newId, type Design } from './design'

export type Tab = 'dimension' | 'bend' | 'unroll' | 'output'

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
  confirmAmount: () => void
  cancelBend: () => void
  removeBend: (id: string) => void
  removeAllBends: () => void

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
export function foldsByIndex(d: Design, extra: Fold | null = null): (Fold | undefined)[] {
  const all = extra ? [...d.folds.filter((f) => f.pointId !== extra.pointId), extra] : d.folds
  return d.points.map((p) => all.find((f) => f.pointId === p.id))
}

export function axisOf(d: Design, stations: Station[], extra: Fold | null = null): FoldedAxis {
  return foldedAxis(stations, foldsByIndex(d, extra))
}

/** 先頭と末尾以外の測定点（折れる位置）の番号 */
export const foldablePoints = (d: Design): number[] => d.points.map((_, i) => i).filter((i) => i > 0 && i < d.points.length - 1)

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
  return { ...d, points }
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
        return { ...d, points }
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
        return { ...d, points }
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
    confirmAmount: () => {
      const { draft, design } = get()
      const f = draftFold(design, draft)
      if (!f) return
      const problem = bendProblem(design, f)
      if (problem) {
        set({ message: problem })
        return
      }
      set({
        design: { ...design, folds: [...design.folds.filter((x) => x.pointId !== f.pointId), { ...f, id: newId('f') }] },
        draft: null,
        message: '曲げを追加しました',
      })
    },
    cancelBend: () => set({ draft: null, message: '' }),
    removeBend: (id) => edit((d) => ({ ...d, folds: d.folds.filter((f) => f.id !== id) })),
    removeAllBends: () => edit((d) => ({ ...d, folds: [] })),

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
    setTab: (tab) => set({ tab, draft: null, message: '' }),
    playAssemble: () => set({ assembleAt: performance.now() }),
    fit: (dir) => set((st) => ({ fitNonce: st.fitNonce + 1, viewDir: dir ?? st.viewDir })),
    say: (message) => set({ message }),
  }
})
