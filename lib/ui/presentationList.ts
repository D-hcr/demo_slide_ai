/** Ordering, search and time labels of the sidebar's presentation history. */
type Item = { title: string; updatedAt: string }

/** Newest first, narrowed by the search box. */
export function visiblePresentations<T extends Item>(items: T[], query: string) {
  const needle = query.trim().toLocaleLowerCase("tr-TR")
  return items
    .filter((item) => !needle || item.title.toLocaleLowerCase("tr-TR").includes(needle))
    .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt))
}

export function updatedLabel(updatedAt: string, now = Date.now()) {
  const time = Date.parse(updatedAt)
  const minutes = Math.floor((now - time) / 60_000)
  if (minutes < 1) return "az önce"
  if (minutes < 60) return `${minutes} dk önce`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} sa önce`
  const days = Math.floor(hours / 24)
  if (days === 1) return "dün"
  if (days < 7) return `${days} gün önce`
  return new Date(time).toLocaleDateString("tr-TR", { day: "numeric", month: "short", year: "numeric" })
}
