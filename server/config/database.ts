import type { PoolConfig } from "pg"

type DatabaseEnvironment = {
  DATABASE_URL?: string
  DATABASE_TLS_ALLOW_INSECURE_LOCAL?: string
  NODE_ENV?: string
}

export type DatabaseConnectionConfig = {
  connectionString: string
  ssl: PoolConfig["ssl"]
}

const INSECURE_SSL_MODES = new Set(["disable", "allow", "prefer", "no-verify"])

function isLoopbackHost(hostname: string) {
  const normalized = hostname.replace(/^\[/, "").replace(/\]$/, "").toLowerCase()
  return normalized === "localhost" || normalized === "127.0.0.1" || normalized === "::1"
}

export function resolveDatabaseConnectionConfig(
  env: DatabaseEnvironment = process.env
): DatabaseConnectionConfig {
  if (!env.DATABASE_URL) throw new Error("DATABASE_URL is required")

  let url: URL
  try {
    url = new URL(env.DATABASE_URL)
  } catch {
    throw new Error("DATABASE_URL must be a valid PostgreSQL URL")
  }
  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
    throw new Error("DATABASE_URL must use the PostgreSQL protocol")
  }

  const production = env.NODE_ENV === "production"
  const allowInsecureLocal = env.DATABASE_TLS_ALLOW_INSECURE_LOCAL === "true"
  const sslMode = url.searchParams.get("sslmode")?.toLowerCase()
  const sslFlag = url.searchParams.get("ssl")?.toLowerCase()

  if (production && allowInsecureLocal) {
    throw new Error("Insecure local database TLS cannot be enabled in production")
  }
  if (sslMode && INSECURE_SSL_MODES.has(sslMode) && !(allowInsecureLocal && !production)) {
    throw new Error("DATABASE_URL contains an insecure sslmode")
  }
  if (sslFlag && ["false", "0", "no", "off"].includes(sslFlag) && !(allowInsecureLocal && !production)) {
    throw new Error("DATABASE_URL disables TLS")
  }

  if (allowInsecureLocal) {
    if (!isLoopbackHost(url.hostname)) {
      throw new Error("Insecure database TLS is only allowed for loopback development hosts")
    }
    return { connectionString: url.toString(), ssl: false }
  }

  // pg already treats these as verify-full, and warns about it on every start. Saying so
  // explicitly keeps the same verification without the warning (and the dev "Issue" badge).
  if ((sslMode === "require" || sslMode === "verify-ca") && !url.searchParams.has("uselibpqcompat")) {
    url.searchParams.set("sslmode", "verify-full")
  }

  return {
    connectionString: url.toString(),
    ssl: { rejectUnauthorized: true },
  }
}
