-- CreateEnum
CREATE TYPE "AuthMethod" AS ENUM ('PASSWORD', 'WALLET');

-- CreateEnum
CREATE TYPE "WalletChallengePurpose" AS ENUM ('LOGIN', 'SIGNUP', 'LINK');

-- AlterTable
ALTER TABLE "users" ALTER COLUMN "password_hash" DROP NOT NULL;

-- AlterTable
ALTER TABLE "sessions" ADD COLUMN     "auth_method" "AuthMethod" NOT NULL DEFAULT 'PASSWORD',
ADD COLUMN     "authenticated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "wallet_address" CHAR(42);

-- CreateTable
CREATE TABLE "user_wallets" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "address" CHAR(42) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_used_at" TIMESTAMP(3),

    CONSTRAINT "user_wallets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wallet_challenges" (
    "id" UUID NOT NULL,
    "nonce_hash" CHAR(64) NOT NULL,
    "address" CHAR(42) NOT NULL,
    "purpose" "WalletChallengePurpose" NOT NULL,
    "chain_id" INTEGER NOT NULL,
    "user_id" UUID,
    "message" VARCHAR(2000) NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "used_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wallet_challenges_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "user_wallets_address_key" ON "user_wallets"("address");

-- CreateIndex
CREATE INDEX "user_wallets_user_id_idx" ON "user_wallets"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "wallet_challenges_nonce_hash_key" ON "wallet_challenges"("nonce_hash");

-- CreateIndex
CREATE INDEX "wallet_challenges_expires_at_idx" ON "wallet_challenges"("expires_at");

-- CreateIndex
CREATE INDEX "sessions_wallet_address_idx" ON "sessions"("wallet_address");

-- AddForeignKey
ALTER TABLE "user_wallets" ADD CONSTRAINT "user_wallets_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Existing sessions were authenticated when they were created (not at migration time), so the
-- recent-authentication (step-up) check must not treat them as fresh.
UPDATE "sessions" SET "authenticated_at" = "created_at";

-- Wallet addresses are always stored as lower-case 0x-prefixed hex.
ALTER TABLE "user_wallets" ADD CONSTRAINT "user_wallets_address_check"
  CHECK ("address" ~ '^0x[0-9a-f]{40}$');
ALTER TABLE "wallet_challenges" ADD CONSTRAINT "wallet_challenges_address_check"
  CHECK ("address" ~ '^0x[0-9a-f]{40}$');

-- A session carries a wallet address exactly when it was established with a wallet.
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_wallet_check" CHECK (
  ("auth_method" = 'WALLET' AND "wallet_address" ~ '^0x[0-9a-f]{40}$') OR
  ("auth_method" = 'PASSWORD' AND "wallet_address" IS NULL)
);

-- Only sign-up challenges are anonymous-capable; LINK challenges are always bound to a user.
ALTER TABLE "wallet_challenges" ADD CONSTRAINT "wallet_challenges_user_check" CHECK (
  ("purpose" = 'LINK') = ("user_id" IS NOT NULL)
);
