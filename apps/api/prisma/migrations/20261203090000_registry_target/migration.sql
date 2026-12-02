-- Per-institution registry routing. Additive: every existing institution stays on PRODUCTION.
CREATE TYPE "RegistryTarget" AS ENUM ('PRODUCTION', 'SANDBOX');

ALTER TABLE "institutions"
  ADD COLUMN "registry_target" "RegistryTarget" NOT NULL DEFAULT 'PRODUCTION';

-- Only unverified demo institutions may use the sandbox registry
ALTER TABLE "institutions"
  ADD CONSTRAINT "institutions_sandbox_only_demo"
  CHECK ("registry_target" = 'PRODUCTION' OR "is_demo");
