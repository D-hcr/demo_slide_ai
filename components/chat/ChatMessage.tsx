"use client"

export type ChatRole = "user" | "assistant" | "system"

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
        {content}
      </div>
    </div>
  )
}
