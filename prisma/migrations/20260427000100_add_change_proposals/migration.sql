-- CreateEnum
CREATE TYPE "ChangeProposalStatus" AS ENUM ('draft', 'validated', 'approved', 'applied', 'rejected');

-- CreateTable
CREATE TABLE "change_proposals" (
    "id" TEXT NOT NULL,
    "product_line_id" TEXT NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "rationale" TEXT,
    "status" "ChangeProposalStatus" NOT NULL DEFAULT 'draft',
    "validation_report" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "change_proposals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "change_proposal_files" (
    "id" TEXT NOT NULL,
    "proposal_id" TEXT NOT NULL,
    "path" VARCHAR(500) NOT NULL,
    "action" VARCHAR(20) NOT NULL,
    "content" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "change_proposal_files_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "change_proposals_product_line_id_created_at_idx" ON "change_proposals"("product_line_id", "created_at");

-- CreateIndex
CREATE INDEX "change_proposal_files_proposal_id_idx" ON "change_proposal_files"("proposal_id");

-- AddForeignKey
ALTER TABLE "change_proposals" ADD CONSTRAINT "change_proposals_product_line_id_fkey" FOREIGN KEY ("product_line_id") REFERENCES "product_lines"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "change_proposal_files" ADD CONSTRAINT "change_proposal_files_proposal_id_fkey" FOREIGN KEY ("proposal_id") REFERENCES "change_proposals"("id") ON DELETE CASCADE ON UPDATE CASCADE;

