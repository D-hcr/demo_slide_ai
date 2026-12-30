"use client"

import { useEffect, useLayoutEffect, useRef, useState } from "react"
import type { PresentationElement, Slide, SlideTheme } from "@/types/slide"
import { PRESENTATION_HEIGHT, PRESENTATION_WIDTH } from "@/lib/presentation/canonical"
import { borderCss, resolveSlideVisuals, type ResolvedElement } from "@/lib/presentation/theming"
import { SlideImage } from "./SlideImage"
import ImageRefreshControl from "./ImageRefreshControl"
import ImageTools from "./ImageTools"
import { createPortal } from "react-dom"
import { imageSourceOf, inlineEditValue, isInlineEditable, isMultilineElement, type LayerMove } from "@/lib/presentation/slideEdits"
import { coveredPictures, coveredText, isBackground, keepInside, pictureCollides, SAFE_AREAS, snapBox, type Arrangement } from "@/lib/presentation/pictureLayout"

type Props = {
  slide: Slide
  theme: SlideTheme
  interactive?: boolean
  /** The last entry is the primary selection. */
  selectedIds?: readonly string[]
  /** `additive` (Shift or Ctrl click) adds to or removes from the selection. */
  onSelectElement?: (id: string | null, additive?: boolean) => void
  onElementsChange?: (elements: PresentationElement[]) => void
  onElementsDelete?: (ids: string[]) => void
  onImageCrop?: (elementId: string, crop: NonNullable<PresentationElement["crop"]>) => void
  onImageReplace?: (elementId: string) => void
  onImageHide?: (elementId: string) => void
  onImageLayer?: (elementId: string, move: LayerMove) => void
  onImageRotate?: (elementId: string, degrees: number) => void
  onImageDuplicate?: (elementId: string) => void
  onImageArrange?: (elementId: string, arrangement: Arrangement) => void
  onImageFree?: (elementId: string, free: boolean) => void
  onImageResolve?: (elementId: string) => void
  /** A picture was dragged or resized and let go. */
  onPictureSettled?: (element: PresentationElement) => void
  /** Where the picture tools are drawn; without it they float over the picture. */
  toolsHost?: HTMLElement | null
  onImageGenerated?: (elementId: string, imageUrl: string) => void
  onImageRemoved?: (elementId: string) => void
  onImageFallback?: (elementId: string) => void
  /** Text typed directly on the slide (double-click). */
  onTextCommit?: (elementId: string, value: string) => void
  enableImageGeneration?: boolean
  showGrid?: boolean
  snapToGrid?: boolean
  className?: string
}

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value))
}

function isTypingTarget(target: EventTarget | null) {
  return target instanceof HTMLElement
    && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
}

/** Starts from the themed size and shrinks only if the real font needs it, never below the minimum. */
function FittedText({ element, markOverflow }: { element: ResolvedElement; markOverflow: boolean }) {
  const boxRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const target = element.fontSize ?? 30
  const minimum = element.minFontSize ?? 18
  const lineHeight = element.lineHeight ?? 1.2
  const [fontSize, setFontSize] = useState(target)
  const [overflowing, setOverflowing] = useState(false)
  const items = element.type === "list" ? element.items ?? [] : null
  const signature = items ? items.join("\n") : element.text ?? ""

  useLayoutEffect(() => {
    const box = boxRef.current
    const content = contentRef.current
    if (!box || !content) return
    const padding = (element.padding ?? 0) * 2
    const overflows = (size: number, slack = 1) =>
      content.scrollHeight > box.clientHeight - padding + slack
      || content.scrollWidth > content.clientWidth + 1
      || (element.maxLines !== undefined && content.scrollHeight > element.maxLines * size * lineHeight + slack + 1)
    let next = target
    box.style.fontSize = `${next}px`
    while (next > minimum && overflows(next)) {
      next -= 1
      box.style.fontSize = `${next}px`
    }
    setFontSize(next)
    // Descenders reach a little past a tight line box; that is not text running out of it.
    setOverflowing(overflows(next, Math.max(1, next * 0.15)))
  }, [element.italic, element.fontFamily, element.letterSpacing, element.height, element.maxLines, element.padding, element.width, lineHeight, minimum, signature, target])

  const highlight = element.highlightColor
    ? { backgroundColor: element.highlightColor, boxDecorationBreak: "clone" as const, WebkitBoxDecorationBreak: "clone" as const }
    : undefined
  const listStyle = element.listStyle ?? "disc"
  const List = listStyle === "number" ? "ol" : "ul"

  return (
    <div
      ref={boxRef}
      data-fitted
      data-overflow={overflowing || undefined}
      className="h-full w-full overflow-hidden"
      style={{
        fontFamily: element.fontFamily,
        fontSize,
        fontWeight: element.fontWeight,
        lineHeight,
        letterSpacing: element.letterSpacing ? `${element.letterSpacing}em` : undefined,
        fontStyle: element.italic ? "italic" : undefined,
        textDecoration: element.underline ? "underline" : undefined,
        color: element.color,
        textAlign: element.alignment ?? "left",
        // Only the editor marks text that runs out of its box.
        boxShadow: markOverflow && overflowing ? "inset 0 0 0 3px #dc2626" : undefined,
        padding: element.padding ?? 0,
        overflowWrap: "normal",
        wordBreak: "normal",
        hyphens: "none",
      }}
    >
      {items ? (
        <div ref={contentRef}>
          <List style={{ listStyle: listStyle === "number" ? "decimal" : listStyle, paddingLeft: 28, display: "flex", flexDirection: "column", gap: element.itemGap }}>
            {items.map((item, index) => (
              <li key={`${element.id}-${index}`} style={{ color: element.bulletColor }}>
                <span style={{ color: element.color, ...highlight }}>{item}</span>
              </li>
            ))}
          </List>
        </div>
      ) : (
        <div
          ref={contentRef}
          className="whitespace-pre-wrap"
          style={element.maxLines
            ? { display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: element.maxLines, overflow: "hidden" }
            : undefined}
        >
          {highlight ? <span style={highlight}>{element.text}</span> : element.text}
        </div>
      )}
    </div>
  )
}

