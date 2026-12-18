"use client"

import { useEffect, useLayoutEffect, useRef, useState } from "react"
import type { PresentationElement, Slide, SlideTheme } from "@/types/slide"
import { PRESENTATION_HEIGHT, PRESENTATION_WIDTH } from "@/lib/presentation/canonical"
import { SlideImage } from "./SlideImage"

type Props = {
  slide: Slide
  theme: SlideTheme
  interactive?: boolean
  selectedElementId?: string | null
  onSelectElement?: (id: string | null) => void
  onElementChange?: (element: PresentationElement) => void
  onElementDelete?: (id: string) => void
  onImageGenerated?: (elementId: string, imageUrl: string) => void
  enableImageGeneration?: boolean
  className?: string
}

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value))
}

function background(theme: SlideTheme, slide: Slide): React.CSSProperties {
  if (slide.background?.color) return { background: slide.background.color }
  const gradient = theme.gradient
  if (gradient?.enabled) {
    const direction = {
      "top-bottom": "to bottom",
      "bottom-top": "to top",
      "left-right": "to right",
      "right-left": "to left",
    }[gradient.direction]
    return { background: `linear-gradient(${direction}, ${gradient.from}, ${gradient.to})` }
  }
  return { background: theme.palette.background }
}

function FittedText({ element, theme }: { element: PresentationElement; theme: SlideTheme }) {
  const ref = useRef<HTMLDivElement>(null)
  const minimum = theme.minimumFontSize ?? 18
  const target = Math.max(element.fontSize ?? 32, minimum)
  const [fontSize, setFontSize] = useState(target)

  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    let next = target
    node.style.fontSize = `${next}px`
    while (next > minimum && (node.scrollHeight > node.clientHeight || node.scrollWidth > node.clientWidth)) {
      next -= 1
      node.style.fontSize = `${next}px`
    }
    setFontSize(next)
  }, [element.height, element.text, element.width, minimum, target])

  return (
    <div
      ref={ref}
      className="h-full w-full overflow-hidden whitespace-pre-wrap"
      style={{
        fontFamily: element.fontFamily ?? theme.bodyFont ?? "Inter",
        fontSize,
        fontWeight: element.fontWeight ?? 500,
        lineHeight: element.lineHeight ?? 1.15,
        color: element.color ?? theme.palette.foreground,
        textAlign: element.alignment ?? "left",
        padding: element.padding ?? 0,
        overflowWrap: "normal",
        wordBreak: "normal",
        hyphens: "none",
      }}
    >
      {element.text}
    </div>
  )
}

function ElementContent({
  element,
  theme,
  enableImageGeneration,
  onImageGenerated,
}: {
  element: PresentationElement
  theme: SlideTheme
  enableImageGeneration: boolean
  onImageGenerated?: (url: string) => void
}) {
  if (element.type === "shape") return null
  if (element.type === "image") {
    if (!element.imagePrompt && !element.imageUrl) {
      return (
        <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-slate-200 to-blue-100 text-center text-xl font-semibold text-slate-500">
          Görsel hazırlanıyor
        </div>
      )
    }
    return (
      <SlideImage
        imagePrompt={element.imagePrompt ?? ""}
        imageUrl={element.imageUrl}
        altText={element.altText}
        crop={element.crop}
        enableAI={enableImageGeneration}
        seed={element.id}
        onGenerated={onImageGenerated}
      />
    )
  }
  if (element.type === "list") {
    return (
      <ul
        className="h-full w-full overflow-hidden"
        style={{
          padding: element.padding ?? 6,
          paddingLeft: (element.padding ?? 6) + 26,
          fontFamily: element.fontFamily ?? theme.bodyFont ?? "Inter",
          fontSize: element.fontSize ?? 26,
          fontWeight: element.fontWeight ?? 450,
          lineHeight: element.lineHeight ?? 1.3,
          color: element.color ?? theme.palette.foreground,
        }}
      >
        {(element.items ?? []).map((item, index) => (
          <li key={`${element.id}-${index}`} className="mb-3" style={{ overflowWrap: "normal", wordBreak: "normal" }}>
            {item}
          </li>
        ))}
      </ul>
    )
  }
  return <FittedText element={element} theme={theme} />
}

