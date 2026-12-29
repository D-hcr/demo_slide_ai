"use client"

import { useState } from "react"
import { parseCitations, type MessagePart } from "@/lib/knowledge/shared"

export type ChatRole = "user" | "assistant" | "system"

type Citation = Extract<MessagePart, { type: "citation" }>

/** Sources are buttons; the chosen one shows its file and page or slide. */
function SourcedText({ content }: { content: string }) {
  const [open, setOpen] = useState<Citation | null>(null)
  return (
    <>
      {parseCitations(content).map((part, index) => part.type === "text" ? part.text : (
        <button
          key={index}
          type="button"
          aria-expanded={open?.label === part.label}
          onClick={() => setOpen((current) => current?.label === part.label ? null : part)}
          className="mr-1 inline rounded-md border border-accent/40 bg-accent-soft px-1.5 text-left text-xs font-medium text-accent-ink"
        >
          [{part.label}]
        </button>
      ))}
      {open ? (
        <span role="status" className="mt-2 block rounded-lg border border-line bg-surface px-3 py-2 text-xs text-ink-2">
          <span className="block break-all font-semibold text-ink">{open.fileName}</span>
          <span className="block">{open.location ? open.location.charAt(0).toLocaleUpperCase("tr-TR") + open.location.slice(1) : "Sayfa bilgisi yok"}</span>
        </span>
      ) : null}
    </>
  )
}

export default function ChatMessage({
  role,
  content,
}: {
  role: ChatRole
  content: string
}) {
  const isUser = role === "user"

  return (
    <div
      className={`flex mb-4 ${
        isUser ? "justify-end" : "justify-start"
      }`}
    >
      <div
        className={`
          max-w-[85%] whitespace-pre-line break-words rounded-2xl px-4 py-3 text-sm leading-relaxed
          ${isUser
            ? "bg-accent text-on-accent rounded-br-none"
            : role === "system"
            ? "border border-accent/40 bg-accent-soft text-accent-ink italic"
            : "border border-line bg-subtle text-ink rounded-bl-none"}
        `}
      >
        {role === "assistant" ? <SourcedText content={content} /> : content}
      </div>
    </div>
  )
}
