"use client"

import type { AppThemePreference } from "@/lib/ui/appTheme"
import { useAppTheme } from "./useAppTheme"

const OPTIONS: Array<{ value: AppThemePreference; label: string; icon: string }> = [
  { value: "light", label: "Açık", icon: "☀" },
  { value: "dark", label: "Koyu", icon: "☾" },
  { value: "system", label: "Sistem", icon: "◐" },
]

export default function ThemeSwitcher({ compact = false }: { compact?: boolean }) {
  const { preference, setPreference } = useAppTheme()

  return (
    <div
      role="radiogroup"
      aria-label="Uygulama teması"
      className={`flex gap-1 rounded-lg border border-line bg-app p-1 ${compact ? "flex-col md:flex-row" : ""}`}
    >
      {OPTIONS.map((option) => {
        const active = preference === option.value
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={option.label}
            title={`${option.label} tema`}
            onClick={() => setPreference(option.value)}
            className={`flex flex-1 items-center justify-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium ${
              active ? "bg-surface text-ink shadow-sm ring-1 ring-line-strong" : "text-muted hover:text-ink"
            }`}
          >
            <span aria-hidden="true">{option.icon}</span>
            <span className={compact ? "hidden md:inline" : ""}>{option.label}</span>
          </button>
        )
      })}
    </div>
  )
}