export default function SlideCanvas({
  slide,
  theme,
  interactive = false,
  selectedElementId,
  onSelectElement,
  onElementChange,
  onElementDelete,
  onImageGenerated,
  enableImageGeneration = false,
  className,
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(1)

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
    if (!interactive || !selectedElementId) return
    const onKeyDown = (event: KeyboardEvent) => {
      const element = slide.elements?.find((item) => item.id === selectedElementId)
      if (!element) return
      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault()
        onElementDelete?.(element.id)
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
      onElementChange?.({
        ...element,
        x: clamp(element.x + movement[0], 0, 1 - element.width),
        y: clamp(element.y + movement[1], 0, 1 - element.height),
      })
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [interactive, onElementChange, onElementDelete, selectedElementId, slide.elements])

  function startPointerAction(
    event: React.PointerEvent,
    element: PresentationElement,
    mode: "move" | "resize"
  ) {
    if (!interactive) return
    event.preventDefault()
    event.stopPropagation()
    onSelectElement?.(element.id)
    const startX = event.clientX
    const startY = event.clientY
    const initial = element
    const onMove = (moveEvent: PointerEvent) => {
      const dx = (moveEvent.clientX - startX) / (PRESENTATION_WIDTH * scale)
      const dy = (moveEvent.clientY - startY) / (PRESENTATION_HEIGHT * scale)
      if (mode === "move") {
        onElementChange?.({
          ...initial,
          x: clamp(initial.x + dx, 0, 1 - initial.width),
          y: clamp(initial.y + dy, 0, 1 - initial.height),
        })
      } else {
        onElementChange?.({
          ...initial,
          width: clamp(initial.width + dx, 0.05, 1 - initial.x),
          height: clamp(initial.height + dy, 0.05, 1 - initial.y),
        })
      }
    }
    const onUp = () => {
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", onUp)
    }
    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onUp)
  }

  return (
    <div
      ref={hostRef}
      className={["relative aspect-video w-full overflow-hidden bg-white", className].filter(Boolean).join(" ")}
      onPointerDown={() => onSelectElement?.(null)}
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
          ...background(theme, slide),
        }}
      >
        {(slide.elements ?? []).filter((element) => !element.hidden).map((element) => {
          const selected = interactive && element.id === selectedElementId
          return (
            <div
              key={element.id}
              className={selected ? "outline outline-2 outline-blue-500" : ""}
              style={{
                position: "absolute",
                left: element.x * PRESENTATION_WIDTH,
                top: element.y * PRESENTATION_HEIGHT,
                width: element.width * PRESENTATION_WIDTH,
                height: element.height * PRESENTATION_HEIGHT,
                zIndex: element.zIndex,
                transform: `rotate(${element.rotation}deg)`,
                opacity: element.opacity,
                background: element.backgroundColor,
                border: element.border
                  ? `${element.border.width}px ${element.border.style} ${element.border.color}`
                  : undefined,
                borderRadius: element.radius,
                overflow: "hidden",
                cursor: interactive ? "move" : "default",
              }}
              onPointerDown={(event) => startPointerAction(event, element, "move")}
            >
              <ElementContent
                element={element}
                theme={theme}
                enableImageGeneration={enableImageGeneration}
                onImageGenerated={(url) => onImageGenerated?.(element.id, url)}
              />
              {selected ? (
                <button
                  type="button"
                  aria-label="Elementi yeniden boyutlandır"
                  className="absolute bottom-0 right-0 h-5 w-5 cursor-se-resize bg-blue-500"
                  onPointerDown={(event) => startPointerAction(event, element, "resize")}
                />
              ) : null}
            </div>
          )
        })}
      </div>
    </div>
  )
}
