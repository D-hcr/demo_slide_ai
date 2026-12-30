"use client"

export default function UserProfile({
  name,
  email,
  image,
  compact = false,
}: {
  name?: string | null
  email?: string | null
  image?: string | null
  /** Only the picture, for the narrow icon rail. */
  compact?: boolean
}) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <img src={image || "/avatar.png"} alt="" className="h-7 w-7 shrink-0 rounded-full object-cover" />
      <span className={compact ? "sr-only" : "hidden min-w-0 flex-1 text-left md:block"}>
        <span className="block truncate text-sm font-medium">{name ?? email ?? "Profil"}</span>
        <span className="block truncate text-xs text-muted" title={email ?? undefined}>{email}</span>
      </span>
    </span>
  )
}
