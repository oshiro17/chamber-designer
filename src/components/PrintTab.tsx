import { useMemo, useState } from 'react'
import type { Fabrication } from '../geometry/fabrication'
import { WM_SHADE, type Page } from '../output/layout'
import { pagesToPdf } from '../output/pdf'
import { pageToSvg } from '../output/svg'
import { editedRange, pieceLabels, useDesignStore } from '../store/designStore'
import { downloadBlob } from '../store/persist'
import { printPieces, printScope, useSavedName, useWatermark } from './usePages'

export function PrintTab({ fabrication, pages }: { fabrication: Fabrication | null; pages: Page[] }) {
  const print = useDesignStore((s) => s.design.print)
  const setPrint = useDesignStore((s) => s.setPrint)
  const watermark = useWatermark()
  const savedName = useSavedName()
  const shade = typeof print.watermarkShade === 'number' ? print.watermarkShade : WM_SHADE
  const [busy, setBusy] = useState(false)
  const ready = !!fabrication && fabrication.errors.length === 0 && pages.length > 0
  const design = useDesignStore((s) => s.design)
  const edited = editedRange(design)
  const labels = pieceLabels(design)
  const scope = printScope(design)
  const picked = new Set(printPieces(design) ?? labels.map((_, k) => k))
  const pickIds = (ks: number[]) => setPrint({ scope: 'pick', pieces: ks.map((k) => design.points[k].id) })
  const toggle = (k: number) => pickIds(picked.has(k) ? [...picked].filter((x) => x !== k) : [...picked, k])

  return (
    <div className="flex flex-col gap-3">
      {labels.length > 0 && (
        <fieldset className="group">
          <legend>印刷する部品</legend>
          <div className="flex flex-col gap-1">
            <label className="flex items-center gap-1">
              <input type="radio" checked={scope === 'all'} onChange={() => setPrint({ scope: 'all' })} /> 全体（{labels.length} 部品）
            </label>
            {edited && (
              <label className="flex items-center gap-1">
                <input type="radio" checked={scope === 'edited'} onChange={() => setPrint({ scope: 'edited' })} /> 編集した部品だけ（{labels[edited[0]]}〜{labels[edited[1] - 1]}）
              </label>
            )}
            <label className="flex items-center gap-1">
              <input type="radio" checked={scope === 'pick'} onChange={() => pickIds([...picked])} /> 選んだ部品だけ
            </label>
          </div>
          {scope === 'pick' && (
            <>
              <div className="mt-2 flex flex-wrap gap-1">
                {labels.map((l, k) => (
                  <button key={k} className={`btn !min-h-8 !px-2 ${picked.has(k) ? 'on' : ''}`} onClick={() => toggle(k)}>
                    {l}
                  </button>
                ))}
              </div>
              <div className="mt-1 flex gap-2">
                <button className="btn !min-h-8" onClick={() => pickIds(labels.map((_, k) => k))}>
                  すべて選ぶ
                </button>
                <button className="btn !min-h-8" onClick={() => pickIds([])}>
                  すべて外す
                </button>
              </div>
              {picked.size === 0 && <p className="warn mt-1">印刷する部品を選んでください。</p>}
            </>
          )}
        </fieldset>
      )}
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
          <label className="flex flex-col gap-1">
            透かしの文字（各パーツに薄く入ります。空欄なら入れません）
            <input type="text" className="w-64" value={watermark} placeholder="例: KX125" onChange={(e) => setPrint({ watermark: e.target.value })} />
          </label>
          {typeof print.watermark === 'string' && print.watermark !== savedName && savedName && (
            <button className="btn self-start" onClick={() => setPrint({ watermark: undefined })}>
              保存した名前（{savedName}）に戻す
            </button>
          )}
          <p className="text-sm">英数字だけが印刷されます。日本語などの文字は消えます。</p>
          <label className="flex items-center gap-2">
            透かしの濃さ
            <span className="text-sm">薄い</span>
            <input type="range" min={5} max={60} step={1} value={Math.round(shade * 100)} onChange={(e) => setPrint({ watermarkShade: Number(e.target.value) / 100 })} />
            <span className="text-sm">濃い</span>
            <span className="w-10 text-right font-mono">{Math.round(shade * 100)}%</span>
          </label>
        </div>
      </fieldset>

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
        {busy ? '作成中…' : `A3 実寸 PDF を保存（${pages.length} ページ）`}
      </button>
      {!ready && <p className="warn">展開図を作成できないため出力できません。展開図タブを確認してください。</p>}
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
