ALTER TYPE "DocumentStatus" ADD VALUE IF NOT EXISTS 'preprocessing';
ALTER TYPE "DocumentStatus" ADD VALUE IF NOT EXISTS 'waiting_ai';
ALTER TABLE "documents" ADD COLUMN IF NOT EXISTS "preprocessed_markdown" TEXT;
ALTER TABLE "documents" ADD COLUMN IF NOT EXISTS "preprocess_status" TEXT;
ALTER TABLE "documents" ADD COLUMN IF NOT EXISTS "preprocess_error" TEXT;
