"use client"

import type { ReactNode } from "react"
import OverflowRow, { TOOL_GROUP } from "@/components/ui/OverflowRow"
import PdfWorkerBadge from "@/components/export/PdfWorkerBadge"
import { PDF_WORKER_HELP, type PdfWorkerStatus } from "@/components/export/usePdfWorkerStatus"

interface Props {
  onAdd: () => void
  onDuplicate: () => void
  onDelete: () => void
  onMoveUp: () => void
  onMoveDown: () => void
  onSave: () => void
  onRegenerateText: () => void
  onRegenerateImage: () => void

  onExportPdf: () => void
  onExportPptx: () => void
  isExportingPdf: boolean
  isExportingPptx: boolean

  onUndo: () => void
  onRedo: () => void
  canUndo: boolean
  canRedo: boolean
  isUndoing: boolean
  isRedoing: boolean

  isSaving: boolean
  isDirty: boolean
  deckId: string
  pdfStatus: PdfWorkerStatus
  onRecheckPdf: () => void
  onToggleInspector: () => void
  inspectorOpen: boolean
  zoom: number
  onZoomChange: (zoom: number) => void
  showGrid: boolean
  onToggleGrid: () => void
  snapToGrid: boolean
  onToggleSnap: () => void
  onToggleRail?: () => void
  railOpen?: boolean
  /** Save state and messages, kept in the first row. */
  status?: ReactNode
  /** Text tools; while they are present they replace the general tools. */
  formatTools?: ReactNode
  /** Theme button of the general row. */
  themeControl?: ReactNode
  /** Layout and background of the open slide. */
  slideControls?: ReactNode
  /** Picks a picture file for the open slide. */
  onAddPicture?: () => void
  addingPicture?: boolean
  /** Default widths and default open columns again. */
  onResetLayout?: () => void
  /** True while a picture is selected; its tools are drawn into `pictureToolsRef`. */
  pictureSelected?: boolean
  pictureToolsRef?: (node: HTMLDivElement | null) => void
  /** Drops the text or picture selection; its button stays at the end of the tool line. */
  onClearSelection?: () => void
}

