BEGIN;

ALTER TABLE ldap_settings ADD COLUMN posix_primary_group_id integer
  REFERENCES ldap_groups(id) ON DELETE RESTRICT;
ALTER TABLE ldap_settings DROP CONSTRAINT ldap_settings_posix_range;
ALTER TABLE ldap_settings ADD CONSTRAINT ldap_settings_posix_range
  CHECK (posix_uid_start >= 10000 AND posix_gid_start >= 10000);
ALTER TABLE ldap_settings ADD CONSTRAINT ldap_settings_posix_primary
  CHECK (NOT posix_enabled OR posix_primary_group_id IS NOT NULL);
ALTER TABLE ldap_groups ADD COLUMN posix_directory_key uuid NOT NULL DEFAULT gen_random_uuid();
CREATE UNIQUE INDEX ldap_groups_posix_directory_key_key ON ldap_groups(posix_directory_key);

CREATE TABLE ldap_posix_counters (
  id serial PRIMARY KEY,
  number_kind varchar(3) NOT NULL UNIQUE CHECK (number_kind IN ('uid','gid')),
  next_value bigint NOT NULL CHECK (next_value BETWEEN 10000 AND 2147483648),
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at timestamptz(3)
);
INSERT INTO ldap_posix_counters(number_kind,next_value) VALUES ('uid',10000),('gid',10000);
CREATE TRIGGER ldap_posix_counters_updated BEFORE UPDATE ON ldap_posix_counters
  FOR EACH ROW EXECUTE FUNCTION set_record_updated_at();

CREATE FUNCTION sph_ldap_posix_identifier_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME='ldap_identities' THEN
    IF OLD.uid_number IS NOT NULL AND NEW.uid_number IS DISTINCT FROM OLD.uid_number THEN
      RAISE EXCEPTION 'Reserved POSIX identifiers are immutable' USING ERRCODE='23514';
    END IF;
  ELSIF TG_TABLE_NAME='ldap_groups' THEN
    IF OLD.gid_number IS NOT NULL AND NEW.gid_number IS DISTINCT FROM OLD.gid_number
      OR NEW.posix_directory_key IS DISTINCT FROM OLD.posix_directory_key THEN
      RAISE EXCEPTION 'Reserved POSIX identifiers are immutable' USING ERRCODE='23514';
    END IF;
  ELSE
    IF NEW.number_kind IS DISTINCT FROM OLD.number_kind OR NEW.next_value<OLD.next_value
      OR NEW.deleted_at IS NOT NULL THEN
      RAISE EXCEPTION 'POSIX allocation high water marks must be retained' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER ldap_identity_posix_identifier BEFORE UPDATE ON ldap_identities
  FOR EACH ROW EXECUTE FUNCTION sph_ldap_posix_identifier_guard();
CREATE TRIGGER ldap_group_posix_identifier BEFORE UPDATE ON ldap_groups
  FOR EACH ROW EXECUTE FUNCTION sph_ldap_posix_identifier_guard();
CREATE TRIGGER ldap_posix_counter_identifier BEFORE UPDATE ON ldap_posix_counters
  FOR EACH ROW EXECUTE FUNCTION sph_ldap_posix_identifier_guard();

CREATE FUNCTION sph_ldap_posix_counter_delete_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'POSIX allocation high water marks must be retained' USING ERRCODE='23514';
END;
$$;
CREATE TRIGGER ldap_posix_counter_delete BEFORE DELETE ON ldap_posix_counters
  FOR EACH ROW EXECUTE FUNCTION sph_ldap_posix_counter_delete_guard();

CREATE FUNCTION sph_ldap_posix_name(value text) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT value IS NOT NULL AND value NOT IN ('.','..') AND value COLLATE "C" ~ '^[!-~]+$'
    AND value !~ '[:/\\]';
$$;

