/*
  Warnings:

  - Added the required column `template_id` to the `issuance_batches` table without a default value. This is not possible if the table is not empty.

*/
-- AlterTable
ALTER TABLE "certificates" ADD COLUMN     "grade" VARCHAR(50);

-- AlterTable
ALTER TABLE "issuance_batches" ADD COLUMN     "invalid_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "rows" JSONB,
ADD COLUMN     "template_id" UUID NOT NULL;

-- AddForeignKey
ALTER TABLE "issuance_batches" ADD CONSTRAINT "issuance_batches_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- One live certificate per recipient + title + issue date. Revoked certificates are excluded
-- so a corrected certificate can be reissued. Guards against duplicate issuance races.
CREATE UNIQUE INDEX "certificates_no_duplicate_live"
  ON "certificates" ("institution_id", "recipient_id", lower("title"), "issue_date")
  WHERE "status" <> 'REVOKED';

-- Certificate codes always use the public CC-XXXX-XXXX-XXXX-XXXX format.
ALTER TABLE "certificates" ADD CONSTRAINT "certificates_code_format_check"
  CHECK ("code" ~ '^CC-[2-9A-HJKMNP-Z]{4}(-[2-9A-HJKMNP-Z]{4}){3}$');

-- A revoked certificate always records when, by whom and why.
ALTER TABLE "certificates" ADD CONSTRAINT "certificates_revocation_check"
  CHECK ("status" <> 'REVOKED' OR ("revoked_at" IS NOT NULL AND "revocation_reason" IS NOT NULL));
