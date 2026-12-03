-- Additive safeguard: no data, column or constraint changes. Demo classification, registry routing
-- and the on-chain issuer identity are fixed when an institution is created, and a certificate never
-- moves to another institution. Without this, a demo record could be turned into a genuine one.
-- Rollback: DROP TRIGGER institutions_identity_guard ON institutions;
--           DROP TRIGGER certificates_institution_guard ON certificates;
--           DROP FUNCTION institutions_identity_guard(); DROP FUNCTION certificates_institution_guard();

CREATE FUNCTION institutions_identity_guard() RETURNS trigger AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.is_demo IS DISTINCT FROM OLD.is_demo
     OR NEW.registry_target IS DISTINCT FROM OLD.registry_target
     OR NEW.onchain_issuer_id IS DISTINCT FROM OLD.onchain_issuer_id THEN
    RAISE EXCEPTION 'institutions: id, is_demo, registry_target and onchain_issuer_id are fixed at creation'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER institutions_identity_guard
  BEFORE UPDATE ON institutions
  FOR EACH ROW EXECUTE FUNCTION institutions_identity_guard();

CREATE FUNCTION certificates_institution_guard() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'certificates: a certificate cannot move to another institution'
    USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER certificates_institution_guard
  BEFORE UPDATE ON certificates
  FOR EACH ROW
  WHEN (OLD.institution_id IS DISTINCT FROM NEW.institution_id)
  EXECUTE FUNCTION certificates_institution_guard();
