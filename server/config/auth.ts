type AuthEnvironment = {
  APP_ORIGIN?: string
  AUTH_URL?: string
  AUTH_SECRET?: string
  AUTH_TRUST_HOST?: string
  GOOGLE_CLIENT_ID?: string
  GOOGLE_CLIENT_SECRET?: string
  NODE_ENV?: string
}

export type ResolvedAuthEnvironment = {
  appOrigin: URL
  authUrl: URL
  secret: string
  googleClientId: string
  googleClientSecret: string
  trustHost: boolean
}

function required(name: string, value: string | undefined) {
  const normalized = value?.trim()
  if (!normalized) throw new Error(`${name} is required`)
  return normalized
}

function webOrigin(name: string, value: string, production: boolean) {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error(`${name} must be a valid absolute URL`)
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`${name} must use HTTP or HTTPS`)
  }
  const loopback = ["localhost", "127.0.0.1", "::1"].includes(url.hostname)
  if (production && url.protocol !== "https:" && !loopback) {
    throw new Error(`${name} must use HTTPS in production`)
  }
  if (url.username || url.password) throw new Error(`${name} cannot contain credentials`)
  if (url.pathname !== "/" || url.search || url.hash) {
    throw new Error(`${name} must contain only an origin`)
  }
  return url
}

export function resolveAuthEnvironment(
  env: AuthEnvironment = process.env
): ResolvedAuthEnvironment {
  const production = env.NODE_ENV === "production"
  const appOrigin = webOrigin("APP_ORIGIN", required("APP_ORIGIN", env.APP_ORIGIN), production)
  const authUrl = webOrigin("AUTH_URL", required("AUTH_URL", env.AUTH_URL), production)
  if (appOrigin.origin !== authUrl.origin) {
    throw new Error("APP_ORIGIN and AUTH_URL must use the same origin")
  }

  const secret = required("AUTH_SECRET", env.AUTH_SECRET)
  if (secret.length < 32) throw new Error("AUTH_SECRET must be at least 32 characters")

  if (env.AUTH_TRUST_HOST !== undefined && !["true", "false"].includes(env.AUTH_TRUST_HOST)) {
    throw new Error("AUTH_TRUST_HOST must be true or false")
  }

  const googleClientId = required("GOOGLE_CLIENT_ID", env.GOOGLE_CLIENT_ID)
  if (!googleClientId.endsWith(".apps.googleusercontent.com")) {
    throw new Error("GOOGLE_CLIENT_ID has an invalid format")
  }
  const googleClientSecret = required("GOOGLE_CLIENT_SECRET", env.GOOGLE_CLIENT_SECRET)
  if (googleClientSecret.length < 16) {
    throw new Error("GOOGLE_CLIENT_SECRET has an invalid format")
  }

  return {
    appOrigin,
    authUrl,
    secret,
    googleClientId,
    googleClientSecret,
    trustHost: env.AUTH_TRUST_HOST === "true" || production,
  }
}

export function canonicalDevelopmentLoginUrl(args: {
  requestHost: string | null
  from?: string
  env?: AuthEnvironment
}) {
  const env = args.env ?? process.env
  if (env.NODE_ENV !== "development") return null
  const config = resolveAuthEnvironment(env)
  const requestHost = args.requestHost?.split(",", 1)[0].trim().toLowerCase()
  if (!requestHost || requestHost === config.authUrl.host.toLowerCase()) return null

  const target = new URL("/login", config.authUrl.origin)
  if (args.from?.startsWith("/") && !args.from.startsWith("//")) {
    target.searchParams.set("from", args.from)
  }
  return target.toString()
}
