-- W18: analytics fee records and off-chain skill badges. Additive only.
CREATE TYPE "BadgeStatus" AS ENUM ('ACTIVE', 'ARCHIVED');
CREATE TYPE "BadgeAwardStatus" AS ENUM ('ACTIVE', 'REVOKED');

CREATE TABLE "chain_tx_fees" (
  "id" UUID NOT NULL,
  "chain_id" INTEGER NOT NULL,
  "tx_hash" CHAR(66) NOT NULL,
  "gas_used" BIGINT NOT NULL,
  "fee_wei" BIGINT NOT NULL,
  "recorded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "chain_tx_fees_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "chain_tx_fees_chain_id_tx_hash_key" ON "chain_tx_fees"("chain_id", "tx_hash");

CREATE TABLE "badge_definitions" (
  "id" UUID NOT NULL,
  "institution_id" UUID NOT NULL,
  "name" VARCHAR(100) NOT NULL,
  "description" VARCHAR(1000) NOT NULL,
  "category" VARCHAR(40) NOT NULL,
  "criteria" VARCHAR(2000) NOT NULL,
  "style" VARCHAR(20) NOT NULL,
  "icon" VARCHAR(20) NOT NULL,
  "color" VARCHAR(7) NOT NULL,
  "image_asset_id" UUID,
  "validity_days" INTEGER,
  "status" "BadgeStatus" NOT NULL DEFAULT 'ACTIVE',
  "created_by_id" UUID NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "badge_definitions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "badge_definitions_validity_check" CHECK ("validity_days" IS NULL OR "validity_days" > 0)
);
CREATE UNIQUE INDEX "badge_definitions_institution_id_name_key" ON "badge_definitions"("institution_id", "name");

CREATE TABLE "badge_awards" (
  "id" UUID NOT NULL,
  "verify_id" VARCHAR(24) NOT NULL,
  "badge_id" UUID NOT NULL,
  "institution_id" UUID NOT NULL,
  "recipient_id" UUID NOT NULL,
  "certificate_id" UUID,
  "snapshot" JSONB NOT NULL,
  "awarded_by_id" UUID NOT NULL,
  "awarded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expires_at" TIMESTAMP(3),
  "status" "BadgeAwardStatus" NOT NULL DEFAULT 'ACTIVE',
  "revoked_at" TIMESTAMP(3),
  "revoked_by_id" UUID,
  "revocation_reason" VARCHAR(500),
  "share_consent_at" TIMESTAMP(3),
  CONSTRAINT "badge_awards_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "badge_awards_verify_id_key" ON "badge_awards"("verify_id");
CREATE UNIQUE INDEX "badge_awards_badge_id_recipient_id_key" ON "badge_awards"("badge_id", "recipient_id");
CREATE INDEX "badge_awards_institution_id_awarded_at_idx" ON "badge_awards"("institution_id", "awarded_at");
CREATE INDEX "badge_awards_recipient_id_idx" ON "badge_awards"("recipient_id");

ALTER TABLE "badge_definitions" ADD CONSTRAINT "badge_definitions_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "institutions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "badge_awards" ADD CONSTRAINT "badge_awards_badge_id_fkey" FOREIGN KEY ("badge_id") REFERENCES "badge_definitions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "badge_awards" ADD CONSTRAINT "badge_awards_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "institutions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "badge_awards" ADD CONSTRAINT "badge_awards_recipient_id_fkey" FOREIGN KEY ("recipient_id") REFERENCES "recipients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "badge_awards" ADD CONSTRAINT "badge_awards_certificate_id_fkey" FOREIGN KEY ("certificate_id") REFERENCES "certificates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
