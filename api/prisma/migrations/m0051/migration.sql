BEGIN;
ALTER TABLE ldap_sync_events ADD COLUMN lease_key UUID;
-- A pre-upgrade lease has no owner token. Requeue it for version-checked replay.
UPDATE ldap_sync_events SET state='pending',leased_until=NULL WHERE state='processing';
ALTER TABLE ldap_sync_events ADD CONSTRAINT ldap_sync_lease_state
  CHECK (state<>'processing' OR (lease_key IS NOT NULL AND leased_until IS NOT NULL));

CREATE FUNCTION sph_ldap_identity_group_projection() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.dn IS DISTINCT FROM OLD.dn OR NEW.credential_state IS DISTINCT FROM OLD.credential_state
      OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at OR (OLD.applied_version=0 AND NEW.applied_version>0) THEN
    UPDATE ldap_groups SET source_version=source_version+1 WHERE id IN
      (SELECT group_id FROM ldap_group_members WHERE identity_id=NEW.id AND deleted_at IS NULL);
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER ldap_identity_group_projection AFTER UPDATE ON ldap_identities
  FOR EACH ROW EXECUTE FUNCTION sph_ldap_identity_group_projection();
COMMIT;
