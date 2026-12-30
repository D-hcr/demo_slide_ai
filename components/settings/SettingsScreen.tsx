"use client"

import { useSyncExternalStore } from "react"
import ThemeSwitcher from "@/components/theme/ThemeSwitcher"
import ThemeStudio from "@/components/settings/ThemeStudio"
import PdfWorkerBadge from "@/components/export/PdfWorkerBadge"
import { PDF_WORKER_HELP, usePdfWorkerStatus } from "@/components/export/usePdfWorkerStatus"
import { setPanelOpen, usePanelLayout } from "@/components/editor/panelStore"
import { useSession } from "next-auth/react"

export default function SettingsScreen() {
  const { status, check } = usePdfWorkerStatus()
  const userId = useSession().data?.user?.id ?? ""
  const open = usePanelLayout(userId).panels.inspector.open
  const hydrated = useSyncExternalStore(() => () => {}, () => true, () => false)

  return (
    <div className="app-page">
      <div className="mx-auto flex max-w-6xl flex-col gap-4">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Ayarlar</h1>

        <section className="ui-card p-6">
          <h2 className="text-sm font-semibold text-ink">Uygulama teması</h2>
          <p className="mt-1 text-sm text-muted">Menü, paneller ve formlar için. Slayt temaları sunumun içinde ayrıca seçilir ve bundan etkilenmez.</p>
          <div className="mt-4 max-w-sm"><ThemeSwitcher /></div>
        </section>

        <ThemeStudio />

        <section className="ui-card p-6">
          <h2 className="text-sm font-semibold text-ink">Editör</h2>
          <label className="mt-3 flex items-center gap-3 text-sm text-ink-2">
            <input type="checkbox" className="h-4 w-4 accent-(--app-accent)" checked={hydrated && open} onChange={(event) => setPanelOpen(userId, "inspector", event.target.checked)} />
            Inspector panelini açık başlat
          </label>
          <p className="mt-2 text-xs text-muted">Başlık ve maddeleri inspector olmadan, slayt üzerinde çift tıklayarak düzenleyebilirsiniz.</p>
        </section>

        <section className="ui-card p-6">
          <h2 className="text-sm font-semibold text-ink">PDF dışa aktarma</h2>
          <div className="mt-3"><PdfWorkerBadge status={status} onRecheck={() => void check()} /></div>
          {status === "unavailable" ? <p className="mt-2 text-sm text-muted">{PDF_WORKER_HELP}</p> : null}
        </section>
      </div>
    </div>
  )
}
