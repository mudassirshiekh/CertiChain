-- Students have personal accounts: no institution, no team or admin rights.
ALTER TABLE "users" DROP CONSTRAINT "users_institution_role_check";
ALTER TABLE "users" ADD CONSTRAINT "users_institution_role_check" CHECK (
  ("role" IN ('PLATFORM_ADMIN', 'STUDENT') AND "institution_id" IS NULL) OR
  ("role" NOT IN ('PLATFORM_ADMIN', 'STUDENT') AND "institution_id" IS NOT NULL)
);
-- Team invitations can never create platform admins or students.
ALTER TABLE "invitations" DROP CONSTRAINT "invitations_role_check";
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_role_check" CHECK ("role" NOT IN ('PLATFORM_ADMIN', 'STUDENT'));

-- A recipient record is owned by at most one student, who owns at most one record per institution.
ALTER TABLE "recipients" ADD COLUMN "user_id" UUID, ADD COLUMN "claimed_at" TIMESTAMP(3);
ALTER TABLE "recipients" ADD CONSTRAINT "recipients_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE UNIQUE INDEX "recipients_institution_user_key" ON "recipients"("institution_id", "user_id") WHERE "user_id" IS NOT NULL;
CREATE INDEX "recipients_user_id_idx" ON "recipients"("user_id");

CREATE TABLE "claim_invitations" (
    "id" UUID NOT NULL,
    "institution_id" UUID NOT NULL,
    "recipient_id" UUID NOT NULL,
    "token_hash" CHAR(64) NOT NULL,
    "recipient_email" VARCHAR(254) NOT NULL,
    "created_by_id" UUID NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "used_at" TIMESTAMP(3),
    "used_by_id" UUID,
    "invalidated_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "claim_invitations_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "claim_invitations_token_hash_key" ON "claim_invitations"("token_hash");
CREATE INDEX "claim_invitations_recipient_id_created_at_idx" ON "claim_invitations"("recipient_id", "created_at");
CREATE INDEX "claim_invitations_institution_id_created_at_idx" ON "claim_invitations"("institution_id", "created_at");
ALTER TABLE "claim_invitations" ADD CONSTRAINT "claim_invitations_recipient_id_fkey" FOREIGN KEY ("recipient_id") REFERENCES "recipients"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "claim_invitations" ADD CONSTRAINT "claim_invitations_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "claim_invitations" ADD CONSTRAINT "claim_invitations_used_by_id_fkey" FOREIGN KEY ("used_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
