-- Block in which the revocation was mined (null until confirmed; older rows are filled from the chain on read)
ALTER TABLE "certificates" ADD COLUMN "revoke_block_number" BIGINT;
