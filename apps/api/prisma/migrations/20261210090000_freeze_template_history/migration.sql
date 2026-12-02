-- W17.3: the built-in templates are being redesigned. Before that happens, pin every certificate that
-- has no snapshot yet to its template exactly as it is now, so no historical certificate can ever
-- re-render with a different look. Only the new template_snapshot column is written.
UPDATE "certificates" AS c
SET "template_snapshot" = jsonb_build_object(
  'layout', t."layout"::text,
  'config', t."config",
  'design', t."design",
  'templateVersion', t."version"
)
FROM "templates" AS t
WHERE c."template_id" = t."id"
  AND c."template_snapshot" IS NULL;
