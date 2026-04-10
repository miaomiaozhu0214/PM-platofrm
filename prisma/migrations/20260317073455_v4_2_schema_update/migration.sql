-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('admin', 'pm');

-- CreateEnum
CREATE TYPE "UserStatus" AS ENUM ('active', 'disabled');

-- CreateEnum
CREATE TYPE "DocumentStatus" AS ENUM ('waiting', 'processing', 'conflict', 'success', 'failed');

-- CreateEnum
CREATE TYPE "FeatureType" AS ENUM ('module', 'feature');

-- CreateEnum
CREATE TYPE "FeatureStatus" AS ENUM ('added', 'modified', 'deleted', 'unchanged');

-- CreateEnum
CREATE TYPE "ConflictOrderStatus" AS ENUM ('pending', 'resolved');

-- CreateEnum
CREATE TYPE "AiTaskType" AS ENUM ('parse', 'compare', 'merge', 'extract');

-- CreateEnum
CREATE TYPE "AiTaskStatus" AS ENUM ('pending', 'running', 'success', 'failed', 'retrying');

-- CreateTable
CREATE TABLE "users" (
    "id" TEXT NOT NULL,
    "username" VARCHAR(100) NOT NULL,
    "password_hash" TEXT NOT NULL,
    "role" "UserRole" NOT NULL DEFAULT 'pm',
    "status" "UserStatus" NOT NULL DEFAULT 'active',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_lines" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "owners" TEXT[],
    "description" TEXT,
    "currentMergedContent" TEXT,
    "version" INTEGER NOT NULL DEFAULT 0,
    "is_processing" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "product_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_product_lines" (
    "user_id" TEXT NOT NULL,
    "product_line_id" TEXT NOT NULL,

    CONSTRAINT "user_product_lines_pkey" PRIMARY KEY ("user_id","product_line_id")
);

-- CreateTable
CREATE TABLE "documents" (
    "id" TEXT NOT NULL,
    "product_line_id" TEXT NOT NULL,
    "project_name" VARCHAR(200) NOT NULL,
    "jira_numbers" TEXT[],
    "file_name" TEXT NOT NULL,
    "file_url" TEXT NOT NULL,
    "file_id" TEXT,
    "file_type" TEXT NOT NULL,
    "file_size" INTEGER NOT NULL,
    "status" "DocumentStatus" NOT NULL DEFAULT 'waiting',
    "summary" VARCHAR(500),
    "parsed_content" TEXT,
    "error_message" TEXT,
    "retry_count" INTEGER NOT NULL DEFAULT 0,
    "queue_position" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "features" (
    "id" TEXT NOT NULL,
    "product_line_id" TEXT NOT NULL,
    "parent_id" TEXT,
    "name" VARCHAR(200) NOT NULL,
    "description" TEXT,
    "type" "FeatureType" NOT NULL DEFAULT 'feature',
    "status" "FeatureStatus" NOT NULL DEFAULT 'added',
    "order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "features_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "feature_histories" (
    "id" TEXT NOT NULL,
    "feature_id" TEXT NOT NULL,
    "doc_id" TEXT NOT NULL,
    "doc_name" TEXT NOT NULL,
    "type" "FeatureStatus" NOT NULL,
    "description" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "feature_histories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "conflict_orders" (
    "id" TEXT NOT NULL,
    "doc_id" TEXT NOT NULL,
    "product_line_id" TEXT NOT NULL,
    "status" "ConflictOrderStatus" NOT NULL DEFAULT 'pending',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMP(3),

    CONSTRAINT "conflict_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "conflict_items" (
    "id" TEXT NOT NULL,
    "conflict_id" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "original_text" TEXT NOT NULL,
    "target_text" TEXT NOT NULL,
    "resolved" BOOLEAN NOT NULL DEFAULT false,
    "resolution_text" TEXT,

    CONSTRAINT "conflict_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_tasks" (
    "id" TEXT NOT NULL,
    "doc_id" TEXT NOT NULL,
    "type" "AiTaskType" NOT NULL,
    "status" "AiTaskStatus" NOT NULL DEFAULT 'pending',
    "attempt" INTEGER NOT NULL DEFAULT 1,
    "max_attempts" INTEGER NOT NULL DEFAULT 3,
    "result" TEXT,
    "error" TEXT,
    "error_history" TEXT,
    "resume_context" TEXT,
    "started_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_username_key" ON "users"("username");

-- CreateIndex
CREATE UNIQUE INDEX "product_lines_name_key" ON "product_lines"("name");

-- CreateIndex
CREATE UNIQUE INDEX "conflict_orders_doc_id_key" ON "conflict_orders"("doc_id");

-- AddForeignKey
ALTER TABLE "user_product_lines" ADD CONSTRAINT "user_product_lines_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_product_lines" ADD CONSTRAINT "user_product_lines_product_line_id_fkey" FOREIGN KEY ("product_line_id") REFERENCES "product_lines"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_product_line_id_fkey" FOREIGN KEY ("product_line_id") REFERENCES "product_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "features" ADD CONSTRAINT "features_product_line_id_fkey" FOREIGN KEY ("product_line_id") REFERENCES "product_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "features" ADD CONSTRAINT "features_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "features"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "feature_histories" ADD CONSTRAINT "feature_histories_feature_id_fkey" FOREIGN KEY ("feature_id") REFERENCES "features"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conflict_orders" ADD CONSTRAINT "conflict_orders_doc_id_fkey" FOREIGN KEY ("doc_id") REFERENCES "documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conflict_orders" ADD CONSTRAINT "conflict_orders_product_line_id_fkey" FOREIGN KEY ("product_line_id") REFERENCES "product_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conflict_items" ADD CONSTRAINT "conflict_items_conflict_id_fkey" FOREIGN KEY ("conflict_id") REFERENCES "conflict_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_tasks" ADD CONSTRAINT "ai_tasks_doc_id_fkey" FOREIGN KEY ("doc_id") REFERENCES "documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
