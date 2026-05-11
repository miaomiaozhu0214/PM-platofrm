ALTER TABLE "product_lines"
ADD COLUMN IF NOT EXISTS "platforms" "ProductLinePlatform"[] NOT NULL DEFAULT ARRAY['yunlian_front']::"ProductLinePlatform"[];

UPDATE "product_lines"
SET "platforms" = ARRAY["platform"]::"ProductLinePlatform"[]
WHERE "platform" IS NOT NULL
  AND (
    "platforms" IS NULL
    OR cardinality("platforms") = 0
    OR "platforms" = ARRAY['yunlian_front']::"ProductLinePlatform"[]
  );
