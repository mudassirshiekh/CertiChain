-- W18: badge emblems are stored as template_assets of kind BADGE (additive: widens the allowed kinds).
ALTER TABLE "template_assets" DROP CONSTRAINT "template_assets_kind_check";
ALTER TABLE "template_assets"
  ADD CONSTRAINT "template_assets_kind_check" CHECK ("kind" IN ('IMAGE', 'BACKGROUND', 'BADGE'));
