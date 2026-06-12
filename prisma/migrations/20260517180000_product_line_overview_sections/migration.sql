-- CreateEnum
CREATE TYPE "ProductLineOverviewGroup" AS ENUM ('project_overview', 'glossary', 'business_flow');

-- CreateTable
CREATE TABLE "product_line_overview_sections" (
    "id" TEXT NOT NULL,
    "product_line_id" TEXT NOT NULL,
    "group" "ProductLineOverviewGroup" NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "content" TEXT NOT NULL,
    "order" INTEGER NOT NULL DEFAULT 0,
    "source_feature_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "product_line_overview_sections_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "product_line_overview_sections_product_line_id_group_order_idx" ON "product_line_overview_sections"("product_line_id", "group", "order");

-- AddForeignKey
ALTER TABLE "product_line_overview_sections" ADD CONSTRAINT "product_line_overview_sections_product_line_id_fkey" FOREIGN KEY ("product_line_id") REFERENCES "product_lines"("id") ON DELETE CASCADE ON UPDATE CASCADE;
