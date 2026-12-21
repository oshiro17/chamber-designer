import { useRef, useState } from 'react'
import { computeProfile } from '../geometry/profile'
import { pieceLabels, startPartial, useDesignStore } from '../store/designStore'
import { copyName, deleteSaved, editedName, listSaved, saveNamed, type SavedDesign } from '../store/library'

const LONG_PRESS_MS = 550

/** ヘッダー右の［保存］［開く］。開くと保存した設計の一覧を出す */
export function Library() {
  const [open, setOpen] = useState(false)
  const [list, setList] = useState<SavedDesign[]>([])
  /** 長押しで部品を選んでいる設計と、選んだ部品の番号（0 始まり） */
  const [pick, setPick] = useState<{ entry: SavedDesign; sel: number[] } | null>(null)
  const press = useRef<number | null>(null)
  const { say, loadDesign, setSavedId, setTab, clearAll } = useDesignStore.getState()

  const startPress = (e: SavedDesign) => {
    cancelPress()
    press.current = window.setTimeout(() => {
      press.current = null
      setPick({ entry: e, sel: [] })
    }, LONG_PRESS_MS)
  }
  const cancelPress = () => {
    if (press.current !== null) window.clearTimeout(press.current)
    press.current = null
  }

  /** 別の設計に切り替える前に、開いている保存ファイルを上書きする。切り替えてよければ、上書きした保存ファイルの名前（上書きしなければ ''）を返す */
  const leaveCurrent = (target: string): string | null => {
    const cur = current()
    if (cur) {
      try {
        return overwrite(cur) ? cur.name : ''
      } catch {
        return window.confirm(`「${cur.name}」に保存できませんでした。保存せずに${target}を開きますか？`) ? '' : null
      }
    }
    return window.confirm(`${target}を開きます。いまの画面の内容は置き換わります（保存していない変更は消えます）`) ? '' : null
  }

  /** 空の設計を開く */
  const createNew = () => {
    const saved = leaveCurrent('新しい設計')
    if (saved === null) return
    clearAll()
    setTab('dimension')
    say(saved ? `「${saved}」を保存して、新しい設計を開きました` : '新しい設計を開きました')
    setOpen(false)
  }

  /** 選んだ部品だけを曲げ直す設計を作り、「名前 編集済み部品」として保存して開く */
  const openPartial = (entry: SavedDesign, sel: number[]) => {
    const i = Math.min(...sel)
    const j = Math.max(...sel)
    const design = startPartial(listSaved().find((x) => x.id === entry.id)?.design ?? entry.design, i, j)
    if (!design) {
      say('寸法にエラーがあるため、部分編集できません')
      return
    }
    const name = editedName(entry.name)
    if (leaveCurrent(`「${name}」`) === null) return
    try {
      const saved = saveNamed(name, design)
      loadDesign(design, name, saved.id)
    } catch {
      loadDesign(design, name, '')
      setSavedId(null)
    }
    setTab('bend')
    const labels = pieceLabels(entry.design)
    say(`部品 ${labels[i]}${j > i ? `〜${labels[j]}` : ''} を曲げ直す「${name}」を作りました。曲げタブで曲げ直してください`)
    setPick(null)
    setOpen(false)
  }

  /** いま開いている保存ファイル。一度も保存していなければ undefined */
  const current = () => {
    const id = useDesignStore.getState().savedId
    return id ? listSaved().find((e) => e.id === id) : undefined
  }

  /** 開いている保存ファイルを今の内容で上書きする。変更がなければ何もしない。上書きしたら true */
  const overwrite = (entry: SavedDesign): boolean => {
    const design = useDesignStore.getState().design
    if (JSON.stringify(design) === JSON.stringify(entry.design)) return false
    saveNamed(entry.name, design)
    return true
  }

  /** 保存したことがあれば上書きし、なければ名前を聞いて保存する。copyOf を渡すと、その設計をコピーとして保存する */
  const save = (copyOf?: SavedDesign) => {
    const cur = copyOf ? undefined : current()
    if (cur) {
      try {
        overwrite(cur)
        say(`「${cur.name}」に上書き保存しました`)
        if (open) setList(listSaved())
      } catch {
        say('保存できませんでした（ブラウザの保存容量が足りないか、プライベートブラウズの可能性があります）')
      }
      return
    }
    const suggested = copyOf ? copyName(copyOf.name) : useDesignStore.getState().design.name
    const name = window.prompt(copyOf ? `「${copyOf.name}」のコピーの名前` : '保存する名前（例: RZ421）', suggested)?.trim()
    if (!name) return
    if (listSaved().some((e) => e.name === name) && !window.confirm(`「${name}」は保存済みです。上書きしますか？`)) return
    try {
      const entry = saveNamed(name, copyOf ? copyOf.design : useDesignStore.getState().design)
      if (!copyOf) setSavedId(entry.id)
      say(copyOf ? `「${name}」としてコピーしました` : `「${name}」を保存しました`)
      if (open) setList(listSaved())
    } catch {
      say('保存できませんでした（ブラウザの保存容量が足りないか、プライベートブラウズの可能性があります）')
    }
  }

  return (
    <div className="relative flex gap-1">
      <button className="btn !min-h-8" onClick={() => save()}>
        保存
      </button>
      <button
        className={`btn !min-h-8 ${open ? 'on' : ''}`}
        onClick={() => {
          setList(listSaved())
          setPick(null)
          setOpen((o) => !o)
        }}
      >
        開く
      </button>
      {open && (
        <div className="absolute right-0 top-10 z-30 max-h-[60dvh] w-[min(92vw,360px)] overflow-y-auto rounded border border-[#ccc] bg-white p-2 shadow-lg">
          {pick ? (
            <PiecePicker
              entry={pick.entry}
              sel={pick.sel}
              onToggle={(k) => setPick((p) => p && { ...p, sel: p.sel.includes(k) ? p.sel.filter((x) => x !== k) : [...p.sel, k] })}
              onOk={() => openPartial(pick.entry, pick.sel)}
              onBack={() => setPick(null)}
            />
          ) : (
            <button className="btn primary mb-2 w-full" onClick={createNew}>
              ＋ 新規作成
            </button>
          )}
          {pick ? null : list.length === 0 ? (
            <p className="p-2 text-[#777]">保存した設計はありません</p>
          ) : (
            <table className="grid">
              <tbody>
                {list.map((e) => (
                  <tr key={e.id}>
                    <td
                      className="select-none"
                      style={{ WebkitTouchCallout: 'none' }}
                      onPointerDown={() => startPress(e)}
                      onPointerUp={cancelPress}
                      onPointerLeave={cancelPress}
                      onPointerCancel={cancelPress}
                      onContextMenu={(ev) => ev.preventDefault()}
                    >
                      <div>{e.name}</div>
                      <div className="text-[12px] text-[#888]">{new Date(e.savedAt).toLocaleString('ja-JP')}</div>
                    </td>
                    <td className="whitespace-nowrap text-right">
                      <button
                        className="btn !min-h-8 !px-2"
                        onClick={() => {
                          const saved = leaveCurrent(`「${e.name}」`)
                          if (saved === null) return
                          loadDesign(listSaved().find((x) => x.id === e.id)?.design ?? e.design, e.name, e.id)
                          if (saved) say(`「${saved}」を保存して「${e.name}」を開きました`)
                          setOpen(false)
                        }}
                      >
                        開く
                      </button>
                      <button className="btn !min-h-8 !px-2" onClick={() => save(e)}>
                        コピー
                      </button>
                      <button
                        className="btn !min-h-8 !px-2"
                        onClick={() => {
                          if (!window.confirm(`「${e.name}」を削除しますか？`)) return
                          deleteSaved(e.id)
                          if (useDesignStore.getState().savedId === e.id) setSavedId(null)
                          setList(listSaved())
                        }}
                      >
                        削除
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {!pick && list.length > 0 && <p className="mt-1 px-1 text-[12px] text-[#888]">名前を長押しすると、部品を選んでその部分だけ曲げ直せます</p>}
        </div>
      )}
    </div>
  )
}

/** 曲げ直す部品を選ぶ。飛び飛びに選んだときは、間の部品もまとめて曲げ直す */
function PiecePicker({ entry, sel, onToggle, onOk, onBack }: { entry: SavedDesign; sel: number[]; onToggle: (k: number) => void; onOk: () => void; onBack: () => void }) {
  const d = entry.design
  const pr = computeProfile(d.points, { diameterKind: d.diameterKind, thickness: d.thickness })
  if (!pr.ok) {
    return (
      <div className="p-2">
        <p>「{entry.name}」は寸法にエラーがあるため、部品を選べません。</p>
        <button className="btn mt-2" onClick={onBack}>
          戻る
        </button>
      </div>
    )
  }
  const st = pr.profile.stations
  const labels = pieceLabels(d)
  const lo = sel.length ? Math.min(...sel) : -1
  const hi = sel.length ? Math.max(...sel) : -2
  return (
    <div className="p-1">
      <p className="font-bold">「{entry.name}」の曲げ直す部品</p>
      <p className="mt-1 text-[13px]">
        選んだ部品だけを曲げ直します。選んでいない部品との継ぎ目の角度と寸法は変えないので、印刷済みの部品はそのまま使えます。保存名は「{entry.name} 編集済み部品」になります。
      </p>
      <div className="mt-2 flex flex-wrap gap-1">
        {labels.map((l, k) => (
          <button key={k} className={`btn !min-h-9 !px-2 ${k >= lo && k <= hi ? 'on' : ''}`} onClick={() => onToggle(k)}>
            {l}
            <span className="pl-1 text-[11px] opacity-70">{(st[k + 1].s - st[k].s).toFixed(0)}mm</span>
          </button>
        ))}
      </div>
      {sel.length > 0 && hi > lo && hi - lo + 1 > sel.length && <p className="mt-1 text-[12px] text-[#888]">間の部品もまとめて曲げ直します。</p>}
      <div className="mt-2 flex gap-2">
        <button className="btn primary" disabled={sel.length === 0} onClick={onOk}>
          選んだ部品を曲げ直す
        </button>
        <button className="btn" onClick={onBack}>
          戻る
        </button>
      </div>
    </div>
  )
}
