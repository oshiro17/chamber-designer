import { useDesignStore } from './designStore'
import { listSaved, saveNamed, type SavedDesign } from './library'

/** いま開いている保存ファイル。一度も保存していなければ undefined */
export function current(): SavedDesign | undefined {
  const id = useDesignStore.getState().savedId
  return id ? listSaved().find((e) => e.id === id) : undefined
}

/** 名前（ヘッダーの名前欄）を前回の保存から変えていれば、その新しい名前。変えていなければ undefined */
function renamedTo(entry: SavedDesign): string | undefined {
  const name = useDesignStore.getState().design.name.trim()
  return name && name !== entry.design.name.trim() && name !== entry.name ? name : undefined
}

/**
 * 開いている保存ファイルを今の内容で保存する。名前を変えていれば新しいファイルとして保存し、以降はそちらを開いている扱いにする。
 * 変更がなければ何もしない。保存したら保存先の名前を返す
 */
export function overwrite(entry: SavedDesign): string | false {
  const design = useDesignStore.getState().design
  const renamed = renamedTo(entry)
  if (renamed) {
    if (listSaved().some((e) => e.name === renamed && e.id !== entry.id) && !window.confirm(`「${renamed}」は保存済みです。上書きしますか？`)) return false
    useDesignStore.getState().setSavedId(saveNamed(renamed, design).id)
    return renamed
  }
  if (JSON.stringify(design) === JSON.stringify(entry.design)) return false
  saveNamed(entry.name, design)
  return entry.name
}

export const SAVE_FAILED = '保存できませんでした（ブラウザの保存容量が足りないか、プライベートブラウズの可能性があります）'

/** 今の設計を保存する。保存したことがあれば上書きし（名前を変えていれば新しいファイル）、なければ名前を聞いて保存する */
export function saveCurrent(): void {
  const { say, setSavedId, design } = useDesignStore.getState()
  const cur = current()
  if (cur) {
    try {
      const to = overwrite(cur)
      say(to && to !== cur.name ? `「${to}」として新しく保存しました` : `「${cur.name}」に上書き保存しました`)
    } catch {
      say(SAVE_FAILED)
    }
    return
  }
  const name = window.prompt('保存する名前（例: RZ421）', design.name)?.trim()
  if (!name) return
  if (listSaved().some((e) => e.name === name) && !window.confirm(`「${name}」は保存済みです。上書きしますか？`)) return
  try {
    setSavedId(saveNamed(name, useDesignStore.getState().design).id)
    say(`「${name}」を保存しました`)
  } catch {
    say(SAVE_FAILED)
  }
}
