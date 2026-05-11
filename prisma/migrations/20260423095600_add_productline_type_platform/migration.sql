-- CreateEnum
CREATE TYPE "ProductLineType" AS ENUM ('face_to_customer', 'internal');

-- CreateEnum
CREATE TYPE "ProductLinePlatform" AS ENUM ('yunlian_front', 'yunzu_front', 'middle_platform', 'yunlian_back', 'yunzu_back', 'lianxin');

-- Add columns with defaults (for existing rows)
ALTER TABLE "product_lines"
ADD COLUMN     "type" "ProductLineType" NOT NULL DEFAULT 'face_to_customer',
ADD COLUMN     "platform" "ProductLinePlatform" NOT NULL DEFAULT 'yunlian_front';

-- Backfill product line access so pm can see historical product lines too.
-- Rule: all ACTIVE users can access all non-deleted product lines.
INSERT INTO "user_product_lines" ("user_id", "product_line_id")
SELECT u."id", pl."id"
FROM "users" u
CROSS JOIN "product_lines" pl
WHERE u."status" = 'active'
  AND pl."deleted_at" IS NULL
  AND NOT EXISTS (
    SELECT 1
    FROM "user_product_lines" upl
    WHERE upl."user_id" = u."id"
      AND upl."product_line_id" = pl."id"
  );