/** Edits an element where it is drawn: blur saves, Escape cancels. */
function InlineEditor({
  element,
  fontSize,
  onDone,
}: {
  element: ResolvedElement
  fontSize: number
  /** null means the edit was cancelled. */
  onDone: (value: string | null) => void
}) {
  const [value, setValue] = useState(() => inlineEditValue(element))
  const cancelledRef = useRef(false)
  const multiline = isMultilineElement(element)

  return (
    <textarea
      autoFocus
      aria-label={multiline ? "Maddeleri düzenle (her satır bir madde)" : "Metni düzenle"}
      value={value}
      onChange={(event) => setValue(event.target.value)}
      onFocus={(event) => event.target.setSelectionRange(event.target.value.length, event.target.value.length)}
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault()
          cancelledRef.current = true
          event.currentTarget.blur()
          return
        }
        if (event.key === "Enter" && !event.nativeEvent.isComposing && (event.ctrlKey || event.metaKey)) {
          event.preventDefault()
          event.currentTarget.blur()
        }
      }}
      onBlur={() => onDone(cancelledRef.current ? null : value)}
      className="block h-full w-full resize-none"
      style={{
        fontFamily: element.fontFamily,
        fontSize,
        fontWeight: element.fontWeight,
        lineHeight: element.lineHeight ?? 1.2,
        fontStyle: element.italic ? "italic" : undefined,
        textDecoration: element.underline ? "underline" : undefined,
        letterSpacing: element.letterSpacing ? `${element.letterSpacing}em` : undefined,
        color: element.color,
        textAlign: element.alignment ?? "left",
        padding: element.padding ?? 0,
        background: "transparent",
        border: "none",
        outline: "2px dashed #3b82f6",
        outlineOffset: -2,
      }}
    />
  )
}

function ElementContent({
  element,
  theme,
  interactive,
  enableImageGeneration,
  onImageGenerated,
  onImageRemoved,
  onImageFallback,
  onImageFailureChange,
}: {
  element: ResolvedElement
  theme: SlideTheme
  interactive: boolean
  enableImageGeneration: boolean
  onImageGenerated?: (url: string) => void
  onImageRemoved?: () => void
  onImageFallback?: () => void
  onImageFailureChange?: (failed: boolean) => void
}) {
  if (element.type === "shape") return null
  if (element.type === "image") {
    const own = Boolean(element.imageUrl) && imageSourceOf(element) !== "generated"
    return (
      <SlideImage
        key={`${element.id}:${element.imagePrompt ?? ""}:${element.imageUrl ?? ""}:${element.imageFallback ? "fallback" : "active"}`}
        theme={theme}
        imagePrompt={own ? "" : element.imagePrompt ?? ""}
        imageUrl={element.imageUrl}
        fallback={element.imageFallback}
        altText={element.altText}
        crop={element.crop}
        enableAI={enableImageGeneration}
        showActions={interactive}
        compact={element.collapsed}
        onFailureChange={onImageFailureChange}
        seed={element.id}
        onGenerated={onImageGenerated}
        onRemoved={onImageRemoved}
        onUseFallback={onImageFallback}
      />
    )
  }
  return <FittedText element={element} markOverflow={interactive} />
}

