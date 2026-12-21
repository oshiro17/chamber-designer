import { useState } from 'react'
import { useDesignStore } from '../store/designStore'
import { copyName, deleteSaved, listSaved, saveNamed, type SavedDesign } from '../store/library'

/** ヘッダー右の［保存］［開く］。開くと保存した設計の一覧を出す */
export function Library() {
  const [open, setOpen] = useState(false)
  const [list, setList] = useState<SavedDesign[]>([])
  const { say, loadDesign, setSavedId, setTab, clearAll } = useDesignStore.getState()

  /** 別の設計に切り替える前に、開いている保存ファイルを上書きする。切り替えてよければ、上書きした保存ファイルの名前（上書きしなければ ''）を返す */
  const leaveCurrent = (target: string): string | null => {
    const cur = current()
    if (cur) {
      try {
        return overwrite(cur) || ''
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

  /** いま開いている保存ファイル。一度も保存していなければ undefined */
  const current = () => {
    const id = useDesignStore.getState().savedId
    return id ? listSaved().find((e) => e.id === id) : undefined
  }

  /** 名前（ヘッダーの名前欄）を前回の保存から変えていれば、その新しい名前。変えていなければ undefined */
  const renamedTo = (entry: SavedDesign): string | undefined => {
    const name = useDesignStore.getState().design.name.trim()
    return name && name !== entry.design.name.trim() && name !== entry.name ? name : undefined
  }

  /**
   * 開いている保存ファイルを今の内容で保存する。名前を変えていれば新しいファイルとして保存し、以降はそちらを開いている扱いにする。
   * 変更がなければ何もしない。保存したら保存先の名前を返す
   */
  const overwrite = (entry: SavedDesign): string | false => {
    const design = useDesignStore.getState().design
    const renamed = renamedTo(entry)
    if (renamed) {
      if (listSaved().some((e) => e.name === renamed && e.id !== entry.id) && !window.confirm(`「${renamed}」は保存済みです。上書きしますか？`)) return false
      setSavedId(saveNamed(renamed, design).id)
      return renamed
    }
    if (JSON.stringify(design) === JSON.stringify(entry.design)) return false
    saveNamed(entry.name, design)
    return entry.name
  }

  /** 保存したことがあれば上書きし、なければ名前を聞いて保存する。copyOf を渡すと、その設計をコピーとして保存する */
  const save = (copyOf?: SavedDesign) => {
    const cur = copyOf ? undefined : current()
    if (cur) {
      try {
        const to = overwrite(cur)
        say(to && to !== cur.name ? `「${to}」として新しく保存しました` : `「${cur.name}」に上書き保存しました`)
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
          setOpen((o) => !o)
        }}
      >
        開く
      </button>
      {open && (
        <div className="absolute right-0 top-10 z-30 max-h-[60dvh] w-[min(92vw,360px)] overflow-y-auto rounded border border-[#ccc] bg-white p-2 shadow-lg">
          <div className="mb-2 flex gap-2">
            <button className="btn primary flex-1" onClick={createNew}>
              ＋ 新規作成
            </button>
            <button className="btn !px-3" aria-label="閉じる" onClick={() => setOpen(false)}>
              ×
            </button>
          </div>
          {list.length === 0 ? (
            <p className="p-2 text-[#777]">保存した設計はありません</p>
          ) : (
            <table className="grid">
              <tbody>
                {list.map((e) => (
                  <tr key={e.id}>
                    <td>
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
        </div>
      )}
    </div>
  )
}
