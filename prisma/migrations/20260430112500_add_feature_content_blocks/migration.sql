CREATE TYPE "FeatureContentBlockType" AS ENUM ('overview', 'screenshot', 'rule', 'field', 'api');

CREATE TABLE "feature_content_blocks" (
  "id" TEXT NOT NULL,
  "feature_id" TEXT NOT NULL,
  "type" "FeatureContentBlockType" NOT NULL,
  "title" VARCHAR(200),
  "content" TEXT NOT NULL,
  "metadata" JSONB,
  "source_doc_id" TEXT,
  "order" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "feature_content_blocks_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "feature_content_blocks_feature_id_type_order_idx" ON "feature_content_blocks"("feature_id", "type", "order");

ALTER TABLE "feature_content_blocks"
ADD CONSTRAINT "feature_content_blocks_feature_id_fkey"
FOREIGN KEY ("feature_id") REFERENCES "features"("id") ON DELETE CASCADE ON UPDATE CASCADE;
