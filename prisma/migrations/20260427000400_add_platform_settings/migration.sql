-- 平台参数配置（管理员可配置）

CREATE TABLE IF NOT EXISTS "platform_settings" (
  "key" VARCHAR(200) NOT NULL,
  "value" TEXT NOT NULL,
  "is_secret" BOOLEAN NOT NULL DEFAULT false,
  "updated_by" TEXT,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "platform_settings_pkey" PRIMARY KEY ("key")
);

CREATE INDEX IF NOT EXISTS "platform_settings_is_secret_idx" ON "platform_settings"("is_secret");

