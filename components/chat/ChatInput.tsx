"use client"

import { useLayoutEffect, useRef, useState } from "react"
import { UPLOAD_ACCEPT } from "@/lib/knowledge/shared"
import { CHAT_INPUT_MAX_HEIGHT, CHAT_INPUT_MIN_HEIGHT, chatInputHeight } from "@/lib/ui/chatInput"

export default function ChatInput({
  onSend,
  disabled,
  onCancel,
  progressLabel,
  rateLimitRemaining,
  onFiles,
  placeholder = "Ne değiştireyim? Örn: 5. slaydın görselini yenile",
}: {
  onSend: (text: string) => Promise<void>
  disabled?: boolean
  onCancel?: () => void
  progressLabel?: string
  rateLimitRemaining?: number
  /** Shows the attach button. */
  onFiles?: (files: File[]) => void
  placeholder?: string
}) {
  // The pending guard is intentionally part of both controls: disabled={disabled || pending}.
  const [text, setText] = useState("")
  const pendingRef = useRef(false)
  const [pending, setPending] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const waiting = (rateLimitRemaining ?? 0) > 0

  // Grows with the text up to a limit, then scrolls.
  useLayoutEffect(() => {
    const textarea = textareaRef.current
    if (!textarea) return
    textarea.style.height = "auto"
    textarea.style.height = `${chatInputHeight(textarea.scrollHeight + textarea.offsetHeight - textarea.clientHeight)}px`
  }, [text])

  async function handleSend() {
    if (disabled || pendingRef.current || waiting || !text.trim()) return
    pendingRef.current = true
    setPending(true)
    const message = text.trim()
    setText("")
    try {
      await onSend(message)
    } finally {
      pendingRef.current = false
      setPending(false)
    }
  }

  return (
    <div className="border-t border-line bg-surface p-3">
      {progressLabel ? (
        <div className="mb-3 flex items-center justify-between gap-2 rounded-lg border border-accent/40 bg-accent-soft px-3 py-2 text-xs text-accent-ink" role="status">
          <span>{progressLabel}</span>
          {onCancel ? (
            <button type="button" onClick={onCancel} className="ui-btn">
              İptal
            </button>
          ) : null}
        </div>
      ) : null}
      {waiting ? (
        <div className="mb-3 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-xs text-warning" role="status">
          AI servisi yoğun. Yeniden denemek için {rateLimitRemaining} saniye bekleyin.
        </div>
      ) : null}
      <textarea
        ref={textareaRef}
        rows={3}
        aria-label="Sohbet komutu"
        placeholder={placeholder}
        value={text}
        disabled={disabled || pending || waiting}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            handleSend()
          }
        }}
        className="ui-input block resize-none overflow-y-auto leading-5"
        style={{ minHeight: CHAT_INPUT_MIN_HEIGHT, maxHeight: CHAT_INPUT_MAX_HEIGHT }}
      />
      <div className="mt-2 flex items-center justify-between gap-2">
        {onFiles ? (
          <>
            <input
              ref={fileRef}
              type="file"
              multiple
              accept={UPLOAD_ACCEPT}
              className="hidden"
              onChange={(event) => {
                const files = Array.from(event.target.files ?? [])
                event.target.value = ""
                if (files.length) onFiles(files)
              }}
            />
            <button type="button" className="ui-btn ui-lg shrink-0" aria-label="Dosya ekle" title="Dosya ekle (PDF, DOCX, PPTX, TXT, Markdown, görsel)" onClick={() => fileRef.current?.click()}>
              📎
            </button>
          </>
        ) : null}
        <span className="min-w-0 flex-1 text-xs text-muted">Enter gönderir · Shift+Enter yeni satır</span>
        <button
          type="button"
          onClick={handleSend}
          disabled={disabled || pending || waiting || !text.trim()}
          aria-busy={pending}
          className="ui-btn-primary ui-lg shrink-0"
        >
          {waiting ? `Bekleyin (${rateLimitRemaining})` : "Gönder"}
        </button>
      </div>
    </div>
  )
}
