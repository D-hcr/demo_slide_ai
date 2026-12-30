"use client"

import { Fragment } from "react"
import type { Slide, SlideTheme } from "@/types/slide"
import type { InsertPosition } from "@/lib/presentation/insertSlides"
import SlideCanvas from "./SlideCanvas"

import { DndContext, closestCenter, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core"
import { SortableContext, useSortable, verticalListSortingStrategy, arrayMove } from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"

interface Props {
  slides: Slide[]
  activeId: string
  onSelect: (id: string) => void
  onReorder?: (slides: Slide[]) => void
  /** Adds a slide at a gap; left out while the deck cannot take one. */
  onInsert?: (position: InsertPosition) => void
  theme: SlideTheme
  width?: number
  onClose?: () => void
}

/** The gap under a thumbnail. Positions are the numbers the thumbnails show. */
function InsertHere({ after, last, onInsert }: { after: number; last: boolean; onInsert: (position: InsertPosition) => void }) {
  const label = last ? "Sona slayt ekle" : `${after}. ve ${after + 1}. slaytların arasına slayt ekle`
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={() => onInsert({ kind: "after", slideNumber: after })}
      className="group flex w-full items-center gap-2 py-1 text-[11px] font-medium text-muted opacity-60 transition hover:text-accent-ink hover:opacity-100 focus-visible:opacity-100"
    >
      <span aria-hidden="true" className="h-px flex-1 bg-line group-hover:bg-accent" />
      <span>+ Buraya ekle</span>
      <span aria-hidden="true" className="h-px flex-1 bg-line group-hover:bg-accent" />
    </button>
  )
}

function SortableSlideItem({
  slide,
  index,
  active,
  onSelect,
  theme,
}: {
  slide: Slide
  index: number
  active: boolean
  onSelect: (id: string) => void
  theme: SlideTheme
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: slide.id,
  })

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.85 : 1,
  }

  const hasImage = !!(slide.imagePrompt || slide.imageUrl)

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      role="button"
      tabIndex={0}
      onClick={() => onSelect(slide.id)}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault()
          onSelect(slide.id)
        }
      }}
      className={[
        "w-full rounded-xl p-2 text-left transition cursor-grab active:cursor-grabbing",
        active
          ? "bg-accent-soft ring-2 ring-accent"
          : "border border-line bg-surface hover:border-accent/40 hover:bg-subtle",
      ].join(" ")}
    >
      <div className="flex items-center justify-between mb-2">
        <div className="text-[11px] font-medium text-muted">#{index + 1}</div>
        <div
          className={[
            "text-[10px] px-2 py-[2px] rounded-full border",
            hasImage ? "border-success/40 text-success" : "border-line text-muted",
          ].join(" ")}
        >
          {hasImage ? "img" : "no-img"}
        </div>
      </div>

      <SlideCanvas slide={slide} theme={theme} className="rounded-lg shadow-sm" />
    </div>
  )
}

export function SlideList({ slides, activeId, onSelect, onReorder, onInsert, theme, width, onClose }: Props) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }))

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event
    if (!over || active.id === over.id) return

    const oldIndex = slides.findIndex((s) => s.id === active.id)
    const newIndex = slides.findIndex((s) => s.id === over.id)
    if (oldIndex === -1 || newIndex === -1) return

    const reordered = arrayMove(slides, oldIndex, newIndex)
    onReorder?.(reordered)
  }

  return (
    <aside aria-label="Slayt küçük resimleri" className="min-h-0 w-[190px] shrink-0 overflow-y-auto border-r border-line bg-subtle max-md:max-h-56 max-md:!w-full max-md:border-b" style={width ? { width } : undefined}>
      <div className="flex items-center justify-between gap-2 px-3 pb-2 pt-3">
        <span className="text-xs font-semibold uppercase tracking-[0.14em] text-muted">Slaytlar</span>
        {onClose ? <button type="button" className="ui-btn !px-1.5 !py-0.5" aria-label="Slaytlar panelini kapat" onClick={onClose}>✕</button> : null}
      </div>

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
        <SortableContext items={slides.map((s) => s.id)} strategy={verticalListSortingStrategy}>
          <div className={onInsert ? "space-y-1 p-3" : "space-y-3 p-3"}>
            {slides.map((slide, index) => (
              <Fragment key={slide.id}>
                <SortableSlideItem
                  slide={slide}
                  index={index}
                  active={slide.id === activeId}
                  onSelect={onSelect}
                  theme={theme}
                />
                {onInsert ? <InsertHere after={index + 1} last={index === slides.length - 1} onInsert={onInsert} /> : null}
              </Fragment>
            ))}
          </div>
        </SortableContext>
      </DndContext>
    </aside>
  )
}
