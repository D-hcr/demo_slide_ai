"use client"

/** The divider on the right side of a panel: drag to resize, double-click for the default. */
import { PANELS, type PanelId } from "@/lib/ui/panelLayout"
import { beginPanelResize, endPanelResize, resetPanelWidth, resizePanel } from "./panelStore"

const STEP = 16

/** Follows the pointer until it is released, wherever it goes. */
export function startPanelDrag(userId: string, id: PanelId, startX: number, target: Pick<Window, "addEventListener" | "removeEventListener"> = window) {
  const startWidth = beginPanelResize(userId, id)
  const move = (event: Event) => resizePanel(userId, id, startWidth + (event as PointerEvent).clientX - startX)
  const stop = () => {
    target.removeEventListener("pointermove", move)
    target.removeEventListener("pointerup", stop)
    target.removeEventListener("pointercancel", stop)
    endPanelResize()
  }
  target.addEventListener("pointermove", move)
  target.addEventListener("pointerup", stop)
  target.addEventListener("pointercancel", stop)
}

export default function PanelHandle({ userId, id, width }: { userId: string; id: PanelId; width: number }) {
  const { label, min, max } = PANELS[id]
  return (
    <div
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={`${label} genişliği`}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={width}
      title="Genişliği değiştirmek için sürükleyin · varsayılan için çift tıklayın"
      onPointerDown={(event) => {
        if (event.button !== 0) return
        // Without this the drag selects the text it passes over.
        event.preventDefault()
        startPanelDrag(userId, id, event.clientX)
      }}
      onDoubleClick={() => resetPanelWidth(userId, id)}
      onKeyDown={(event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
        event.preventDefault()
        resizePanel(userId, id, width + (event.key === "ArrowLeft" ? -STEP : STEP))
        endPanelResize()
      }}
      className="group relative z-20 flex w-1.5 shrink-0 cursor-col-resize touch-none select-none justify-center bg-surface outline-none"
    >
      {/* The panel draws its own border; the accent line shows where to grab. */}
      <span aria-hidden="true" className="h-full w-0.5 transition-colors group-hover:bg-accent group-focus-visible:bg-accent group-active:bg-accent" />
    </div>
  )
}
