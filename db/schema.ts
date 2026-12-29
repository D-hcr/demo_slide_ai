// /db/schema.ts
import {
  pgTable,
  text,
  varchar,
  timestamp,
  integer,
  jsonb,
  primaryKey,
  index,
  uniqueIndex,
  foreignKey,
  customType,
} from "drizzle-orm/pg-core"
import { sql } from "drizzle-orm"

/**
 * Auth.js / NextAuth Drizzle Adapter tables
 * (DrizzleAdapter bu kolon isimlerini bekliyor)
 */

export const users = pgTable(
  "users",
  {
    id: text("id").primaryKey(),
    name: text("name"),
    email: text("email").notNull(),
    emailVerified: timestamp("emailVerified", { mode: "date" }),
    image: text("image"),
  },
  (t) => ({
    emailUq: uniqueIndex("users_email_uq").on(t.email),
  })
)

export const accounts = pgTable(
  "accounts",
  {
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),

    type: text("type").notNull(),
    provider: text("provider").notNull(),
    providerAccountId: text("providerAccountId").notNull(),

    refresh_token: text("refresh_token"),
    access_token: text("access_token"),
    expires_at: integer("expires_at"),
    token_type: text("token_type"),
    scope: text("scope"),
    id_token: text("id_token"),
    session_state: text("session_state"),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.provider, t.providerAccountId] }),
    userIdx: index("accounts_userId_idx").on(t.userId),
    providerIdx: index("accounts_provider_idx").on(t.provider),
  })
)

export const sessions = pgTable(
  "sessions",
  {
    sessionToken: text("sessionToken").primaryKey(),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expires: timestamp("expires", { mode: "date" }).notNull(),
  },
  (t) => ({
    userIdx: index("sessions_userId_idx").on(t.userId),
  })
)

export const verificationTokens = pgTable(
  "verification_tokens",
  {
    identifier: text("identifier").notNull(),
    token: text("token").notNull(),
    expires: timestamp("expires", { mode: "date" }).notNull(),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.identifier, t.token] }),
  })
)

/**
 * App tables
 */

export const documents = pgTable(
  "documents",
  {
    id: text("id").primaryKey(),

    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),

    title: text("title").notNull(),
    themeName: text("themeName"),
    artifactType: text("artifactType"),
    version: integer("version").notNull().default(1),
    content: jsonb("content").notNull(),

    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updatedAt", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => ({
    userIdx: index("documents_userId_idx").on(t.userId),
    updatedIdx: index("documents_updatedAt_idx").on(t.updatedAt),
    idUserUq: uniqueIndex("documents_id_userId_uq").on(t.id, t.userId),
  })
)

export const chatMessages = pgTable(
  "chat_messages",
  {
    id: text("id").primaryKey(),

    documentId: text("documentId")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),

    role: varchar("role", { length: 32 }).notNull(), // user|assistant|system
    content: text("content").notNull(),

    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => ({
    docIdx: index("chat_messages_documentId_idx").on(t.documentId),
    createdIdx: index("chat_messages_createdAt_idx").on(t.createdAt),
  })
)

/**
 * Workspace knowledge: files a user uploads to one presentation. Nothing here is
 * public; every read goes through an ownership-checked route.
 */

const bytea = customType<{ data: Uint8Array; driverData: Buffer }>({
  dataType: () => "bytea",
  toDriver: (value) => Buffer.from(value),
  fromDriver: (value) => new Uint8Array(value),
})

export const knowledgeDocuments = pgTable(
  "knowledge_documents",
  {
    id: text("id").primaryKey(),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** The presentation the file belongs to. */
    documentId: text("documentId").notNull(),
    kind: varchar("kind", { length: 16 }).notNull(), // document|image
    fileName: text("fileName").notNull(),
    mimeType: text("mimeType").notNull(),
    storageKey: text("storageKey").notNull(),
    fileSize: integer("fileSize").notNull(),
    sha256: varchar("sha256", { length: 64 }).notNull(),
    status: varchar("status", { length: 16 }).notNull(), // uploading|processing|ready|failed
    errorMessage: text("errorMessage"),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updatedAt", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => ({
    // Owner and presentation must match each other, and go when the presentation goes.
    documentFk: foreignKey({
      name: "knowledge_documents_document_owner_fk",
      columns: [t.documentId, t.userId],
      foreignColumns: [documents.id, documents.userId],
    }).onDelete("cascade"),
    contentUq: uniqueIndex("knowledge_documents_document_sha_uq").on(t.documentId, t.sha256),
    storageUq: uniqueIndex("knowledge_documents_storageKey_uq").on(t.storageKey),
    scopeIdx: index("knowledge_documents_scope_idx").on(t.userId, t.documentId),
  })
)

export const knowledgeChunks = pgTable(
  "knowledge_chunks",
  {
    id: text("id").primaryKey(),
    knowledgeDocumentId: text("knowledgeDocumentId")
      .notNull()
      .references(() => knowledgeDocuments.id, { onDelete: "cascade" }),
    chunkIndex: integer("chunkIndex").notNull(),
    content: text("content").notNull(),
    pageNumber: integer("pageNumber"),
    slideNumber: integer("slideNumber"),
    heading: text("heading"),
    tokenCount: integer("tokenCount").notNull(),
    /** Plain array so any provider and dimension fits; no database extension needed. */
    embedding: jsonb("embedding").$type<number[]>(),
    /** Vectors from another model are never compared with each other. */
    embeddingModel: text("embeddingModel"),
    /** Lower-cased and folded in the application, so search does not depend on the database locale. */
    searchText: text("searchText").notNull(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => ({
    orderUq: uniqueIndex("knowledge_chunks_document_index_uq").on(t.knowledgeDocumentId, t.chunkIndex),
    searchIdx: index("knowledge_chunks_search_idx").using("gin", sql`to_tsvector('simple', ${t.searchText})`),
  })
)

export const knowledgeBlobs = pgTable("knowledge_blobs", {
  storageKey: text("storageKey").primaryKey(),
  knowledgeDocumentId: text("knowledgeDocumentId")
    .notNull()
    .references(() => knowledgeDocuments.id, { onDelete: "cascade" }),
  data: bytea("data").notNull(),
  createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
})

export const schema = {
  users,
  accounts,
  sessions,
  verificationTokens,
  documents,
  chatMessages,
  knowledgeDocuments,
  knowledgeChunks,
  knowledgeBlobs,
}
