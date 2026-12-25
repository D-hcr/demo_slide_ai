import { describe, expect, it } from "vitest"
import { resolveDatabaseConnectionConfig } from "../../server/config/database"

describe("database TLS configuration", () => {
  it("enables certificate verification in production", () => {
    const config = resolveDatabaseConnectionConfig({
      NODE_ENV: "production",
      DATABASE_URL: "postgresql://user:pass@db.example.com/app?sslmode=verify-full",
    })
    expect(config.ssl).toEqual({ rejectUnauthorized: true })
  })

  it.each(["require", "verify-ca"])("keeps full verification for sslmode=%s without pg's warning", (sslmode) => {
    const config = resolveDatabaseConnectionConfig({
      NODE_ENV: "development",
      DATABASE_URL: `postgresql://user:p%40ss@db.example.com/app?sslmode=${sslmode}&channel_binding=require`,
    })
    const url = new URL(config.connectionString)
    expect(url.searchParams.get("sslmode")).toBe("verify-full")
    expect(url.searchParams.get("channel_binding")).toBe("require")
    expect(url.password).toBe("p%40ss")
    expect(config.ssl).toEqual({ rejectUnauthorized: true })
  })

  it.each(["disable", "allow", "prefer", "no-verify"])(
    "rejects insecure production sslmode=%s",
    (sslmode) => {
      expect(() =>
        resolveDatabaseConnectionConfig({
          NODE_ENV: "production",
          DATABASE_URL: `postgresql://user:pass@db.example.com/app?sslmode=${sslmode}`,
        })
      ).toThrow("insecure sslmode")
    }
  )

  it("rejects missing and non-PostgreSQL URLs", () => {
    expect(() => resolveDatabaseConnectionConfig({ NODE_ENV: "production" })).toThrow("required")
    expect(() =>
      resolveDatabaseConnectionConfig({ NODE_ENV: "production", DATABASE_URL: "https://db.example.com" })
    ).toThrow("PostgreSQL protocol")
  })

  it("allows explicit insecure TLS only for local non-production development", () => {
    const config = resolveDatabaseConnectionConfig({
      NODE_ENV: "development",
      DATABASE_URL: "postgresql://user:pass@127.0.0.1:5432/app?sslmode=disable",
      DATABASE_TLS_ALLOW_INSECURE_LOCAL: "true",
    })
    expect(config.ssl).toBe(false)

    expect(() =>
      resolveDatabaseConnectionConfig({
        NODE_ENV: "production",
        DATABASE_URL: "postgresql://user:pass@127.0.0.1:5432/app",
        DATABASE_TLS_ALLOW_INSECURE_LOCAL: "true",
      })
    ).toThrow("cannot be enabled in production")
    expect(() =>
      resolveDatabaseConnectionConfig({
        NODE_ENV: "development",
        DATABASE_URL: "postgresql://user:pass@db.example.com/app",
        DATABASE_TLS_ALLOW_INSECURE_LOCAL: "true",
      })
    ).toThrow("loopback")
  })
})
