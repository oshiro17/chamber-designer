import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { gentleOf } from '../geometry/fabrication'
import { MAX_FOLD_DEG, MIN_FOLD_PIECE } from '../geometry/fold'
import { computeProfile } from '../geometry/profile'
import { darkness, detectWire, snapTrace, type Gray } from '../geometry/wireSnap'
import { refineForWire, type Pt2, type WireRefine } from '../geometry/wireTrace'
import type { Design } from '../store/design'
import { designWithStations, foldablePoints, foldsProblem, partialRange, useDesignStore, wireMirrored, withWireFolds, type WireTrace } from '../store/designStore'
import { useDerived } from '../store/derived'

const MIN_PIECE = 25
/** 針金の細かい凹凸をならす幅 [mm] */
const SMOOTH_MM = 50
/** 針金を探すときの写真の長辺 [px] */
const SNAP_SIZE = 1600

interface DarkMap {
  dark: Gray
  /** 写真の 1px が dark の何 px か */
  scale: number
}

const darkCache = new Map<string, Promise<DarkMap | null>>()

/** 写真を縮めて、周りより暗い度合いの画像を作る。写真ごとに 1 回だけ計算する */
function loadDark(url: string): Promise<DarkMap | null> {
  let p = darkCache.get(url)
  if (!p) {
    p = new Promise((resolve) => {
      const img = new Image()
      img.onload = () => {
        const scale = Math.min(1, SNAP_SIZE / Math.max(img.naturalWidth, img.naturalHeight))
        const w = Math.max(2, Math.round(img.naturalWidth * scale))
        const h = Math.max(2, Math.round(img.naturalHeight * scale))
        const cv = document.createElement('canvas')
        cv.width = w
        cv.height = h
        const ctx = cv.getContext('2d')
        if (!ctx) return resolve(null)
        ctx.drawImage(img, 0, 0, w, h)
        const px = ctx.getImageData(0, 0, w, h).data
        const data = new Float32Array(w * h)
        for (let i = 0; i < w * h; i++) data[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2]
        resolve({ dark: darkness({ w, h, data }), scale: w / img.naturalWidth })
      }
      img.onerror = () => resolve(null)
      img.src = url
    })
    darkCache.set(url, p)
  }
  return p
}

/** 解析が終わるまでは undefined、写真を読めなければ null */
function useDark(url: string | undefined): DarkMap | null | undefined {
  const [map, setMap] = useState<{ url: string; m: DarkMap | null } | null>(null)
  useEffect(() => {
    if (!url) return
    let alive = true
    loadDark(url).then((m) => alive && setMap({ url, m }))
    return () => {
      alive = false
    }
  }, [url])
  return map && map.url === url ? map.m : undefined
}

interface WireResult {
  /** 読み取った範囲（部分編集中は曲げ直す範囲だけ）の結果。番号は範囲の始端が 0 */
  refine: WireRefine
  next: Design
  /** refine の番号 0 が、next の何番目の測定点か */
  offset: number
  /** next の測定点ごとの位置 [mm] と折れ角 [deg] */
  stationS: number[]
  foldDeg: number[]
  /** 範囲の測定点ごとの外径 [mm] */
  outer: number[]
  /** 線がかすれて見つけにくかった位置（写真の座標） */
  weak: Pt2[]
  /** 補正を使うが、写真の解析がまだ終わっていない */
  pending: boolean
}

