import { useMemo } from 'react'
import type { Fabrication } from '../geometry/fabrication'
import { layoutPages, pieceDrawing, type Page } from '../output/layout'
import { useDesignStore } from '../store/designStore'

/** 余白 [mm] とページの重なり [mm] は固定する */
const MARGIN = 30
const OVERLAP = 0

export function usePages(fabrication: Fabrication | null): Page[] {
  const orientation = useDesignStore((s) => s.design.print.orientation)
  const name = useDesignStore((s) => s.design.name)
  return useMemo(() => {
    if (!fabrication || fabrication.errors.length > 0) return []
    const drawings = fabrication.unrolled.map((u, i) => pieceDrawing(u, fabrication.fab.pieces[i], fabrication.unrolled.length, name))
    return layoutPages(drawings, { orientation, margin: MARGIN, overlap: OVERLAP })
  }, [fabrication, orientation, name])
}
