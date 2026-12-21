import { useMemo, useState } from 'react'
import type { Fabrication } from '../geometry/fabrication'
import type { Page } from '../output/layout'
import { pagesToPdf } from '../output/pdf'
import { pageToSvg } from '../output/svg'
import { pieceLabels, useDesignStore } from '../store/designStore'
import { downloadBlob } from '../store/persist'
import { printPieces, printScope, useSavedName } from './usePages'

export function PrintTab({ fabrication, pages }: { fabrication: Fabrication | null; pages: Page[] }) {
  const print = useDesignStore((s) => s.design.print)
  const setPrint = useDesignStore((s) => s.setPrint)
  const savedName = useSavedName()
  const [busy, setBusy] = useState(false)
  const ready = !!fabrication && fabrication.errors.length === 0 && pages.length > 0
  const design = useDesignStore((s) => s.design)
  const labels = pieceLabels(design)
  const scope = printScope(design)
  const picked = new Set(printPieces(design) ?? labels.map((_, k) => k))
  const pickIds = (ks: number[]) => setPrint({ scope: 'pick', pieces: ks.map((k) => design.points[k].id) })
  const toggle = (k: number) => pickIds(picked.has(k) ? [...picked].filter((x) => x !== k) : [...picked, k])

  return (
    <div className="flex flex-col gap-3">
      <fieldset className="group">
        <legend>用紙（A3）</legend>
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-4">
            <label className="flex items-center gap-1">
              <input type="radio" checked={print.orientation === 'landscape'} onChange={() => setPrint({ orientation: 'landscape' })} /> 横
            </label>
            <label className="flex items-center gap-1">
              <input type="radio" checked={print.orientation === 'portrait'} onChange={() => setPrint({ orientation: 'portrait' })} /> 縦
            </label>
          </div>
          <label className="flex items-center gap-2">
            印刷名
            <input type="text" className="w-64" value={print.watermark ?? ''} placeholder={savedName} onChange={(e) => setPrint({ watermark: e.target.value })} />
          </label>
        </div>
      </fieldset>

      {labels.length > 0 && (
        <fieldset className="group">
          <legend>印刷する部品（チェックを外した部品は印刷しません）</legend>
          <div className="flex flex-wrap gap-x-3 gap-y-1">
            {labels.map((l, k) => (
              <label key={k} className="flex min-h-8 items-center gap-1">
                <input type="checkbox" checked={picked.has(k)} onChange={() => toggle(k)} /> {l}
              </label>
            ))}
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            <button className="btn !min-h-8" disabled={scope === 'all'} onClick={() => setPrint({ scope: 'all' })}>
              すべてチェック
            </button>
            <button className="btn !min-h-8" disabled={picked.size === 0} onClick={() => pickIds([])}>
              すべて外す
            </button>
          </div>
          {picked.size === 0 && <p className="warn mt-1">印刷する部品にチェックを入れてください。</p>}
        </fieldset>
      )}

      <button
        className="btn primary self-start"
        disabled={!ready || busy}
        onClick={async () => {
          setBusy(true)
          try {
            downloadBlob('chamber-patterns-A3.pdf', (await pagesToPdf(pages)) as BlobPart, 'application/pdf')
          } finally {
            setBusy(false)
          }
        }}
      >
        {busy ? '作成中…' : `A3 実寸 PDF を保存（${picked.size} 部品・${pages.length} ページ）`}
      </button>
      {!ready && picked.size > 0 && <p className="warn">展開図を作成できないため出力できません。展開図タブを確認してください。</p>}
    </div>
  )
}

export function PagePreview({ pages }: { pages: Page[] }) {
  const svgs = useMemo(() => pages.map(pageToSvg), [pages])
  if (pages.length === 0) return <div className="flex h-full items-center justify-center p-6">出力できるページがありません</div>
  return (
    <div className="h-full overflow-auto bg-[#eee] p-3">
      <div className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(260px,1fr))]">
        {svgs.map((svg, i) => (
          <figure key={i}>
            <div className="border border-[#ccc] bg-white [&>svg]:h-auto [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: svg }} />
            <figcaption>
              {i + 1}/{pages.length} {pages[i].title}
            </figcaption>
          </figure>
        ))}
      </div>
    </div>
  )
}