/** 写真から読み取り、ずれの大きい区間に測定点を足した結果。next は点を足したあとの設計、outer は各測定点の外径 [mm] */
function useWireRefine(): WireResult | null {
  const points = useDesignStore((s) => s.wire?.points)
  const snap = useDesignStore((s) => s.wire?.snap ?? false)
  const url = useDesignStore((s) => s.wire?.url)
  const mode = useDesignStore((s) => s.wire?.mode)
  const autoTrace = useDesignStore((s) => s.wire?.autoTrace)
  const design = useDesignStore((s) => s.design)
  const { profile } = useDerived()
  const dm = useDark(snap && mode === 'tap' ? url : undefined)
  const snapped = useMemo(() => {
    if (mode !== 'tap' || !snap || !dm || !points || points.length < 2) return null
    const r = snapTrace(
      dm.dark,
      points.map(([x, y]) => [x * dm.scale, y * dm.scale] as Pt2),
    )
    if (!r) return null
    const back = (p: Pt2): Pt2 => [p[0] / dm.scale, p[1] / dm.scale]
    return { trace: r.points.map(back), weak: r.weak.map((i) => back(r.points[i])) }
  }, [snap, dm, points, mode])
  return useMemo(() => {
    const trace = mode === 'auto' ? autoTrace : (snapped?.trace ?? points)
    if (!trace || !profile || trace.length < 2) return null
    // 部分編集中は、写真の針金を曲げ直す範囲だけの形として読み取り、範囲の外の測定点はそのまま残す
    const S = profile.stations.map((st) => st.s)
    const [a, b] = partialRange(design) ?? [0, S.length - 1]
    const refine = refineForWire(trace, S.slice(a, b + 1).map((s) => s - S[a]), 3, MIN_PIECE, SMOOTH_MM, gentleOf(design.fabrication), MIN_FOLD_PIECE)
    if (!refine) return null
    const stationS = [...S.slice(0, a), ...refine.stationS.map((s) => s + S[a]), ...S.slice(b + 1)]
    const foldDeg = stationS.map((_, i) => (i > a && i < a + refine.stationS.length - 1 ? refine.fit.foldDeg[i - a] : 0))
    const next = designWithStations(design, stationS)
    const pr = computeProfile(next.points, { diameterKind: next.diameterKind, thickness: next.thickness })
    return {
      refine,
      next,
      offset: a,
      stationS,
      foldDeg,
      outer: pr.ok ? pr.profile.stations.slice(a, a + refine.stationS.length).map((st) => st.outer) : [],
      weak: mode === 'tap' ? (snapped?.weak ?? []) : [],
      pending: mode === 'tap' && snap && !snapped,
    }
  }, [points, profile, design, snapped, snap, mode, autoTrace])
}

/** 写真の座標 → 表示の座標。反転してから時計回りに回す */
function viewTransform(w: Pick<WireTrace, 'rot' | 'flipH' | 'flipV'>, W: number, H: number) {
  const to = ([x0, y0]: Pt2): Pt2 => {
    const x = w.flipH ? W - x0 : x0
    const y = w.flipV ? H - y0 : y0
    if (w.rot === 90) return [H - y, x]
    if (w.rot === 180) return [W - x, H - y]
    if (w.rot === 270) return [y, W - x]
    return [x, y]
  }
  const o = to([0, 0])
  const ex = to([1, 0])
  const ey = to([0, 1])
  const [a, b, c, d] = [ex[0] - o[0], ex[1] - o[1], ey[0] - o[0], ey[1] - o[1]]
  const det = a * d - b * c
  const from = ([X, Y]: Pt2): Pt2 => [(d * (X - o[0]) - c * (Y - o[1])) / det, (-b * (X - o[0]) + a * (Y - o[1])) / det]
  const side = w.rot === 90 || w.rot === 270
  return { to, from, matrix: `matrix(${a} ${b} ${c} ${d} ${o[0]} ${o[1]})`, vw: side ? H : W, vh: side ? W : H }
}

