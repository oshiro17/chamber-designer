import { useState } from 'react'
import { SEAM_DIRS } from '../geometry/fabrication'
import { foldParams } from '../geometry/fold'
import type { Page } from '../output/layout'
import { pagesToPdf } from '../output/pdf'
import { pieceLabels, useDesignStore } from '../store/designStore'
import { useDerived } from '../store/derived'
import { downloadBlob } from '../store/persist'
import { saveCurrent } from '../store/saveCurrent'
import { NumberField } from './NumberField'

/** 浮動小数の誤差だけを落とす。入力途中の値を丸めて書き換えないよう桁は多めに残す */
const round = (v: number, d = 6) => Math.round(v * 10 ** d) / 10 ** d

/** 部品ごとの長さ・直径・次の部品との角度を表で直し、基準から型紙が変わった部品だけを印刷する */
export function PartEditTab({ changed, pages }: { changed: number[] | null; pages: Page[] }) {
  const design = useDesignStore((s) => s.design)
  const { setPieceLength, setPointDiameter, setJointFold, setBase, setFabrication, revertPiece, revertAll, splitPiece } = useDesignStore.getState()
  const { profile } = useDerived()
  const [busy, setBusy] = useState(false)
  if (!profile) return <p>寸法にエラーがあるため部分編集できません。寸法タブを確認してください。</p>

  const labels = pieceLabels(design)
  const kind = design.diameterKind === 'outer' ? '外径' : '内径'
  const changedSet = new Set(changed ?? [])
  const seams = design.fabrication.pieceSeams ?? {}
  const seamLabel = (deg: number) => SEAM_DIRS.find((d) => d.deg === deg)?.label ?? `${deg}°`
  // 'all' は全体の溶接位置に合わせる（個別の指定を消す）
  const setSeam = (k: number, v: string) => {
    const next = { ...seams }
    if (v === 'all') delete next[k]
    else next[k] = Number(v)
    setFabrication({ pieceSeams: next })
  }
  const foldAt = (i: number) => {
    const f = design.folds.find((x) => x.pointId === design.points[i]?.id)
    return f ? foldParams(f) : { phiDeg: 0, thetaDeg: 0 }
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm">
        値を変えると 3D にすぐ反映されます。{kind}は隣の部品と共有しているので、端の{kind}を変えると隣の部品の端も同じ値になります。角度は次の部品との継ぎ目の折れ角で、方向は 0° = 上、90° = 手前、180° = 下、270° = 奥です。
      </p>
      <div className="overflow-x-auto">
        <table className="grid whitespace-nowrap">
          <thead>
            <tr>
              <th>部品</th>
              <th>長さ mm</th>
              <th>始端{kind}</th>
              <th>終端{kind}</th>
              <th>次との角度°</th>
              <th>方向°</th>
              <th>溶接位置</th>
              <th>差分</th>
              <th>区切り</th>
            </tr>
          </thead>
          <tbody>
            {labels.map((l, k) => {
              const last = k === labels.length - 1
              const f = foldAt(k + 1)
              const hit = changedSet.has(k)
              return (
                <tr key={design.points[k].id} style={hit ? { background: '#fde2e2' } : undefined}>
                  <td className="text-center font-bold">{l}</td>
                  <td>
                    <NumberField className="w-20" label={`部品 ${l} の長さ`} value={design.points[k + 1].distance} onChange={(v) => setPieceLength(k, v)} />
                  </td>
                  <td>
                    <NumberField className="w-16" label={`部品 ${l} の始端の${kind}`} value={design.points[k].diameter} onChange={(v) => setPointDiameter(k, v)} />
                  </td>
                  <td>
                    <NumberField className="w-16" label={`部品 ${l} の終端の${kind}`} value={design.points[k + 1].diameter} onChange={(v) => setPointDiameter(k + 1, v)} />
                  </td>
                  <td>
                    {!last && <NumberField className="w-16" label={`部品 ${l} と次の部品の角度`} value={round(f.thetaDeg)} onChange={(v) => setJointFold(k + 1, f.phiDeg, v)} />}
                  </td>
                  <td>
                    {!last && (
                      <NumberField className="w-16" label={`部品 ${l} と次の部品の折れる方向`} disabled={f.thetaDeg < 1e-6} value={round(f.phiDeg)} onChange={(v) => setJointFold(k + 1, v, f.thetaDeg)} />
                    )}
                  </td>
                  <td>
                    <select aria-label={`部品 ${l} の溶接位置`} value={seams[k] === undefined ? 'all' : String(seams[k])} onChange={(e) => setSeam(k, e.target.value)}>
                      <option value="all">全体（{seamLabel(design.fabrication.seam)}）</option>
                      {SEAM_DIRS.map((d) => (
                        <option key={d.deg} value={d.deg}>
                          {d.label}
                        </option>
                      ))}
                      {seams[k] !== undefined && !SEAM_DIRS.some((d) => d.deg === seams[k]) && <option value={seams[k]}>{seams[k]}°</option>}
                    </select>
                  </td>
                  <td className="text-center">
                    {hit && (
                      <>
                        変更
                        <button className="btn ml-1 !min-h-7 !px-2" onClick={() => revertPiece(k)}>
                          戻す
                        </button>
                      </>
                    )}
                  </td>
                  <td className="text-center">
                    <button className="btn !min-h-7 !px-2" aria-label={`部品 ${l} を 2 つに分ける`} title="この部品を真ん中で 2 つに分ける" onClick={() => splitPiece(k)}>
                      ＋
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <fieldset className="group">
        <legend>差分の基準</legend>
        {changed === null ? (
          <p className="text-sm">基準の形を展開できないため、差分を調べられません。</p>
        ) : changed.length === 0 ? (
          <p className="text-sm">基準の形から型紙が変わった部品はありません。</p>
        ) : (
          <p className="text-sm">
            型紙が変わった部品は {changed.map((k) => labels[k]).join('、')} です（3D の赤い部品）。それ以外の部品は向きや位置が変わっても型紙は同じなので、印刷済みのものをそのまま使えます。
          </p>
        )}
        <div className="mt-2 flex flex-wrap gap-2">
          <button className="btn !min-h-8" onClick={setBase}>
            今の形を基準にする
          </button>
          <button className="btn !min-h-8" disabled={!changed || changed.length === 0} onClick={revertAll}>
            すべて基準に戻す
          </button>
        </div>
      </fieldset>

      <button
        className="btn primary self-start"
        disabled={busy || pages.length === 0}
        onClick={async () => {
          setBusy(true)
          try {
            downloadBlob('chamber-diff-A3.pdf', (await pagesToPdf(pages)) as BlobPart, 'application/pdf')
          } finally {
            setBusy(false)
          }
        }}
      >
        {busy ? '作成中…' : `差分印刷（${changed?.length ?? 0} 部品・${pages.length} ページ）`}
      </button>
      <button className="btn self-start" onClick={saveCurrent}>
        この部品を上書き保存
      </button>
    </div>
  )
}
