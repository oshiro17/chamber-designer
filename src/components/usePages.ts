import { useMemo } from 'react'
import type { Fabrication } from '../geometry/fabrication'
import { layoutPages, pieceDrawing, type Page } from '../output/layout'
import type { Design } from '../store/design'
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

/** 透かしの文字（印刷名）。印刷タブで入力していなければ保存した名前 */
export function useWatermark(): string {
  const watermark = useDesignStore((s) => s.design.print.watermark)
  const savedName = useSavedName()
  return watermark?.trim() ? watermark : savedName
}

/** pieces を渡すと、その部品（0 始まりの番号）だけのページを作る。渡さなければ印刷タブで選んだ部品 */
export function usePages(fabrication: Fabrication | null, pieces?: number[] | null): Page[] {
  const orientation = useDesignStore((s) => s.design.print.orientation)
  const name = useDesignStore((s) => s.design.name)
  const watermark = useWatermark()
  const picked = usePrintRange()
  const range = pieces === undefined ? picked : pieces
  return useMemo(() => {
    if (!fabrication || fabrication.errors.length > 0) return []
    const drawings = fabrication.unrolled
      .map((u, i) => pieceDrawing(u, fabrication.fab.pieces[i], name, watermark))
      .filter((_, i) => !range || range.includes(i))
    return layoutPages(drawings, { orientation, margin: MARGIN, overlap: OVERLAP })
  }, [fabrication, orientation, name, watermark, range])
}

/** 印刷の範囲の選び方。未指定なら全部品 */
export const printScope = (d: Design): 'all' | 'pick' => (d.print.scope === 'pick' ? 'pick' : 'all')

/** 印刷する部品の番号（0 始まり）。全部品を印刷するなら null */
export function printPieces(d: Design): number[] | null {
  const scope = printScope(d)
  if (scope === 'all') return null
  const n = d.points.length - 1
  const ids = new Set(d.print.pieces ?? [])
  return Array.from({ length: Math.max(0, n) }, (_, k) => k).filter((k) => ids.has(d.points[k].id))
}

export function usePrintRange(): number[] | null {
  const design = useDesignStore((s) => s.design)
  const key = JSON.stringify(printPieces(design))
  return useMemo(() => JSON.parse(key) as number[] | null, [key])
}