export default function SlideToolbar({
  onAdd,
  onDuplicate,
  onDelete,
  onMoveUp,
  onMoveDown,
  onSave,
  onRegenerateText,
  onRegenerateImage,

  onExportPdf,
  onExportPptx,
  isExportingPdf,
  isExportingPptx,

  onUndo,
  onRedo,
  canUndo,
  canRedo,
  isUndoing,
  isRedoing,

  isSaving,
  isDirty,
  pdfStatus,
  onRecheckPdf,
  onToggleInspector,
  inspectorOpen,
  zoom,
  onZoomChange,
  showGrid,
  onToggleGrid,
  snapToGrid,
  onToggleSnap,
  onToggleRail,
  railOpen,
  status,
  formatTools,
  themeControl,
  slideControls,
  onAddPicture,
  addingPicture,
  onResetLayout,
  pictureSelected,
  pictureToolsRef,
  onClearSelection,
}: Props) {
  const pdfUnavailable = pdfStatus === "unavailable"
  const selecting = Boolean(formatTools) || Boolean(pictureSelected)

  return (
    <div role="toolbar" aria-label="Slayt araçları" className="editor-toolbar border-b border-line bg-surface text-xs">
      {/* Three lines of fixed height: nothing here may push the slide down. */}
      <div className="px-2">
        <OverflowRow label="Slayt işlemleri">
          <div role="group" aria-label="Slayt işlemleri" className={TOOL_GROUP}>
            <button type="button" onClick={onAdd} className="ui-btn">+ Slayt</button>
            {onAddPicture ? <button type="button" onClick={onAddPicture} disabled={addingPicture} className="ui-btn" title="Bilgisayardan seçtiğiniz görseli açık slayta ekleyin">Görsel ekle</button> : null}
            <button type="button" onClick={onDuplicate} className="ui-btn" title="Slaytı kopyala">Kopyala</button>
            <button type="button" onClick={onDelete} className="ui-btn-danger" title="Slaytı sil">Sil</button>
            <button type="button" onClick={onMoveUp} aria-label="Slaytı yukarı taşı" title="Slaytı yukarı taşı" className="ui-btn">↑</button>
            <button type="button" onClick={onMoveDown} aria-label="Slaytı aşağı taşı" title="Slaytı aşağı taşı" className="ui-btn">↓</button>
            <button type="button" onClick={onUndo} disabled={!canUndo || isUndoing} className="ui-btn" aria-label="Geri al" aria-busy={isUndoing} title={canUndo ? "Geri al" : "Geri alınacak geçmiş yok"}>↩</button>
            <button type="button" onClick={onRedo} disabled={!canRedo || isRedoing} className="ui-btn" aria-label="İleri al" aria-busy={isRedoing} title={canRedo ? "İleri al" : "İleri alınacak kayıt yok"}>↪</button>
            <button type="button" onClick={onRegenerateText} className="ui-btn">Metni yenile</button>
            <button type="button" onClick={onRegenerateImage} className="ui-btn" title="Yapay zeka yeni bir görsel üretip slayttaki görselin yerine koyar">AI görseliyle değiştir</button>
            {onToggleRail ? <button type="button" onClick={onToggleRail} aria-pressed={railOpen} className="ui-btn" title="Slayt küçük resimlerini aç veya kapat">Slaytlar</button> : null}
            <button type="button" onClick={onToggleInspector} aria-pressed={inspectorOpen} className="ui-btn" title={inspectorOpen ? "Inspector’ı kapat" : "Inspector’ı aç"}>Inspector</button>
            {onResetLayout ? <button type="button" onClick={onResetLayout} className="ui-btn" title="Panel genişliklerini ve açık panelleri varsayılana döndür">Yerleşimi sıfırla</button> : null}
          </div>
        </OverflowRow>
      </div>

      <div className="px-2">
        <OverflowRow
          label="Dışa aktarma"
          end={
            <button type="button" onClick={onSave} disabled={isSaving || !isDirty} className="ui-btn-primary shrink-0" title={isDirty ? "Kaydet" : "Değişiklik yok"}>
              {isSaving ? "Kaydediliyor…" : "Kaydet"}
            </button>
          }
        >
          <div role="group" aria-label="Kayıt durumu ve dışa aktarma" className={`${TOOL_GROUP} justify-end`}>
            {status}
            <PdfWorkerBadge status={pdfStatus} onRecheck={onRecheckPdf} />
            <button
              type="button"
              onClick={onExportPdf}
              disabled={isExportingPdf || pdfUnavailable}
              aria-busy={isExportingPdf}
              aria-describedby={pdfUnavailable ? "pdf-worker-help" : undefined}
              className="ui-btn"
              title={pdfUnavailable ? PDF_WORKER_HELP : "PDF olarak indir"}
            >
              {isExportingPdf ? "PDF hazırlanıyor…" : "PDF indir"}
            </button>
            <button type="button" onClick={onExportPptx} disabled={isExportingPptx} aria-busy={isExportingPptx} className="ui-btn" title="PPTX olarak indir">
              {isExportingPptx ? "PPTX hazırlanıyor…" : "PPTX indir"}
            </button>
          </div>
        </OverflowRow>
      </div>
      {/* Read with the disabled button; sighted users get it as that button's hint. */}
      {pdfUnavailable ? <p id="pdf-worker-help" className="sr-only">{PDF_WORKER_HELP}</p> : null}

      <div className="border-t border-line bg-subtle px-2">
        <OverflowRow
          label={selecting ? "Seçim araçları" : "Sunum ve slayt araçları"}
          end={selecting && onClearSelection ? <button type="button" className="ui-btn shrink-0" onClick={onClearSelection}>Seçimi bırak</button> : null}
        >
          {pictureToolsRef ? <div ref={pictureToolsRef} className={pictureSelected && !formatTools ? "" : "hidden"} /> : null}
          {formatTools ?? (pictureSelected ? null : (
            <div role="group" aria-label="Sunum ve slayt araçları" className={TOOL_GROUP}>
              {themeControl}
              {slideControls}
              <button type="button" onClick={onToggleGrid} aria-pressed={showGrid} className="ui-btn">Grid {showGrid ? "açık" : "kapalı"}</button>
              <button type="button" onClick={onToggleSnap} aria-pressed={snapToGrid} className="ui-btn">Snap {snapToGrid ? "açık" : "kapalı"}</button>
              <label className="ui-btn cursor-default">
                Zoom
                <input
                  aria-label="Canvas zoom"
                  type="range"
                  min="0.5"
                  max="1.5"
                  step="0.05"
                  value={zoom}
                  onChange={(event) => onZoomChange(Number(event.target.value))}
                  className="w-16"
                />
                <span className="w-9 text-right">{Math.round(zoom * 100)}%</span>
              </label>
              <button type="button" onClick={() => onZoomChange(1)} className="ui-btn" title="Slaytı alana sığdır">Fit</button>
            </div>
          ))}
        </OverflowRow>
      </div>
    </div>
  )
}
