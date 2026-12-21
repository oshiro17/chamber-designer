import { useMemo, useState, type ReactNode } from 'react'
import { BendTab } from './components/BendTab'
import { DimensionTab } from './components/DimensionTab'
import { Library } from './components/Library'
import { PatternView } from './components/PatternView'
import { PartEditTab } from './components/PartEditTab'
import { PagePreview, PrintTab } from './components/PrintTab'
import { UnrollTab } from './components/UnrollTab'
import { usePages } from './components/usePages'
import { Viewer3D } from './components/Viewer3D'
import { WirePhotoView } from './components/WireTrace'
import { mm3ToLiters } from './geometry/profile'
import { DerivedContext, useComputeDerived, useFabrication } from './store/derived'
import { useDesignStore, type Tab } from './store/designStore'
import { changedPieces, shapeFabrication } from './store/partDiff'

const TABS: { key: Tab; label: string }[] = [
  { key: 'dimension', label: '寸法' },
  { key: 'bend', label: '曲げ' },
  { key: 'unroll', label: '展開図' },
  { key: 'output', label: '印刷' },
  { key: 'part', label: '部分編集' },
]

export default function App() {
  const derived = useComputeDerived()
  const tab = useDesignStore((s) => s.tab)
  const setTab = useDesignStore((s) => s.setTab)
  const message = useDesignStore((s) => s.message)
  const fabrication = useFabrication(derived, tab === 'unroll' || tab === 'output' || tab === 'part')
  const base = useDesignStore((s) => s.design.base)
  const baseFab = useMemo(() => (tab === 'part' && base ? shapeFabrication(base) : null), [tab, base])
  const design = useDesignStore((s) => s.design)
  const changed = useMemo(
    () => (tab === 'part' && base && baseFab && fabrication && fabrication.errors.length === 0 ? changedPieces(base, baseFab, design, fabrication) : null),
    [tab, base, baseFab, design, fabrication],
  )
  const pages = usePages(tab === 'output' || tab === 'part' ? fabrication : null, tab === 'part' ? (changed ?? []) : undefined)
  const [unrollView, setUnrollView] = useState<'pattern' | '3d'>('pattern')
  const [wireView, setWireView] = useState<'photo' | '3d'>('photo')
  const wire = useDesignStore((s) => s.wire)
  const { result, profile, centerline } = derived

  const viewer =
    profile && centerline ? (
      <Viewer3D profile={profile} centerline={centerline} fabrication={tab === 'unroll' || tab === 'part' ? fabrication : null} changed={changed ?? []} />
    ) : (
      <div className="flex h-full items-center justify-center bg-[#1a1d22] p-6 text-center text-white">直径と距離を入力すると 3D が表示されます</div>
    )

  let view: ReactNode = viewer
  if (tab === 'bend' && wire && wireView === 'photo') view = <WirePhotoView />
  if (tab === 'unroll' && unrollView === 'pattern') view = <PatternView fabrication={fabrication} />
  if (tab === 'output') view = <PagePreview pages={pages} />

  const panel =
    tab === 'dimension' ? (
      <DimensionTab />
    ) : tab === 'bend' ? (
      <BendTab wireView={wireView} onWireView={setWireView} />
    ) : tab === 'unroll' ? (
      <UnrollTab fabrication={fabrication} view={unrollView} onView={setUnrollView} />
    ) : tab === 'part' ? (
      <PartEditTab changed={changed} pages={pages} />
    ) : (
      <PrintTab fabrication={fabrication} pages={pages} />
    )

  const errors = result.ok ? [] : result.issues.map((i) => i.message)

  return (
    <DerivedContext.Provider value={derived}>
      <div className="flex h-[var(--app-h,100dvh)] flex-col">
        <div className="titlebar flex items-center gap-2">
          <span className="whitespace-nowrap">大城チャンバーデザイン</span>
          <ChamberName />
          <Library />
        </div>

        <div className="flex border-b border-[#ddd] px-2">
          {TABS.map((t) => (
            <button key={t.key} className={`tab ${tab === t.key ? 'on' : ''}`} onClick={() => setTab(t.key)}>
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-3 p-3 lg:flex-row">
          <div className="sunken order-1 h-[calc(var(--app-h,100dvh)*0.42)] shrink-0 lg:order-2 lg:h-auto lg:min-w-0 lg:flex-1">{view}</div>
          <div className="order-2 min-h-0 flex-1 overflow-y-auto pr-1 lg:order-1 lg:w-[420px] lg:flex-none">
            {panel}
            {errors.length > 0 && (
              <div className="mt-2">
                {errors.map((e, i) => (
                  <p key={i} className="warn">
                    × {e}
                  </p>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="statusbar flex gap-3 overflow-hidden whitespace-nowrap" style={{ paddingBottom: 'max(2px, env(safe-area-inset-bottom))' }}>
          <span>全長 {result.ok ? `${result.profile.length.toFixed(1)} mm` : '—'}</span>
          <span>容積 {result.ok ? `${mm3ToLiters(result.profile.volume).toFixed(3)} L` : '—'}</span>
          <span>部品 {result.ok ? result.profile.stations.length - 1 : '—'}</span>
          <span className="truncate">{message}</span>
        </div>
      </div>
    </DerivedContext.Provider>
  )
}

/** チャンバーの名前。型紙の中央に印刷する。PDF の標準フォントは日本語を書けないので英数字を案内する */
function ChamberName() {
  const name = useDesignStore((s) => s.design.name)
  const setName = useDesignStore((s) => s.setName)
  const ascii = /^[\x20-\x7e]*$/.test(name)
  return (
    <label className="flex min-w-0 flex-1 items-center gap-1 font-normal">
      <span className="whitespace-nowrap text-[13px]">名前</span>
      <input
        className={`field !min-h-8 w-full max-w-48 !text-[15px] ${ascii ? '' : 'warn'}`}
        value={name}
        placeholder="例: RZ421"
        onChange={(e) => setName(e.target.value)}
        title={ascii ? 'チャンバーの名前（型紙の中央に印刷されます）' : '型紙の PDF には英数字しか印刷できません（日本語は ? になります）'}
      />
    </label>
  )
}
