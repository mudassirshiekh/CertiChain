-- Wallet-signing institutions: a job waits here until a permitted wallet signs the prepared transaction
ALTER TYPE "BlockchainJobStatus" ADD VALUE IF NOT EXISTS 'AWAITING_SIGNATURE';
