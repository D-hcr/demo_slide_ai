// app/generate/page.tsx
import { redirect } from "next/navigation"

/** The old generator is now the "Yeni sunum" composer. */
export default function GeneratePage() {
  redirect("/new")
}
