import { gentleOf } from '../geometry/fabrication'
import { foldParams, MAX_FOLD_DEG, MIN_FOLD_PIECE } from '../geometry/fold'
import { bendProblem, draftFold, foldablePoints, partialRange, pieceLabels, steepFolds, useDesignStore } from '../store/designStore'
import { useDerived } from '../store/derived'
import { NumberField } from './NumberField'
import { WirePanel } from './WireTrace'

const DIRS = [
  { deg: 0, label: '上' },
  { deg: 90, label: '手前' },
  { deg: 180, label: '下' },
  { deg: 270, label: '奥' },
]

export function BendTab({ wireView, onWireView }: { wireView: 'photo' | '3d'; onWireView: (v: 'photo' | '3d') => void }) {
  const design = useDesignStore((s) => s.design)
  const wire = useDesignStore((s) => s.wire)
  const draft = useDesignStore((s) => s.draft)
  const { startBend, pickPoint, confirmPick, setPhi, confirmDir, setAmount, confirmAmount, cancelBend, removeBend, removeAllBends, spreadSteepFolds, endPartial } = useDesignStore.getState()
  const { profile, check } = useDerived()
  if (!profile || !check) return <p>寸法にエラーがあるため曲げられません。</p>

  const candidates = foldablePoints(design)
  const f = draftFold(design, draft)
  const problem = f ? bendProblem(design, f) : null
  const sOf = (i: number) => profile.stations[i]?.s ?? NaN
  const range = partialRange(design)
  const editable = new Set(candidates)
  const steep = steepFolds(design).filter((i) => !range || editable.has(i))
  const labels = pieceLabels(design)
  const gentle = gentleOf(design.fabrication)
  const setFabrication = useDesignStore.getState().setFabrication
  const folds = design.points
    .map((p, i) => ({ i, fold: design.folds.find((x) => x.pointId === p.id) }))
    .filter((x): x is { i: number; fold: NonNullable<typeof x.fold> } => !!x.fold)

  return (
    <div className="flex flex-col gap-3">
      {range && (
        <fieldset className="group border-[#2b7fff]">
          <legend>部分編集中</legend>
          <p>
            部品 {labels[range[0]]}
            {range[1] - 1 > range[0] ? `〜${labels[range[1] - 1]}` : ''} を曲げ直しています。曲げられるのは範囲の内側の測定点（No.{range[0] + 2}〜No.{range[1]}）だけです。
          </p>
          <p className="mt-1 text-sm">選んでいない部品との継ぎ目（No.{range[0] + 1} と No.{range[1] + 1}）の角度と寸法は変えないので、印刷済みの部品とそのままつながります。曲げ直した区間の向きが変わると、その先の部品は形を保ったまま位置が動きます。</p>
          <button className="btn mt-2" disabled={!!draft} onClick={endPartial}>
            部分編集を終える
          </button>
        </fieldset>
      )}
      {!draft && !wire && (
        <button className="btn primary self-start" disabled={candidates.length === 0} onClick={startBend}>
          曲げを追加
        </button>
      )}
      {!draft && candidates.length === 0 && <p>曲げるには、寸法タブで測定点を 3 点以上入力してください（先頭と末尾以外の測定点で曲げます）。</p>}

      {draft && (
        <fieldset className="group">
          <legend>曲げを追加（手順 {draft.step === 'pick' ? 1 : draft.step === 'dir' ? 2 : 3} / 3）</legend>
          {draft.step === 'pick' && (
            <>
              <p>折る測定点を選んでください。3D 画面をタップしても選べます。区間の途中で曲げたいときは、先に寸法タブの「挿入」で測定点を追加してください。</p>
              <div className="mt-2 flex flex-wrap gap-1">
                {candidates.map((i) => (
                  <button key={i} className={`btn !px-2 ${draft.index === i ? 'on' : ''}`} onClick={() => pickPoint(i)}>
                    No.{i + 1}（{sOf(i).toFixed(0)}mm）
                  </button>
                ))}
              </div>
              <div className="mt-2 flex gap-2">
                <button className="btn primary" disabled={draft.index === null} onClick={confirmPick}>
                  決定
                </button>
                <button className="btn" onClick={cancelBend}>
                  取消
                </button>
              </div>
            </>
          )}

          {draft.step === 'dir' && (
            <>
              <p>測定点 No.{draft.index + 1} から先を曲げる方向を、軸まわりの角度で指定してください。3D 画面の赤い矢印の向きに曲がります。矢印が見えにくいときは 3D 画面をドラッグして回してください。</p>
              <div className="mt-2 flex flex-wrap gap-1">
                {DIRS.map((d) => (
                  <button key={d.deg} className={`btn ${Math.round(draft.phiDeg) === d.deg ? 'on' : ''}`} onClick={() => setPhi(d.deg)}>
                    {d.label}（{d.deg}°）
                  </button>
                ))}
              </div>
              <div className="mt-2 flex items-center gap-2">
                <button className="btn" onClick={() => setPhi(draft.phiDeg - 5)}>
                  −5°
                </button>
                <NumberField value={Math.round(draft.phiDeg * 10) / 10} onChange={setPhi} className="w-20" label="方向" />
                <span>°</span>
                <button className="btn" onClick={() => setPhi(draft.phiDeg + 5)}>
                  ＋5°
                </button>
              </div>
              <div className="mt-2 flex gap-2">
                <button className="btn primary" onClick={confirmDir}>
                  決定
                </button>
                <button className="btn" onClick={cancelBend}>
                  取消
                </button>
              </div>
            </>
          )}

          {draft.step === 'amount' && (
            <>
              <p>
                測定点 No.{draft.index + 1} で、方向 {draft.phiDeg.toFixed(0)}° に曲げる角度を指定してください（{MAX_FOLD_DEG}° まで）。3D 画面に結果を表示しています。
              </p>
              <div className="mt-2 flex items-center gap-1">
                <span className="pr-1">曲げ角度</span>
                <button className="btn !px-2" onClick={() => setAmount({ thetaDeg: Math.max(0, draft.thetaDeg - 5) })}>
                  −5
                </button>
                <NumberField value={draft.thetaDeg} onChange={(v) => setAmount({ thetaDeg: v })} min={0} className="w-20" label="曲げ角度" />
                <button className="btn !px-2" onClick={() => setAmount({ thetaDeg: draft.thetaDeg + 5 })}>
                  ＋5
                </button>
                <span>°</span>
              </div>
              {problem && <p className="warn mt-1">決定できません: {problem}</p>}
              <div className="mt-2 flex gap-2">
                <button className="btn primary" disabled={!!problem || !(draft.thetaDeg >= 0)} onClick={() =>
                    confirmAmount(
                      draft.thetaDeg > gentle + 1e-6 &&
                        window.confirm(
                          `折れ角 ${draft.thetaDeg.toFixed(1)}° は ${gentle}° を超えていて、継ぎ目が急になり溶接しにくくなります。\n\n自動で部品を細かく分けて対応しますか？（同じ向きの ${gentle}° 以下の曲げに分けます。部品は最短 ${MIN_FOLD_PIECE}mm）\n\n［キャンセル］を押すと、分けずにこのまま曲げます。`,
                        ),
                    )
                  }>
                  決定
                </button>
                <button className="btn" onClick={cancelBend}>
                  取消
                </button>
              </div>
            </>
          )}
        </fieldset>
      )}

      <fieldset className="group">
        <legend>継ぎ目 1 か所の折れ角の上限</legend>
        <div className="flex items-center gap-1">
          <NumberField
            value={gentle}
            min={1}
            disabled={!!draft}
            label="継ぎ目 1 か所の折れ角の上限"
            onChange={(v) => v >= 1 && setFabrication({ gentleDeg: Math.min(v, MAX_FOLD_DEG) })}
          />
          <span>°</span>
          <span className="pl-2 text-sm text-[#777]">（1〜{MAX_FOLD_DEG}°）</span>
        </div>
        <p className="mt-1 text-sm">これより急な曲げは、部品を細かく分けて数か所で折ります。小さくするほど溶接しやすくなりますが、部品の数が増えます。</p>
      </fieldset>

      <WirePanel view={wireView} onView={onWireView} />

      <fieldset className="group">
        <legend>曲げ一覧</legend>
        {folds.length === 0 ? (
          <p>曲げはまだありません（直線）。</p>
        ) : (
          <div className="sunken overflow-x-auto">
            <table className="grid">
              <thead>
                <tr>
                  <th>測定点</th>
                  <th>位置 s</th>
                  <th>方向</th>
                  <th>角度</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {folds.map(({ i, fold }) => {
                  const p = foldParams(fold)
                  return (
                    <tr key={fold.id}>
                      <td className="text-center">No.{i + 1}</td>
                      <td className="text-right font-mono">{sOf(i).toFixed(0)}</td>
                      <td className="text-right font-mono">{p.phiDeg.toFixed(0)}°</td>
                      <td className={`text-right font-mono ${p.thetaDeg > gentle + 1e-6 ? 'text-red-600' : ''}`}>{p.thetaDeg.toFixed(1)}°</td>
                      <td>
                        <button className="btn !min-h-7 !px-2" disabled={!!draft || !editable.has(i)} onClick={() => removeBend(fold.id)}>
                          削除
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        {steep.length > 0 && (
          <div className="mt-2">
            <p className="warn">
              △ No.{steep.map((i) => i + 1).join('、')} の折れ角が {gentle}° を超えています。継ぎ目の角度が急で、溶接しにくくなります。
            </p>
            <button className="btn primary mt-1" disabled={!!draft} onClick={spreadSteepFolds}>
              なだらかにする（測定点を足して {gentle}° 以下の曲げに分ける）
            </button>
            <p className="mt-1 text-sm">同じ向きの小さな曲げを数か所に分けるので、その先の向きは変わりません。角が少し丸くなる分だけ、その先の位置がわずかに動きます。</p>
          </div>
        )}
        {folds.length > 0 && (
          <button className="btn mt-2" disabled={!!draft} onClick={removeAllBends}>
            {range ? '範囲内の曲げをすべて削除' : '曲げをすべて削除'}
          </button>
        )}
      </fieldset>

      {check.issues.map((i, k) => (
        <p key={k} className="warn">
          {i.level === 'error' ? '×' : '△'} {i.message}
        </p>
      ))}
    </div>
  )
}
