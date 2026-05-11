-- LLM 提示词调试日志（完整 system + user 文本，仅建议在 LLM_PROMPT_DEBUG_LOG=1 时写入）

CREATE TABLE "llm_prompt_debug_logs" (
    "id" TEXT NOT NULL,
    "actor_user_id" VARCHAR(64) NOT NULL,
    "actor_username" VARCHAR(100),
    "source" VARCHAR(120) NOT NULL,
    "trigger" VARCHAR(200) NOT NULL,
    "product_line_id" TEXT,
    "document_id" TEXT,
    "chat_session_id" TEXT,
    "model" VARCHAR(120) NOT NULL,
    "temperature" DOUBLE PRECISION,
    "request_char_count" INTEGER NOT NULL,
    "system_prompt" TEXT NOT NULL,
    "user_content" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "llm_prompt_debug_logs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "llm_prompt_debug_logs_created_at_idx" ON "llm_prompt_debug_logs"("created_at");
CREATE INDEX "llm_prompt_debug_logs_actor_user_id_created_at_idx" ON "llm_prompt_debug_logs"("actor_user_id", "created_at");
CREATE INDEX "llm_prompt_debug_logs_source_created_at_idx" ON "llm_prompt_debug_logs"("source", "created_at");
CREATE INDEX "llm_prompt_debug_logs_trigger_created_at_idx" ON "llm_prompt_debug_logs"("trigger", "created_at");