/** 針金の写真。タップでなぞり、入力済みの寸法どおりの太さでチャンバーの輪郭を重ねる */
export function WirePhotoView() {
  const wire = useDesignStore((s) => s.wire)
  const addWirePoint = useDesignStore((s) => s.addWirePoint)
  const result = useWireRefine()
  const partial = useDesignStore((s) => !!s.design.partial)
  const svgRef = useRef<SVGSVGElement>(null)
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)

  useEffect(() => {
    if (!wire) return
    const img = new Image()
    img.onload = () => setSize({ w: img.naturalWidth, h: img.naturalHeight })
    img.onerror = () => setSize(null)
    img.src = wire.url
  }, [wire?.url]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!wire) return null
  if (!size) return <div className="flex h-full items-center justify-center bg-[#eee] p-6 text-center">写真を読み込んでいます（表示されない場合は JPEG で選び直してください）</div>

  const vt = viewTransform(wire, size.w, size.h)
  const onClick = (e: MouseEvent<SVGSVGElement>) => {
    const m = svgRef.current?.getScreenCTM()
    if (!m) return
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse())
    addWirePoint(vt.from([p.x, p.y]))
  }

  const r = Math.max(size.w, size.h) / 200
  const line = (pts: readonly Pt2[]) => pts.map((p) => vt.to(p).join(',')).join(' ')
  const fit = result?.refine.fit
  const outer = result?.outer ?? []
  const v = fit ? fit.vertices.map(vt.to) : []
  const n = v.length

  // 区間ごとに、両端の外径を幅にした台形（写真上の px）
  const pieces = fit
    ? v.slice(1).map((b, j) => {
        const a = v[j]
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
        const nx = -(b[1] - a[1]) / len
        const ny = (b[0] - a[0]) / len
        const h0 = outer[j] / fit.mmPerPx / 2
        const h1 = outer[j + 1] / fit.mmPerPx / 2
        return [
          [a[0] + nx * h0, a[1] + ny * h0],
          [b[0] + nx * h1, b[1] + ny * h1],
          [b[0] - nx * h1, b[1] - ny * h1],
          [a[0] - nx * h0, a[1] - ny * h0],
        ]
          .map((p) => p.join(','))
          .join(' ')
      })
    : []

  // 端のラベルは、チャンバーの外側（端から先へ延ばした位置）に置く
  const endLabel = (at: Pt2, toward: Pt2, dia: number, text: string, color: string) => {
    const dx = at[0] - toward[0]
    const dy = at[1] - toward[1]
    const l = Math.hypot(dx, dy) || 1
    const off = (fit ? dia / fit.mmPerPx / 2 : 0) + r * 5
    return (
      <text
        x={at[0] + (dx / l) * off}
        y={at[1] + (dy / l) * off}
        fontSize={r * 4}
        fontWeight="bold"
        textAnchor="middle"
        dominantBaseline="middle"
        fill={color}
        stroke="#fff"
        strokeWidth={r * 0.8}
        paintOrder="stroke"
      >
        {text}
      </text>
    )
  }

  return (
    <div className="h-full bg-[#222]">
      <svg ref={svgRef} viewBox={`0 0 ${vt.vw} ${vt.vh}`} className={`h-full w-full touch-manipulation ${wire.mode === 'tap' ? 'cursor-crosshair' : ''}`} onClick={onClick}>
        <g transform={vt.matrix}>
          <image href={wire.url} width={size.w} height={size.h} />
        </g>
        {pieces.map((pts, j) => (
          <polygon key={j} points={pts} fill="rgba(239,68,68,0.28)" stroke="#ef4444" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
        ))}
        {wire.mode === 'tap' && (
          <polyline points={line(wire.points)} fill="none" stroke="#2b7fff" strokeWidth={1.5} strokeDasharray="6 4" vectorEffect="non-scaling-stroke" />
        )}
        {result && !result.pending && (
          <polyline points={line(result.refine.trace)} fill="none" stroke="#facc15" strokeWidth={2.5} vectorEffect="non-scaling-stroke" />
        )}
        {result?.weak.map((p, i) => {
          const q = vt.to(p)
          return <circle key={`w${i}`} cx={q[0]} cy={q[1]} r={r * 0.5} fill="#f97316" />
        })}
        {wire.mode === 'tap' && wire.points.map((p, i) => {
          const q = vt.to(p)
          return <circle key={i} cx={q[0]} cy={q[1]} r={r * 0.6} fill={i === 0 ? '#16a34a' : '#2b7fff'} />
        })}
        {fit &&
          v.map((q, i) => (
            <text key={i} x={q[0] + r} y={q[1] - r} fontSize={r * 2.5} fill="#ef4444" stroke="#fff" strokeWidth={r * 0.4} paintOrder="stroke">
              {i + 1 + (result?.offset ?? 0)}
            </text>
          ))}
        {n >= 2 && endLabel(v[0], v[1], outer[0], partial ? '始め' : '入口', '#16a34a')}
        {n >= 2 && endLabel(v[n - 1], v[n - 2], outer[n - 1], partial ? '終わり' : '出口', '#ea580c')}
      </svg>
    </div>
  )
}