CREATE FUNCTION sph_ldap_posix_owner_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' THEN
    IF TG_TABLE_NAME='employees' THEN
      IF ROW(NEW.username,NEW.employee_code,NEW.deleted_at) IS NOT DISTINCT FROM ROW(OLD.username,OLD.employee_code,OLD.deleted_at) THEN
        RETURN NEW;
      END IF;
    ELSIF ROW(NEW.name,NEW.deleted_at) IS NOT DISTINCT FROM ROW(OLD.name,OLD.deleted_at) THEN
      RETURN NEW;
    END IF;
  END IF;
  -- Serialize owner edits with enable/primary-group changes. A concurrent edit
  -- must validate against the configuration that will actually be committed.
  PERFORM id FROM ldap_settings WHERE settings_key='primary' FOR SHARE;
  IF TG_TABLE_NAME='employees' THEN
    IF NEW.deleted_at IS NULL
      AND EXISTS (SELECT 1 FROM ldap_settings WHERE settings_key='primary' AND deleted_at IS NULL AND posix_enabled)
      AND NOT sph_ldap_posix_name(COALESCE(NEW.username,NEW.employee_code)) THEN
      RAISE EXCEPTION 'POSIX login names must be compatible with passwd records' USING ERRCODE='23514';
    END IF;
  ELSE
    IF NEW.deleted_at IS NOT NULL AND EXISTS (SELECT 1 FROM ldap_settings
      WHERE posix_enabled AND deleted_at IS NULL AND posix_primary_group_id=NEW.id) THEN
      RAISE EXCEPTION 'The configured POSIX primary group is still in use' USING ERRCODE='23514';
    END IF;
    IF NEW.deleted_at IS NULL AND EXISTS (SELECT 1 FROM ldap_settings WHERE settings_key='primary' AND deleted_at IS NULL AND posix_enabled)
      AND NOT sph_ldap_posix_name(NEW.name) THEN
      RAISE EXCEPTION 'POSIX group names must be compatible with group records' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER ldap_employee_posix_owner BEFORE INSERT OR UPDATE ON employees
  FOR EACH ROW EXECUTE FUNCTION sph_ldap_posix_owner_guard();
CREATE TRIGGER ldap_group_posix_owner BEFORE INSERT OR UPDATE ON ldap_groups
  FOR EACH ROW EXECUTE FUNCTION sph_ldap_posix_owner_guard();

CREATE FUNCTION sph_ldap_posix_settings_projection() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.posix_enabled OR OLD.posix_enabled) AND ROW(NEW.posix_enabled,NEW.posix_primary_group_id,NEW.posix_home_pattern,NEW.posix_shell)
    IS DISTINCT FROM ROW(OLD.posix_enabled,OLD.posix_primary_group_id,OLD.posix_home_pattern,OLD.posix_shell) THEN
    UPDATE ldap_identities SET source_version=source_version+1;
    UPDATE ldap_groups SET source_version=source_version+1;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER ldap_settings_posix_projection AFTER UPDATE ON ldap_settings
  FOR EACH ROW EXECUTE FUNCTION sph_ldap_posix_settings_projection();

CREATE OR REPLACE FUNCTION sph_ldap_identity_group_projection() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.dn IS DISTINCT FROM OLD.dn OR NEW.credential_state IS DISTINCT FROM OLD.credential_state
    OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at OR NEW.source_version IS DISTINCT FROM OLD.source_version
    OR NEW.applied_version IS DISTINCT FROM OLD.applied_version THEN
    UPDATE ldap_groups SET source_version=source_version+1 WHERE id IN
      (SELECT group_id FROM ldap_group_members WHERE identity_id=NEW.id AND deleted_at IS NULL);
  END IF;
  RETURN NEW;
END;
$$;

-- The caller commits these reservations before publishing an LDAP projection.
-- Retained owners and high water marks prevent reuse after disable or deletion.
CREATE FUNCTION sph_ldap_reserve_posix_number(kind text,range_start integer) RETURNS integer
  LANGUAGE plpgsql AS $$
DECLARE
  allocation bigint;
  existing_max bigint;
BEGIN
  IF kind NOT IN ('uid','gid') OR range_start<10000 THEN
    RAISE EXCEPTION 'Invalid POSIX allocation range' USING ERRCODE='23514';
  END IF;
  SELECT next_value INTO STRICT allocation FROM ldap_posix_counters
    WHERE number_kind=kind AND deleted_at IS NULL FOR UPDATE;
  IF kind='uid' THEN
    SELECT COALESCE(max(uid_number),9999)::bigint INTO existing_max FROM ldap_identities;
  ELSE
    SELECT COALESCE(max(gid_number),9999)::bigint INTO existing_max FROM ldap_groups;
  END IF;
  allocation:=greatest(allocation,range_start::bigint,existing_max+1);
  IF allocation>2147483647 THEN
    RAISE EXCEPTION 'POSIX identifier range is exhausted' USING ERRCODE='22003';
  END IF;
  UPDATE ldap_posix_counters SET next_value=allocation+1 WHERE number_kind=kind;
  RETURN allocation::integer;
END;
$$;

COMMIT;
