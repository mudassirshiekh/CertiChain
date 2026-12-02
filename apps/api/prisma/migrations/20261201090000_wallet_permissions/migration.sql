-- CreateEnum
CREATE TYPE "SigningMode" AS ENUM ('CUSTODIAL', 'WALLET');

-- CreateEnum
CREATE TYPE "WalletPermissionStatus" AS ENUM ('PENDING_GRANT', 'ACTIVE', 'PENDING_REVOKE', 'REVOKED');

-- AlterTable
ALTER TABLE "institutions" ADD COLUMN     "onchain_suspended" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "signing_mode" "SigningMode" NOT NULL DEFAULT 'CUSTODIAL';

-- CreateTable
CREATE TABLE "wallet_permissions" (
    "id" UUID NOT NULL,
    "institution_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "wallet_id" UUID,
    "address" CHAR(42) NOT NULL,
    "permissions" INTEGER NOT NULL,
    "status" "WalletPermissionStatus" NOT NULL,
    "requested_by_id" UUID NOT NULL,
    "tx_hash" CHAR(66),
    "confirmed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wallet_permissions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "wallet_permissions_institution_id_status_idx" ON "wallet_permissions"("institution_id", "status");

-- CreateIndex
CREATE INDEX "wallet_permissions_status_idx" ON "wallet_permissions"("status");

-- AddForeignKey
ALTER TABLE "wallet_permissions" ADD CONSTRAINT "wallet_permissions_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "institutions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wallet_permissions" ADD CONSTRAINT "wallet_permissions_wallet_id_fkey" FOREIGN KEY ("wallet_id") REFERENCES "user_wallets"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Permissions are a bitmask of ISSUE (1) and REVOKE (2), mirroring CertiChainRegistryV2
ALTER TABLE "wallet_permissions" ADD CONSTRAINT "wallet_permissions_permissions_check" CHECK ("permissions" BETWEEN 1 AND 3);
ALTER TABLE "wallet_permissions" ADD CONSTRAINT "wallet_permissions_address_check" CHECK ("address" ~ '^0x[0-9a-f]{40}$');
ALTER TABLE "wallet_permissions" ADD CONSTRAINT "wallet_permissions_tx_hash_check" CHECK ("tx_hash" IS NULL OR "tx_hash" ~ '^0x[0-9a-f]{64}$');

-- A wallet address has at most one live (not REVOKED) permission row
CREATE UNIQUE INDEX "wallet_permissions_live_address_key" ON "wallet_permissions"("address") WHERE "status" <> 'REVOKED';
