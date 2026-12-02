-- W17: certificate designer. Additive only; existing templates and certificates are untouched.
ALTER TYPE "TemplateLayout" ADD VALUE IF NOT EXISTS 'CUSTOM';

ALTER TABLE "templates"
  ADD COLUMN "design" JSONB,
  ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;

-- The template as it was when the certificate was created (later edits never change it)
ALTER TABLE "certificates" ADD COLUMN "template_snapshot" JSONB;

-- Uploaded design images: PNG/JPEG bytes, immutable once stored
CREATE TABLE "template_assets" (
  "id" UUID NOT NULL,
  "institution_id" UUID NOT NULL,
  "mime_type" VARCHAR(20) NOT NULL,
  "content" BYTEA NOT NULL,
  "size_bytes" INTEGER NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "template_assets_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "template_assets_institution_id_fkey" FOREIGN KEY ("institution_id")
    REFERENCES "institutions"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "template_assets_mime_check" CHECK ("mime_type" IN ('image/png', 'image/jpeg')),
  CONSTRAINT "template_assets_size_check" CHECK ("size_bytes" > 0 AND "size_bytes" <= 307200)
);
CREATE INDEX "template_assets_institution_id_idx" ON "template_assets"("institution_id");