export default function SlideCanvas({
  slide,
  theme,
  interactive = false,
  selectedIds = [],
  onSelectElement,
  onElementsChange,
  onElementsDelete,
  onImageCrop,
  onImageReplace,
  onImageHide,
  onImageLayer,
  onImageRotate,
  onImageDuplicate,
  onImageArrange,
  onImageFree,
  onImageResolve,
  onPictureSettled,
  toolsHost,
  onImageGenerated,
  onImageRemoved,
  onImageFallback,
  onTextCommit,
  enableImageGeneration = false,
  showGrid = false,
  snapToGrid = true,
  className,
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(1)
  const [failedImages, setFailedImages] = useState<ReadonlySet<string>>(() => new Set())
  const [editing, setEditing] = useState<{ id: string; fontSize: number } | null>(null)
  const [pickingFocal, setPickingFocal] = useState<string | null>(null)
  const primaryId = selectedIds[selectedIds.length - 1] ?? null
  const visuals = resolveSlideVisuals(slide, theme, { unavailableImages: failedImages })
  const reportImageFailure = (id: string, failed: boolean) => setFailedImages((current) => {
    if (current.has(id) === failed) return current
    const next = new Set(current)
    if (failed) next.add(id)
    else next.delete(id)
    return next
  })

  useLayoutEffect(() => {
    const host = hostRef.current
    if (!host) return
    const update = () => setScale(host.clientWidth / PRESENTATION_WIDTH)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(host)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!interactive || !selectedIds.length) return
    const onKeyDown = (event: KeyboardEvent) => {
      // Editing a field or using a menu or toolbar must never delete or move a canvas element.
      if (event.defaultPrevented || isTypingTarget(event.target)) return
      if (event.target instanceof Element && event.target.closest("[role=toolbar],[role=listbox],[role=menu],[role=dialog]")) return
      const elements = (slide.elements ?? []).filter((item) => selectedIds.includes(item.id))
      if (!elements.length) return
      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault()
        onElementsDelete?.(elements.map((element) => element.id))
        return
      }
      const step = event.shiftKey ? 0.01 : 0.0025
      const movement = {
        ArrowLeft: [-step, 0],
        ArrowRight: [step, 0],
        ArrowUp: [0, -step],
        ArrowDown: [0, step],
      }[event.key]
      if (!movement) return
      event.preventDefault()
      onElementsChange?.(elements.map((element) => {
        const moved = {
          ...element,
          x: clamp(element.x + movement[0], 0, 1 - element.width),
          y: clamp(element.y + movement[1], 0, 1 - element.height),
        }
        if (moved.type !== "image") return moved
        const inside = keepInside(moved)
        // A key press may not push a picture onto text or another picture.
        const nudged = { elements: slide.elements?.map((item) => item.id === inside.id ? inside : item) }
        return !pictureCollides(slide, element.id) && pictureCollides(nudged, element.id) ? element : inside
      }))
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [interactive, onElementsChange, onElementsDelete, selectedIds, slide])

  function startPointerAction(
    event: React.PointerEvent,
    element: PresentationElement,
    mode: "move" | "resize"
  ) {
    if (!interactive) return
    event.preventDefault()
    event.stopPropagation()
    // preventDefault keeps focus where it is, so an open text edit is closed by hand.
    if (editing && document.activeElement instanceof HTMLElement) document.activeElement.blur()
    const additive = event.shiftKey || event.ctrlKey || event.metaKey
    onSelectElement?.(element.id, additive)
    // Adding to a selection is not the start of a drag.
    if (additive) return
    const startX = event.clientX
    const startY = event.clientY
    const initial = element
    const snap = (value: number) => snapToGrid ? Math.round(value / 0.01) * 0.01 : value
    let dragging = false
    let latest = initial
    const picture = initial.type === "image"
    // Lines worth aligning with: the other things on the slide.
    const others = visuals.elements.filter((item) => item.id !== initial.id && !item.collapsed && !isBackground(item))
    const onMove = (moveEvent: PointerEvent) => {
      // A click or double-click with a trembling hand must not nudge the element.
      if (!dragging && Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < 4) return
      dragging = true
      const effectiveScale = scale
      const dx = (moveEvent.clientX - startX) / (PRESENTATION_WIDTH * effectiveScale)
      const dy = (moveEvent.clientY - startY) / (PRESENTATION_HEIGHT * effectiveScale)
      const dragged = mode === "move"
        ? {
            ...initial,
            x: clamp(snap(initial.x + dx), 0, 1 - initial.width),
            y: clamp(snap(initial.y + dy), 0, 1 - initial.height),
          }
        : {
            ...initial,
            width: clamp(snap(initial.width + dx), 0.05, 1 - initial.x),
            height: clamp(snap(initial.height + dy), 0.05, 1 - initial.y),
          }
      const aligned = snapToGrid ? snapBox(dragged, others, mode) : dragged
      // A picture keeps a usable size and, turned or not, never leaves the slide.
      latest = picture ? keepInside(aligned) : { ...aligned, width: Math.min(aligned.width, 1 - aligned.x), height: Math.min(aligned.height, 1 - aligned.y) }
      onElementsChange?.([latest])
    }
    const onUp = () => {
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", onUp)
      if (dragging && picture) onPictureSettled?.(latest)
    }
    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onUp)
  }

  return (
    <div
      ref={hostRef}
      className={["relative aspect-video w-full overflow-hidden", className].filter(Boolean).join(" ")}
      onPointerDown={() => { setPickingFocal(null); onSelectElement?.(null) }}
      data-canvas-width={PRESENTATION_WIDTH}
      data-canvas-height={PRESENTATION_HEIGHT}
    >
      <div
        className="absolute left-0 top-0 overflow-hidden"
        style={{
          width: PRESENTATION_WIDTH,
          height: PRESENTATION_HEIGHT,
          transform: `scale(${scale})`,
          transformOrigin: "top left",
          background: visuals.background,
          // Controls drawn inside the scaled slide are enlarged back to a usable size.
          ["--control-scale" as string]: interactive ? Math.min(2.2, Math.max(1, 1 / scale)) : 1,
        }}
      >
        {showGrid ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-[999] opacity-20"
            style={{
              backgroundImage: "linear-gradient(to right, rgba(37,99,235,.35) 1px, transparent 1px), linear-gradient(to bottom, rgba(37,99,235,.35) 1px, transparent 1px)",
              backgroundSize: "64px 64px",
            }}
          />
        ) : null}
        {visuals.decorations.map((decoration) => (
          <div
            key={decoration.key}
            aria-hidden="true"
            className="pointer-events-none absolute"
            style={{
              left: decoration.x,
              top: decoration.y,
              width: decoration.width,
              height: decoration.height,
              background: decoration.color,
              borderRadius: decoration.radius,
              zIndex: 2,
            }}
          />
        ))}
        {showGrid && interactive ? [SAFE_AREAS.title, SAFE_AREAS.content, SAFE_AREAS.footer].map((area) => (
          <div
            key={area.y}
            aria-hidden="true"
            data-safe-area
            className="pointer-events-none absolute z-[998] border border-dashed border-blue-500/40"
            style={{ left: area.x * PRESENTATION_WIDTH, top: area.y * PRESENTATION_HEIGHT, width: area.width * PRESENTATION_WIDTH, height: area.height * PRESENTATION_HEIGHT }}
          />
        )) : null}
        {visuals.elements.map((element) => {
          const selected = interactive && selectedIds.includes(element.id)
          // Handlers receive the stored element, never the themed copy.
          const stored = slide.elements?.find((item) => item.id === element.id)
          // Dragging starts from what is on screen, which differs while a picture is unavailable.
          const source = stored && !element.collapsed
            ? { ...stored, x: element.x, y: element.y, width: element.width, height: element.height }
            : undefined
          const covering = selected && element.type === "image" && !element.collapsed && pictureCollides(slide, element.id)
          const editable = interactive && !!onTextCommit && !!stored && isInlineEditable(element)
          const isEditing = editable && editing?.id === element.id
          return (
            <div
              key={element.id}
              data-element-type={element.type}
              data-covering={covering || undefined}
              title={editable && !isEditing ? "Düzenlemek için çift tıklayın" : undefined}
              onDoubleClick={editable ? (event) => {
                event.stopPropagation()
                const fitted = event.currentTarget.querySelector<HTMLElement>("[data-fitted]")
                setEditing({ id: element.id, fontSize: Number.parseFloat(fitted?.style.fontSize ?? "") || element.fontSize || 30 })
              } : undefined}
              className={covering ? "outline outline-4 outline-amber-500" : selected ? "outline outline-2 outline-blue-500" : ""}
              style={{
                position: "absolute",
                boxSizing: "border-box",
                left: element.x * PRESENTATION_WIDTH,
                top: element.y * PRESENTATION_HEIGHT,
                width: element.width * PRESENTATION_WIDTH,
                height: element.height * PRESENTATION_HEIGHT,
                zIndex: element.zIndex,
                transform: `rotate(${element.rotation}deg)`,
                opacity: element.opacity,
                background: element.backgroundColor,
                ...borderCss(element.border),
                boxShadow: element.shadow,
                borderRadius: element.radius,
                // The status strip of a missing picture is small; its label may reach above it.
                overflow: element.collapsed ? "visible" : "hidden",
                cursor: interactive ? "move" : "default",
              }}
              onPointerDown={(event) => {
                if (pickingFocal === element.id && stored) {
                  event.preventDefault()
                  event.stopPropagation()
                  const box = event.currentTarget.getBoundingClientRect()
                  const fraction = (value: number) => Math.round(clamp(value, 0, 1) * 100) / 100
                  onImageCrop?.(element.id, {
                    objectFit: "cover",
                    zoom: stored.crop?.zoom ?? 1,
                    focalX: fraction((event.clientX - box.left) / box.width),
                    focalY: fraction((event.clientY - box.top) / box.height),
                  })
                  setPickingFocal(null)
                  return
                }
                if (source) startPointerAction(event, source, "move")
              }}
            >
              {isEditing && editing ? (
                <InlineEditor
                  element={element}
                  fontSize={editing.fontSize}
                  onDone={(value) => {
                    setEditing(null)
                    if (value !== null) onTextCommit?.(element.id, value)
                  }}
                />
              ) : <ElementContent
                element={element}
                theme={theme}
                interactive={interactive}
                enableImageGeneration={enableImageGeneration}
                onImageGenerated={(url) => onImageGenerated?.(element.id, url)}
                onImageRemoved={() => onImageRemoved?.(element.id)}
                onImageFallback={() => onImageFallback?.(element.id)}
                onImageFailureChange={(failed) => reportImageFailure(element.id, failed)}
              />}
              {selected && element.id === primaryId && !isEditing ? (
                <button
                  type="button"
                  aria-label="Elementi yeniden boyutlandır"
                  className="absolute bottom-0 right-0 h-5 w-5 cursor-se-resize bg-blue-500"
                  onPointerDown={(event) => source && startPointerAction(event, source, "resize")}
                />
              ) : null}
            </div>
          )
        })}
      </div>
      {/* Outside the scaled slide, so these stay readable at any zoom. */}
      {interactive && enableImageGeneration ? visuals.elements
        .filter((element) => element.type === "image" && element.imageUrl && imageSourceOf(element) === "generated" && !element.collapsed && !failedImages.has(element.id))
        .map((element) => (
          <ImageRefreshControl
            key={element.id}
            box={element}
            prompt={element.imagePrompt ?? ""}
            onGenerated={(url) => onImageGenerated?.(element.id, url)}
          />
        )) : null}
      {interactive && onImageCrop ? visuals.elements
        .filter((element) => element.type === "image" && element.id === primaryId && !element.collapsed)
        .map((element) => {
          const tools = (
            <ImageTools
              key={element.id}
              box={element}
              docked={Boolean(toolsHost)}
              crop={slide.elements?.find((item) => item.id === element.id)?.crop}
              picking={pickingFocal === element.id}
              onPickFocal={(picking) => setPickingFocal(picking ? element.id : null)}
              onCrop={(crop) => onImageCrop(element.id, crop)}
              onReplace={onImageReplace ? () => onImageReplace(element.id) : undefined}
              onHide={onImageHide ? () => onImageHide(element.id) : undefined}
              onLayer={onImageLayer ? (move) => onImageLayer(element.id, move) : undefined}
              onRotate={onImageRotate ? (degrees) => onImageRotate(element.id, degrees) : undefined}
              onDuplicate={onImageDuplicate ? () => onImageDuplicate(element.id) : undefined}
              onArrange={onImageArrange ? (arrangement) => onImageArrange(element.id, arrangement) : undefined}
              onFree={onImageFree ? (free) => onImageFree(element.id, free) : undefined}
              onResolve={onImageResolve ? () => onImageResolve(element.id) : undefined}
              // In the toolbar this button is pinned beside the tools, so it is never scrolled away.
              onClear={!toolsHost && onSelectElement ? () => onSelectElement(null) : undefined}
              free={slide.elements?.find((item) => item.id === element.id)?.allowOverlap}
              collides={coveredText(slide, element.id).length > 0}
              stacked={coveredPictures(slide, element.id).length > 0}
              onRemove={() => onImageRemoved?.(element.id)}
            />
          )
          return toolsHost ? createPortal(tools, toolsHost, element.id) : tools
        }) : null}
    </div>
  )
}