/** 曲げタブの「写真から読み取る」の操作欄 */
export function WirePanel({ view, onView }: { view: 'photo' | '3d'; onView: (v: 'photo' | '3d') => void }) {
  const design = useDesignStore((s) => s.design)
  const wire = useDesignStore((s) => s.wire)
  const { openWire, undoWirePoint, clearWirePoints, reverseWirePoints, rotateWire, toggleWireFlip, setWireSnap, setAutoTrace, confirmAutoTrace, switchToTapMode, closeWire, applyWire } =
    useDesignStore.getState()
  const draft = useDesignStore((s) => s.draft)
  const { profile } = useDerived()
  const result = useWireRefine()
  const fileRef = useRef<HTMLInputElement>(null)
  const searching = wire?.mode === 'auto' && wire.autoTrace === undefined
  const dm = useDark(searching ? wire?.url : undefined)

  // 写真を選んだら、まずタップなしで針金を探す
  useEffect(() => {
    if (!searching || dm === undefined) return
    const found = dm ? detectWire(dm.dark) : null
    setAutoTrace(found && dm ? found.map(([x, y]) => [x / dm.scale, y / dm.scale] as Pt2) : null)
  }, [searching, dm, setAutoTrace])

  if (!wire) {
    return (
      <fieldset className="group">
        <legend>針金の写真から読み取る</legend>
        <p>床に置いた針金を真上から撮った写真をなぞって、各測定点の曲げを求めます。入口と出口が針金の両端に来るように縮尺を決めます。</p>
        {design.partial && <p className="mt-1">部分編集中は、曲げ直す範囲だけの針金を撮ってください。範囲の始めと終わりが針金の両端に来るように縮尺を決め、範囲の内側の曲げだけを置き換えます。</p>}
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) {
              openWire(URL.createObjectURL(f))
              onView('photo')
            }
            e.target.value = ''
          }}
        />
        <button className="btn mt-2" disabled={!!draft || !profile || foldablePoints(design).length === 0} onClick={() => fileRef.current?.click()}>
          写真を選ぶ
        </button>
      </fieldset>
    )
  }

  const fit = result?.refine.fit
  const next = result?.next ?? design
  const mirrored = wireMirrored(wire)
  const problem = result ? foldsProblem(next, withWireFolds(next, result.foldDeg, mirrored)) : null
  const sOf = (i: number) => result?.stationS[i] ?? NaN
  const off = result?.offset ?? 0
  const oldIds = new Set(design.points.map((p) => p.id))
  const added = next.points.length - design.points.length
  const rows = result ? foldablePoints(next).map((i) => ({ i, deg: mirrored ? -result.foldDeg[i] : result.foldDeg[i], isNew: !oldIds.has(next.points[i].id) })) : []
  const stuck = result ? result.refine.stuck.map((j) => ({ j, d: fit!.segDeviation[j] })) : []

  return (
    <fieldset className="group">
      <legend>針金の写真から読み取る</legend>
      {wire.mode === 'auto' && searching && <p>写真から針金を探しています…</p>}
      {wire.mode === 'auto' && !searching && !wire.autoOk && (
        <div className="rounded border-2 border-[#facc15] bg-[#fefce8] p-2">
          <p className="font-bold">この線で合っていますか？</p>
          <p className="text-sm">写真の針金に、黄色の線が端から端まで重なっているかを見てください。</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button className="btn primary" onClick={confirmAutoTrace}>
              はい、この線で進める
            </button>
            <button className="btn" onClick={switchToTapMode}>
              いいえ、タップで指定する
            </button>
          </div>
        </div>
      )}
      {wire.mode === 'auto' && wire.autoOk && (
        <p>
          写真から見つけた線（黄色）で計算しています。{' '}
          <button className="btn !min-h-7 !px-2" onClick={switchToTapMode}>
            タップで指定し直す
          </button>
        </p>
      )}
      {wire.mode === 'tap' && (
        <>
          <p>入口側の端から順に、針金に沿って大まかにタップしてください（青い点線）。曲がり角ごとに 5〜10 点ほどで足ります。タップを目印に写真の針金を探して吸い付けた線が黄色、入力した寸法どおりの太さのチャンバーが赤い帯です。</p>
          <label className="mt-2 flex items-center gap-1">
            <input type="checkbox" checked={wire.snap} onChange={(e) => setWireSnap(e.target.checked)} /> 写真の針金に吸い付ける（外すと、タップした点を結んだ線を使います）
          </label>
        </>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button className={`btn ${view === 'photo' ? 'on' : ''}`} onClick={() => onView('photo')}>
          写真
        </button>
        <button className={`btn ${view === '3d' ? 'on' : ''}`} onClick={() => onView('3d')}>
          3D
        </button>
        {wire.mode === 'tap' && (
          <>
            <span className="pl-2">{wire.points.length} 点</span>
            <button className="btn" disabled={wire.points.length === 0} onClick={undoWirePoint}>
              1 点戻す
            </button>
            <button className="btn" disabled={wire.points.length === 0} onClick={clearWirePoints}>
              やり直す
            </button>
          </>
        )}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button className="btn" disabled={!result} onClick={reverseWirePoints}>
          入口と出口を入れ替える
        </button>
        <button className="btn" onClick={rotateWire}>
          90° 回す
        </button>
        <button className={`btn ${wire.flipV ? 'on' : ''}`} onClick={() => toggleWireFlip('v')}>
          上下反転
        </button>
        <button className={`btn ${wire.flipH ? 'on' : ''}`} onClick={() => toggleWireFlip('h')}>
          左右反転
        </button>
      </div>
      <p className="mt-1 text-sm">写真をバイクを横から見た向きにそろえてください。反転すると曲がる向き（上・下）が逆になります。回すだけなら曲げは変わりません。</p>

      {fit && (
        <>
          <p className="mt-2">縮尺 {fit.mmPerPx.toFixed(3)} mm/px（入口と出口を針金の両端に合わせています）</p>
          {added > 0 && <p className="mt-1">針金とのずれが 3mm 以内、継ぎ目の折れ角が {gentleOf(design.fabrication)}° 以内になるように、測定点を {added} 点足します（表の「追加」）。直径は前後の点から補うので、形と容積は変わりません。</p>}
          <div className="sunken mt-1 overflow-x-auto">
            <table className="grid">
              <thead>
                <tr>
                  <th>測定点</th>
                  <th>位置 s</th>
                  <th>方向</th>
                  <th>角度</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ i, deg, isNew }) => (
                  <tr key={i}>
                    <td className="text-center">
                      No.{i + 1}
                      {isNew && <span className="pl-1 text-xs text-[#2b7fff]">追加</span>}
                    </td>
                    <td className="text-right font-mono">{sOf(i).toFixed(0)}</td>
                    <td className="text-center">{Math.abs(deg) < 0.05 ? '―' : deg > 0 ? '上' : '下'}</td>
                    <td className={`text-right font-mono ${Math.abs(deg) > MAX_FOLD_DEG ? 'text-red-600' : ''}`}>{Math.abs(deg).toFixed(1)}°</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {(result?.refine.stuckFold ?? []).map((j) => (
            <p key={`f${j}`} className="warn mt-1">
              △ No.{j + 1 + off} の折れ角が {Math.abs(fit!.foldDeg[j]).toFixed(1)}° あり、{gentleOf(design.fabrication)}° を超えています。これ以上分けると部品が {MIN_FOLD_PIECE}mm より短くなるため、分けていません。
            </p>
          ))}
          {stuck.map(({ j, d }) => (
            <p key={j} className="warn mt-1">
              △ No.{j + 1 + off}〜No.{j + 2 + off} の間で針金とのずれが最大 {d.toFixed(0)}mm 残っています。これ以上分けると部品が {MIN_PIECE}mm より短くなるため、分けていません。
            </p>
          ))}
          {result && result.weak.length > 0 && (
            <p className="warn mt-1">△ 針金が見つけにくい箇所があります（写真のオレンジの点）。その付近を針金の真上に近い位置でタップし直すか、吸い付けを外してください。</p>
          )}
          {problem && <p className="warn mt-1">× {problem}</p>}
        </>
      )}

      <div className="mt-2 flex gap-2">
        <button className="btn primary" disabled={!fit || !!problem || !!result?.pending || (wire.mode === 'auto' && !wire.autoOk)} onClick={() => result && applyWire(result.stationS, result.foldDeg)}>
          曲げに反映
        </button>
        <button
          className="btn"
          onClick={() => {
            closeWire()
            onView('3d')
          }}
        >
          閉じる
        </button>
      </div>
      <p className="mt-1 text-sm">反映すると、今ある曲げはすべて置き換わり、足した測定点が寸法の一覧に入ります。</p>
    </fieldset>
  )
}
