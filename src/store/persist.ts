import { parseDesign, type Design } from './design'
import { useDesignStore } from './designStore'

const KEY = 'chamber-designer:v3'
const SAVED_ID_KEY = 'chamber-designer:saved-id'

export function loadSaved(): Design | null {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return null
    const r = parseDesign(JSON.parse(raw))
    return r.ok ? r.design : null
  } catch {
    return null
  }
}

/** 前回開いていた保存ファイルの id */
export function loadSavedId(): string | null {
  try {
    return localStorage.getItem(SAVED_ID_KEY)
  } catch {
    return null
  }
}

/** 設計データが変わるたびにブラウザへ保存する */
export function startAutosave(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  return useDesignStore.subscribe((st, prev) => {
    if (st.design === prev.design && st.savedId === prev.savedId) return
    clearTimeout(timer)
    timer = setTimeout(() => {
      try {
        const { design, savedId } = useDesignStore.getState()
        localStorage.setItem(KEY, JSON.stringify(design))
        if (savedId) localStorage.setItem(SAVED_ID_KEY, savedId)
        else localStorage.removeItem(SAVED_ID_KEY)
      } catch {
        /* 保存できない環境（プライベートブラウズ等）では自動保存しない */
      }
    }, 600)
  })
}

export function downloadBlob(name: string, data: BlobPart, type: string): void {
  const url = URL.createObjectURL(new Blob([data], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
