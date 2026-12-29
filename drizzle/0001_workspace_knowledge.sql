CREATE TABLE "knowledge_blobs" (
	"storageKey" text PRIMARY KEY NOT NULL,
	"knowledgeDocumentId" text NOT NULL,
	"data" "bytea" NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "knowledge_chunks" (
	"id" text PRIMARY KEY NOT NULL,
	"knowledgeDocumentId" text NOT NULL,
	"chunkIndex" integer NOT NULL,
	"content" text NOT NULL,
	"pageNumber" integer,
	"slideNumber" integer,
	"heading" text,
	"tokenCount" integer NOT NULL,
	"embedding" jsonb,
	"embeddingModel" text,
	"searchText" text NOT NULL,
	"metadata" jsonb NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "knowledge_documents" (
	"id" text PRIMARY KEY NOT NULL,
	"userId" text NOT NULL,
	"documentId" text NOT NULL,
	"kind" varchar(16) NOT NULL,
	"fileName" text NOT NULL,
	"mimeType" text NOT NULL,
	"storageKey" text NOT NULL,
	"fileSize" integer NOT NULL,
	"sha256" varchar(64) NOT NULL,
	"status" varchar(16) NOT NULL,
	"errorMessage" text,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"updatedAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "knowledge_blobs" ADD CONSTRAINT "knowledge_blobs_knowledgeDocumentId_knowledge_documents_id_fk" FOREIGN KEY ("knowledgeDocumentId") REFERENCES "public"."knowledge_documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_chunks" ADD CONSTRAINT "knowledge_chunks_knowledgeDocumentId_knowledge_documents_id_fk" FOREIGN KEY ("knowledgeDocumentId") REFERENCES "public"."knowledge_documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_documents" ADD CONSTRAINT "knowledge_documents_userId_users_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_documents" ADD CONSTRAINT "knowledge_documents_document_owner_fk" FOREIGN KEY ("documentId","userId") REFERENCES "public"."documents"("id","userId") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "knowledge_chunks_document_index_uq" ON "knowledge_chunks" USING btree ("knowledgeDocumentId","chunkIndex");--> statement-breakpoint
CREATE INDEX "knowledge_chunks_search_idx" ON "knowledge_chunks" USING gin (to_tsvector('simple', "searchText"));--> statement-breakpoint
CREATE UNIQUE INDEX "knowledge_documents_document_sha_uq" ON "knowledge_documents" USING btree ("documentId","sha256");--> statement-breakpoint
CREATE UNIQUE INDEX "knowledge_documents_storageKey_uq" ON "knowledge_documents" USING btree ("storageKey");--> statement-breakpoint
CREATE INDEX "knowledge_documents_scope_idx" ON "knowledge_documents" USING btree ("userId","documentId");