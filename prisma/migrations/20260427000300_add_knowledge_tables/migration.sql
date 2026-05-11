-- 知识库相关表（用于基线构建/检索）

-- CreateEnum
DO $$ BEGIN
  CREATE TYPE "KnowledgeChunkSource" AS ENUM ('document_step4', 'manual_conflict_resolution');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

-- CreateTable
CREATE TABLE IF NOT EXISTS "knowledge_chunks" (
  "id" TEXT NOT NULL,
  "product_line_id" TEXT NOT NULL,
  "doc_id" TEXT NOT NULL,
  "logical_chunk_key" TEXT NOT NULL,
  "title" VARCHAR(500) NOT NULL,
  "content" TEXT NOT NULL,
  "source" "KnowledgeChunkSource" NOT NULL,
  "version" INTEGER NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "knowledge_chunks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "knowledge_chunk_images" (
  "id" TEXT NOT NULL,
  "chunk_id" TEXT NOT NULL,
  "image_url" TEXT NOT NULL,
  "image_path" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "knowledge_chunk_images_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "current_knowledge_states" (
  "id" TEXT NOT NULL,
  "product_line_id" TEXT NOT NULL,
  "logical_chunk_key" TEXT NOT NULL,
  "chunk_id" TEXT NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "current_knowledge_states_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "knowledge_facts" (
  "id" TEXT NOT NULL,
  "product_line_id" TEXT NOT NULL,
  "doc_id" TEXT NOT NULL,
  "chunk_id" TEXT,
  "fact_key" TEXT NOT NULL,
  "subject" TEXT NOT NULL,
  "predicate" TEXT NOT NULL,
  "object" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "knowledge_facts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "knowledge_chunks_product_line_id_logical_chunk_key_version_idx"
  ON "knowledge_chunks"("product_line_id", "logical_chunk_key", "version");
CREATE INDEX IF NOT EXISTS "knowledge_chunks_doc_id_idx" ON "knowledge_chunks"("doc_id");

CREATE INDEX IF NOT EXISTS "knowledge_chunk_images_chunk_id_idx" ON "knowledge_chunk_images"("chunk_id");

CREATE UNIQUE INDEX IF NOT EXISTS "current_knowledge_states_product_line_id_logical_chunk_key_key"
  ON "current_knowledge_states"("product_line_id", "logical_chunk_key");
CREATE INDEX IF NOT EXISTS "current_knowledge_states_product_line_id_idx" ON "current_knowledge_states"("product_line_id");

CREATE INDEX IF NOT EXISTS "knowledge_facts_product_line_id_fact_key_idx" ON "knowledge_facts"("product_line_id", "fact_key");
CREATE INDEX IF NOT EXISTS "knowledge_facts_doc_id_idx" ON "knowledge_facts"("doc_id");

-- AddForeignKey
ALTER TABLE "knowledge_chunks"
  ADD CONSTRAINT "knowledge_chunks_product_line_id_fkey"
  FOREIGN KEY ("product_line_id") REFERENCES "product_lines"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "knowledge_chunks"
  ADD CONSTRAINT "knowledge_chunks_doc_id_fkey"
  FOREIGN KEY ("doc_id") REFERENCES "documents"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "knowledge_chunk_images"
  ADD CONSTRAINT "knowledge_chunk_images_chunk_id_fkey"
  FOREIGN KEY ("chunk_id") REFERENCES "knowledge_chunks"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "current_knowledge_states"
  ADD CONSTRAINT "current_knowledge_states_product_line_id_fkey"
  FOREIGN KEY ("product_line_id") REFERENCES "product_lines"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "current_knowledge_states"
  ADD CONSTRAINT "current_knowledge_states_chunk_id_fkey"
  FOREIGN KEY ("chunk_id") REFERENCES "knowledge_chunks"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "knowledge_facts"
  ADD CONSTRAINT "knowledge_facts_product_line_id_fkey"
  FOREIGN KEY ("product_line_id") REFERENCES "product_lines"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "knowledge_facts"
  ADD CONSTRAINT "knowledge_facts_doc_id_fkey"
  FOREIGN KEY ("doc_id") REFERENCES "documents"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "knowledge_facts"
  ADD CONSTRAINT "knowledge_facts_chunk_id_fkey"
  FOREIGN KEY ("chunk_id") REFERENCES "knowledge_chunks"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

