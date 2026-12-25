import Link from "next/link"
import { editorPath } from "@/components/sidebar/navigation"
import type { Presentation } from "@/components/sidebar/PresentationList"
import { themeChoices } from "@/lib/theme/themeChoices"
import { QUICK_PROMPTS } from "@/lib/ui/quickPrompts"
import type { CustomTheme, SlideTheme } from "@/types/slide"
import LastExport from "./LastExport"

function Swatches({ theme }: { theme: SlideTheme }) {
  const { canvasBackground, primaryText, accent } = theme.tokens
  return (
    <span className="flex gap-1" aria-hidden="true">
      {[canvasBackground, primaryText, accent].map((color, index) => (
        <span key={index} className="h-3.5 w-3.5 rounded-full ring-1 ring-line-strong" style={{ background: color }} />
      ))}
    </span>
  )
}

export default function HomeDashboard({ recent, themes: custom = [] }: { recent: Presentation[]; themes?: CustomTheme[] }) {
  const choices = themeChoices(custom)
  // Matched by name; a deleted theme that a deck still wears cannot start a new one.
  const themes = [...new Set(recent.map((item) => item.themeLabel))]
    .flatMap((label) => choices.find((choice) => choice.label === label) ?? [])
    .slice(0, 4)
  const empty = recent.length === 0

  return (
    <div className="app-page">
      <div className="mx-auto flex max-w-5xl flex-col gap-6">
        <section className={`ui-card flex flex-col items-center text-center ${empty ? "px-8 py-20" : "px-8 py-10"}`}>
          <span aria-hidden="true" className="mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-accent-soft text-2xl text-accent-ink">✦</span>
          <h1 className={`font-semibold tracking-tight text-ink ${empty ? "text-4xl" : "text-2xl"}`}>Fikrinizi sunuma dönüştürün</h1>
          <p className="mt-3 max-w-xl text-sm leading-6 text-muted">
            Konuyu, hedef kitleyi ve tonu yazın. Önce bir anlatı planı, ardından düzenleyip PDF veya PPTX olarak indirebileceğiniz 16:9 slaytlar hazırlanır.
          </p>
          <Link href="/new" className="ui-btn-primary ui-lg mt-6">+ Yeni sunum oluştur</Link>
          <ul aria-label="Hızlı örnek promptlar" className="mt-5 flex max-w-2xl flex-wrap justify-center gap-2">
            {QUICK_PROMPTS.map((prompt) => (
              <li key={prompt}>
                <Link href={`/new?topic=${encodeURIComponent(prompt)}`} className="ui-btn">{prompt}</Link>
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="home-recent">
          <div className="mb-3 flex items-center justify-between">
            <h2 id="home-recent" className="text-sm font-semibold text-ink">Son sunumlar</h2>
            {empty ? null : <Link href="/presentations" className="text-sm text-accent-ink hover:underline">Tümünü gör</Link>}
          </div>
          {empty ? (
            <p className="ui-card p-6 text-sm text-muted">Henüz sunum yok.</p>
          ) : (
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {recent.map((item) => (
                <li key={item.id}>
                  <Link href={editorPath(item.id)} className="ui-card block p-4 hover:border-accent">
                    <span className="block truncate text-sm font-semibold text-ink">{item.title}</span>
                    <span className="mt-2 flex items-center justify-between gap-2 text-xs text-muted">
                      {new Date(item.updatedAt).toLocaleDateString("tr-TR")}
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span aria-hidden="true" className="h-3 w-3 shrink-0 rounded-full ring-1 ring-line-strong" style={{ background: item.themeColor }} />
                        <span className="truncate">{item.themeLabel}</span>
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <div className="grid gap-4 md:grid-cols-2">
          <section className="ui-card p-5">
            <h2 className="text-sm font-semibold text-ink">Son kullanılan temalar</h2>
            {themes.length ? (
              <ul className="mt-3 flex flex-wrap gap-2">
                {themes.map((choice) => (
                  <li key={choice.key}>
                    <Link href={`/new?theme=${encodeURIComponent(choice.key)}`} className="ui-btn" title={`${choice.label} temasıyla yeni sunum`}>
                      <Swatches theme={choice.theme} />
                      {choice.label}
                    </Link>
                  </li>
                ))}
              </ul>
            ) : <p className="mt-2 text-sm text-muted">Sunum oluşturdukça temalar burada görünür.</p>}
          </section>
          <section className="ui-card p-5">
            <h2 className="text-sm font-semibold text-ink">Son dışa aktarma</h2>
            <LastExport />
          </section>
        </div>
      </div>
    </div>
  )
}
