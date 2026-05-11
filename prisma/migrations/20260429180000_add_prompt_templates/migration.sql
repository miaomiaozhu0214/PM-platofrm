CREATE TABLE IF NOT EXISTS "prompt_templates" (
  "key" VARCHAR(200) NOT NULL,
  "name" VARCHAR(200) NOT NULL,
  "category" VARCHAR(80) NOT NULL,
  "description" TEXT,
  "content" TEXT NOT NULL,
  "default_content" TEXT NOT NULL,
  "variables" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "version" INTEGER NOT NULL DEFAULT 1,
  "updated_by" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "prompt_templates_pkey" PRIMARY KEY ("key")
);

CREATE INDEX IF NOT EXISTS "prompt_templates_category_idx" ON "prompt_templates"("category");
CREATE INDEX IF NOT EXISTS "prompt_templates_enabled_idx" ON "prompt_templates"("enabled");
