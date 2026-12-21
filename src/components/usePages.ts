import { useMemo } from 'react'
import type { Fabrication } from '../geometry/fabrication'
import { layoutPages, pieceDrawing, WM_SHADE, type Page } from '../output/layout'
import { useDesignStore } from '../store/designStore'
import { listSaved } from '../store/library'

/** 余白 [mm] とページの重なり [mm] は固定する */
const MARGIN = 30
const OVERLAP = 0

/** いま開いている保存ファイルの名前。一度も保存していなければ空 */
export function useSavedName(): string {
  const savedId = useDesignStore((s) => s.savedId)
  return useMemo(() => (savedId && listSaved().find((e) => e.id === savedId)?.name) || '', [savedId])
}

/** 透かしの文字。印刷タブで入力していなければ保存した名前 */
export function useWatermark(): string {
  const watermark = useDesignStore((s) => s.design.print.watermark)
  const savedName = useSavedName()
  return typeof watermark === 'string' ? watermark : savedName
}

export function usePages(fabrication: Fabrication | null): Page[] {
  const orientation = useDesignStore((s) => s.design.print.orientation)
  const name = useDesignStore((s) => s.design.name)
  const watermark = useWatermark()
  const shade = useDesignStore((s) => s.design.print.watermarkShade)
  return useMemo(() => {
    if (!fabrication || fabrication.errors.length > 0) return []
    const drawings = fabrication.unrolled.map((u, i) => pieceDrawing(u, fabrication.fab.pieces[i], fabrication.unrolled.length, name, watermark, typeof shade === 'number' ? shade : WM_SHADE))
    return layoutPages(drawings, { orientation, margin: MARGIN, overlap: OVERLAP })
  }, [fabrication, orientation, name, watermark, shade])
}
