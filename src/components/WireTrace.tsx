import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { MAX_FOLD_DEG } from '../geometry/fold'
import { refineForWire, type WireRefine } from '../geometry/wireTrace'
import type { Design } from '../store/design'
import { designWithStations, foldablePoints, foldsProblem, useDesignStore, wireFolds } from '../store/designStore'
import { useDerived } from '../store/derived'

const MIN_PIECE = 25

/** 写真から読み取り、ずれの大きい区間に測定点を足した結果。next は点を足したあとの設計 */
function useWireRefine(): { refine: WireRefine; next: Design } | null {
  const points = useDesignStore((s) => s.wire?.points)
  const design = useDesignStore((s) => s.design)
  const { profile } = useDerived()
  return useMemo(() => {
    if (!points || !profile || points.length < 2) return null
    const refine = refineForWire(points, profile.stations.map((st) => st.s), 3, MIN_PIECE)
    return refine ? { refine, next: designWithStations(design, refine.stationS) } : null
  }, [points, profile, design])
}

/** 針金の写真。タップでなぞり、読み取った測定点の位置を重ねて表示する */
export function WirePhotoView() {
  const wire = useDesignStore((s) => s.wire)
  const addWirePoint = useDesignStore((s) => s.addWirePoint)
  const fit = useWireRefine()?.refine.fit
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

  const onClick = (e: MouseEvent<SVGSVGElement>) => {
    const svg = svgRef.current
    const m = svg?.getScreenCTM()
    if (!svg || !m) return
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse())
    addWirePoint([p.x, p.y])
  }

  const r = Math.max(size.w, size.h) / 200
  const line = (pts: readonly (readonly [number, number])[]) => pts.map((p) => p.join(',')).join(' ')
  return (
    <div className="h-full bg-[#222]">
      <svg ref={svgRef} viewBox={`0 0 ${size.w} ${size.h}`} className="h-full w-full cursor-crosshair touch-manipulation" onClick={onClick}>
        <image href={wire.url} width={size.w} height={size.h} />
        <polyline points={line(wire.points)} fill="none" stroke="#2b7fff" strokeWidth={2.5} vectorEffect="non-scaling-stroke" />
        {wire.points.map((p, i) => (
          <circle key={i} cx={p[0]} cy={p[1]} r={r * 0.6} fill={i === 0 ? '#16a34a' : '#2b7fff'} />
        ))}
        {fit && (
          <>
            <polyline points={line(fit.vertices)} fill="none" stroke="#ef4444" strokeWidth={2} vectorEffect="non-scaling-stroke" />
            {fit.vertices.map((v, i) => (
              <g key={i}>
                <circle cx={v[0]} cy={v[1]} r={r * 0.8} fill="none" stroke="#ef4444" strokeWidth={2} vectorEffect="non-scaling-stroke" />
                <text x={v[0] + r} y={v[1] - r} fontSize={r * 3} fill="#ef4444" stroke="#fff" strokeWidth={r * 0.4} paintOrder="stroke">
                  {i + 1}
                </text>
              </g>
            ))}
          </>
        )}
      </svg>
    </div>
  )
}

/** 曲げタブの「写真から読み取る」の操作欄 */
export function WirePanel({ view, onView }: { view: 'photo' | '3d'; onView: (v: 'photo' | '3d') => void }) {
  const design = useDesignStore((s) => s.design)
  const wire = useDesignStore((s) => s.wire)
  const { openWire, undoWirePoint, clearWirePoints, setWireFlip, closeWire, applyWire } = useDesignStore.getState()
  const draft = useDesignStore((s) => s.draft)
  const { profile } = useDerived()
  const result = useWireRefine()
  const fileRef = useRef<HTMLInputElement>(null)

  if (!wire) {
    return (
      <fieldset className="group">
        <legend>針金の写真から読み取る</legend>
        <p>床に置いた針金を真上から撮った写真をなぞって、各測定点の曲げを求めます。入口と出口が針金の両端に来るように縮尺を決めます。</p>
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
  const problem = fit ? foldsProblem(next, wireFolds(next, fit.foldDeg, wire.flip)) : null
  const sOf = (i: number) => result?.refine.stationS[i] ?? NaN
  const oldIds = new Set(design.points.map((p) => p.id))
  const added = next.points.length - design.points.length
  const rows = fit ? foldablePoints(next).map((i) => ({ i, deg: wire.flip ? -fit.foldDeg[i] : fit.foldDeg[i], isNew: !oldIds.has(next.points[i].id) })) : []
  const stuck = result ? result.refine.stuck.map((j) => ({ j, d: fit!.segDeviation[j] })) : []

  return (
    <fieldset className="group">
      <legend>針金の写真から読み取る</legend>
      <p>入口側の端から順に、針金の上をタップしてください（青線）。赤い線が、測定点で折ったチャンバーの中心軸です。曲がりが強いところは点を細かく打つと正確になります。</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button className={`btn ${view === 'photo' ? 'on' : ''}`} onClick={() => onView('photo')}>
          写真
        </button>
        <button className={`btn ${view === '3d' ? 'on' : ''}`} onClick={() => onView('3d')}>
          3D
        </button>
        <span className="pl-2">{wire.points.length} 点</span>
        <button className="btn" disabled={wire.points.length === 0} onClick={undoWirePoint}>
          1 点戻す
        </button>
        <button className="btn" disabled={wire.points.length === 0} onClick={clearWirePoints}>
          やり直す
        </button>
      </div>
      <label className="mt-2 flex items-center gap-1">
        <input type="checkbox" checked={wire.flip} onChange={(e) => setWireFlip(e.target.checked)} /> 写真の上下を逆にして読む（写真の上がバイクの下側のとき）
      </label>

      {fit && (
        <>
          <p className="mt-2">縮尺 {fit.mmPerPx.toFixed(3)} mm/px（入口と出口を針金の両端に合わせています）</p>
          {added > 0 && <p className="mt-1">針金とのずれが 3mm 以内になるように、測定点を {added} 点足します（表の「追加」）。直径は前後の点から補うので、形と容積は変わりません。</p>}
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
          {stuck.map(({ j, d }) => (
            <p key={j} className="warn mt-1">
              △ No.{j + 1}〜No.{j + 2} の間で針金とのずれが最大 {d.toFixed(0)}mm 残っています。これ以上分けると部品が {MIN_PIECE}mm より短くなるため、分けていません。
            </p>
          ))}
          {problem && <p className="warn mt-1">× {problem}</p>}
        </>
      )}

      <div className="mt-2 flex gap-2">
        <button className="btn primary" disabled={!fit || !!problem} onClick={() => result && applyWire(result.refine.stationS, result.refine.fit.foldDeg)}>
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
