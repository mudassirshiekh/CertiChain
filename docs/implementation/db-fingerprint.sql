-- Read-only summary of a CertiChain database. Run it on the source and on the restored copy and
-- compare the two outputs. It prints counts and checksums only, never any record contents.
\pset footer off
\pset tuples_only on
\pset format unaligned
SET default_transaction_read_only = on;

SELECT item || ' = ' || value
FROM (
  SELECT 'count institutions' AS item, count(*)::text AS value FROM institutions
  UNION ALL SELECT 'count users', count(*)::text FROM users
  UNION ALL SELECT 'count recipients', count(*)::text FROM recipients
  UNION ALL SELECT 'count certificates', count(*)::text FROM certificates
  UNION ALL SELECT 'count certificate_files', count(*)::text FROM certificate_files
  UNION ALL SELECT 'count templates', count(*)::text FROM templates
  UNION ALL SELECT 'count template_assets', count(*)::text FROM template_assets
  UNION ALL SELECT 'count blockchain_jobs', count(*)::text FROM blockchain_jobs
  UNION ALL SELECT 'count wallet_permissions', count(*)::text FROM wallet_permissions
  UNION ALL SELECT 'count audit_logs', count(*)::text FROM audit_logs
  UNION ALL SELECT 'migrations applied', count(*)::text
    FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
  UNION ALL SELECT 'checksum certificates', coalesce(md5(string_agg(
      concat_ws('|', code, institution_id, data_hash, file_hash, tx_hash, status, salt),
      ',' ORDER BY code COLLATE "C")), 'none')
    FROM certificates
  UNION ALL SELECT 'checksum pdf files', coalesce(md5(string_agg(
      certificate_id::text || ':' || md5(content), ',' ORDER BY certificate_id)), 'none')
    FROM certificate_files
  UNION ALL SELECT 'checksum institutions', coalesce(md5(string_agg(
      concat_ws('|', id, name, status, is_demo, registry_target, onchain_issuer_id),
      ',' ORDER BY id)), 'none')
    FROM institutions
) AS summary
ORDER BY item COLLATE "C";
