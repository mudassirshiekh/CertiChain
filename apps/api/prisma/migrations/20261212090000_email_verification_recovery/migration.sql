-- W19.1: email verification and password recovery. Additive. Existing accounts stay UNVERIFIED
-- (email_verified_at NULL): nothing is marked verified without proof of mailbox control.
ALTER TABLE "users" ADD COLUMN "email_verified_at" TIMESTAMP(3);

CREATE TYPE "UserTokenPurpose" AS ENUM ('VERIFY_EMAIL', 'RESET_PASSWORD');

CREATE TABLE "user_tokens" (
  "id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "purpose" "UserTokenPurpose" NOT NULL,
  "token_hash" CHAR(64) NOT NULL,
  "email" VARCHAR(254) NOT NULL,
  "expires_at" TIMESTAMP(3) NOT NULL,
  "used_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "user_tokens_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "user_tokens_token_hash_key" ON "user_tokens"("token_hash");
CREATE INDEX "user_tokens_user_id_purpose_created_at_idx" ON "user_tokens"("user_id", "purpose", "created_at");
ALTER TABLE "user_tokens" ADD CONSTRAINT "user_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
