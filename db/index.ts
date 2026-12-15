// /db/index.ts
import * as schema from "./schema"

// Edge (Cloudflare / Vercel Edge) -> neon-http
import { neon } from "@neondatabase/serverless"
import { drizzle as drizzleNeon } from "drizzle-orm/neon-http"

// Node.js runtime -> node-postgres
import { drizzle as drizzlePg } from "drizzle-orm/node-postgres"
import { Pool } from "pg"
import { resolveDatabaseConnectionConfig } from "@/server/config/database"

const databaseConfig = resolveDatabaseConnectionConfig()

const isEdge = process.env.NEXT_RUNTIME === "edge"

// ✅ Edge: HTTP driver (serverless/edge uyumlu)
const edgeDb = drizzleNeon(neon(databaseConfig.connectionString), { schema })

// ✅ Node: pg Pool (puppeteer gibi node-only işler için stabil)
const nodePool = new Pool({
  connectionString: databaseConfig.connectionString,
  ssl: databaseConfig.ssl,
})
const nodeDb = drizzlePg(nodePool, { schema })

export const db = isEdge ? edgeDb : nodeDb
export { schema }
