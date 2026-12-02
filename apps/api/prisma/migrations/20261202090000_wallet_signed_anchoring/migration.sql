
-- AlterTable
ALTER TABLE "blockchain_jobs" ADD COLUMN     "institution_id" UUID,
ADD COLUMN     "signer_address" CHAR(42),
ADD COLUMN     "signing_mode" "SigningMode" NOT NULL DEFAULT 'CUSTODIAL',
ADD COLUMN     "submitted_at" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "blockchain_jobs_institution_id_status_idx" ON "blockchain_jobs"("institution_id", "status");


ALTER TABLE "blockchain_jobs" ADD CONSTRAINT "blockchain_jobs_signer_address_check" CHECK ("signer_address" IS NULL OR "signer_address" ~ '^0x[0-9a-f]{40}$');
-- A wallet job always belongs to an institution (tenant scope); custodial jobs never carry a signer
ALTER TABLE "blockchain_jobs" ADD CONSTRAINT "blockchain_jobs_wallet_check" CHECK (("signing_mode" = 'WALLET') = ("institution_id" IS NOT NULL));
