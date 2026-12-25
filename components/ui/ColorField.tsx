"use client"

import { useState } from "react"
import { parseColor, rgbText } from "@/lib/ui/color"

/** A real colour picker with a box for typing HEX or RGB. */
export default function ColorField({
  label,
  value,
  onChange,
}: {
  label: string
  value: string
  onChange: (value: string) => void
}) {
  // What is being typed; null shows the current colour.
  const [draft, setDraft] = useState<string | null>(null)
  const invalid = draft !== null && !parseColor(draft)

  return (
    <div className="flex items-center gap-2 rounded-lg border border-line bg-subtle p-2 text-xs text-ink-2">
      <input
        type="color"
        aria-label={`${label} renk seçici`}
        title={rgbText(value)}
        className="h-8 w-8 shrink-0 cursor-pointer rounded border border-line-strong bg-surface"
        value={parseColor(value) ?? "#000000"}
        onChange={(event) => { setDraft(null); onChange(event.target.value) }}
      />
      <label className="min-w-0 flex-1">
        <span className="block truncate">{label}</span>
        <input
          aria-label={`${label} HEX veya RGB`}
          aria-invalid={invalid}
          spellCheck={false}
          value={draft ?? value}
          onChange={(event) => {
            setDraft(event.target.value)
            // Only a complete value is applied, so typing is never interrupted.
            const next = parseColor(event.target.value)
            if (next && event.target.value.trim().length >= 6) onChange(next)
          }}
          onBlur={() => {
            const next = draft === null ? null : parseColor(draft)
            if (next) onChange(next)
            setDraft(null)
          }}
          className={`mt-0.5 w-full rounded border bg-surface px-1.5 py-0.5 text-xs text-ink ${invalid ? "border-danger" : "border-line"}`}
        />
      </label>
    </div>
  )
}
