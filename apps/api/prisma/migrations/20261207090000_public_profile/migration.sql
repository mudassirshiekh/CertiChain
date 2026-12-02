-- W15: public institution profile. Additive only. Publication is an explicit opt-in (default off).
ALTER TABLE "institutions"
  ADD COLUMN "description" VARCHAR(1000),
  ADD COLUMN "public_profile_enabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "public_profile_enabled_at" TIMESTAMP(3);

-- Slugs are used in public URLs: lowercase letters, digits and single hyphens only
ALTER TABLE "institutions"
  ADD CONSTRAINT "institutions_slug_format" CHECK ("slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$') NOT VALID;
