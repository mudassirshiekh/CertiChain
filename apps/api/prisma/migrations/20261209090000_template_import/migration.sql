-- W17.2: imported certificate backgrounds. Additive; existing assets become kind IMAGE.
ALTER TABLE "template_assets"
  ADD COLUMN "kind" VARCHAR(12) NOT NULL DEFAULT 'IMAGE',
  ADD COLUMN "width" INTEGER,
  ADD COLUMN "height" INTEGER;

-- Backgrounds are full-page images, so the size ceiling is higher than for small design images
ALTER TABLE "template_assets" DROP CONSTRAINT "template_assets_size_check";
ALTER TABLE "template_assets"
  ADD CONSTRAINT "template_assets_size_check" CHECK ("size_bytes" > 0 AND "size_bytes" <= 6291456),
  ADD CONSTRAINT "template_assets_kind_check" CHECK ("kind" IN ('IMAGE', 'BACKGROUND'));
