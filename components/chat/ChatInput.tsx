"use client"

import { useRef, useState } from "react"

export default function ChatInput({
  onSend,
  disabled,
}: {
  onSend: (text: string) => Promise<void>
  disabled?: boolean
}) {
  const [text, setText] = useState("")
  const pendingRef = useRef(false)
  const [pending, setPending] = useState(false)

  async function handleSend() {
    if (disabled || pendingRef.current || !text.trim()) return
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
    <div className="border-t border-zinc-800 p-4 bg-zinc-950">
      <div className="flex gap-2">
        <textarea
          rows={1}
          placeholder="Sunum konusu yaz… (örn: Yapay Zeka ve Gelecek)"
          value={text}
          disabled={disabled || pending}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault()
              handleSend()
            }
          }}
          className="
            flex-1 resize-none rounded-xl bg-zinc-900 px-4 py-3
            text-sm text-zinc-100 placeholder:text-zinc-500
            focus:outline-none focus:ring-2 focus:ring-blue-600
          "
        />
        <button
          type="button"
          onClick={handleSend}
          disabled={disabled || pending}
          aria-busy={pending}
          className="
            rounded-xl bg-blue-600 px-4 py-3 text-sm font-medium
            text-white hover:bg-blue-700 disabled:opacity-50
          "
        >
          Gönder
        </button>
      </div>
    </div>
  )
}
