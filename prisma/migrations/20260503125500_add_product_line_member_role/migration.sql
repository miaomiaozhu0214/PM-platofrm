CREATE TYPE "ProductLineMemberRole" AS ENUM ('owner', 'participant', 'viewer');

ALTER TABLE "user_product_lines"
ADD COLUMN "role" "ProductLineMemberRole" NOT NULL DEFAULT 'viewer';

UPDATE "user_product_lines" upl
SET "role" = 'owner'
FROM "users" u, "product_lines" pl
WHERE upl."user_id" = u."id"
  AND upl."product_line_id" = pl."id"
  AND u."username" = ANY(pl."owners");
