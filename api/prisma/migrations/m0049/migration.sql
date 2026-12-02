BEGIN;

ALTER TABLE employees ADD COLUMN credential_provider VARCHAR(16) NOT NULL DEFAULT 'legacy';
ALTER TABLE employees DROP CONSTRAINT employees_active_account_credentials_check;
ALTER TABLE employees ADD CONSTRAINT employees_credential_provider_check
  CHECK (credential_provider IN ('legacy','ldap') AND (credential_provider <> 'ldap' OR password_hash IS NULL));
ALTER TABLE employees ADD CONSTRAINT employees_active_account_credentials_check
  CHECK (account_status <> 'active' OR (email IS NOT NULL
    AND (credential_provider = 'ldap' OR password_hash IS NOT NULL)));

-- CreateTable
CREATE TABLE "ldap_settings" (
    "id" SERIAL NOT NULL,
    "settings_key" TEXT NOT NULL DEFAULT 'primary',
    "public_enabled" BOOLEAN NOT NULL DEFAULT false,
    "base_dn" VARCHAR(1024) NOT NULL DEFAULT 'dc=sph,dc=local',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "search_size_limit" INTEGER NOT NULL DEFAULT 500,
    "search_time_limit_seconds" INTEGER NOT NULL DEFAULT 10,
    "connection_limit" INTEGER NOT NULL DEFAULT 100,
    "page_size_limit" INTEGER NOT NULL DEFAULT 100,
    "public_attributes" TEXT[] DEFAULT ARRAY['uid', 'cn', 'givenName', 'sn', 'mail', 'employeeNumber', 'ou', 'memberOf']::TEXT[],
    "kerberos_enabled" BOOLEAN NOT NULL DEFAULT false,
    "kerberos_realm" VARCHAR(255),
    "kerberos_service_principal" VARCHAR(512),
    "certificate_not_after" TIMESTAMPTZ(3),
    "posix_enabled" BOOLEAN NOT NULL DEFAULT false,
    "posix_uid_start" INTEGER NOT NULL DEFAULT 200000,
    "posix_gid_start" INTEGER NOT NULL DEFAULT 200000,
    "posix_home_pattern" VARCHAR(1024) NOT NULL DEFAULT '/home/{uid}',
    "posix_shell" VARCHAR(255) NOT NULL DEFAULT '/bin/sh',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "ldap_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ldap_identities" (
    "id" SERIAL NOT NULL,
    "directory_key" UUID NOT NULL DEFAULT gen_random_uuid(),
    "employee_id" INTEGER NOT NULL,
    "dn" VARCHAR(1024) NOT NULL,
    "source_version" BIGINT NOT NULL DEFAULT 1,
    "applied_version" BIGINT NOT NULL DEFAULT 0,
    "credential_version" INTEGER NOT NULL DEFAULT 0,
    "credential_state" VARCHAR(24) NOT NULL DEFAULT 'legacy',
    "uid_number" INTEGER,
    "gid_number" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "ldap_identities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ldap_service_accounts" (
    "id" SERIAL NOT NULL,
    "account_key" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" VARCHAR(128) NOT NULL,
    "description" VARCHAR(1024) NOT NULL DEFAULT '',
    "dn" VARCHAR(1024) NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "search_base_dn" VARCHAR(1024) NOT NULL,
    "public_attributes" TEXT[],
    "source_version" BIGINT NOT NULL DEFAULT 1,
    "applied_version" BIGINT NOT NULL DEFAULT 0,
    "credential_version" INTEGER NOT NULL DEFAULT 0,
    "last_used_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "ldap_service_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ldap_groups" (
    "id" SERIAL NOT NULL,
    "group_key" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" VARCHAR(128) NOT NULL,
    "description" VARCHAR(1024) NOT NULL DEFAULT '',
    "dn" VARCHAR(1024) NOT NULL,
    "gid_number" INTEGER,
    "source_version" BIGINT NOT NULL DEFAULT 1,
    "applied_version" BIGINT NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "ldap_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ldap_group_members" (
    "id" SERIAL NOT NULL,
    "group_id" INTEGER NOT NULL,
    "identity_id" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "ldap_group_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ldap_sync_events" (
    "id" SERIAL NOT NULL,
    "event_key" UUID NOT NULL DEFAULT gen_random_uuid(),
    "entity_type" VARCHAR(24) NOT NULL,
    "entity_key" VARCHAR(128) NOT NULL,
    "source_version" BIGINT NOT NULL,
    "state" VARCHAR(24) NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "available_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leased_until" TIMESTAMPTZ(3),
    "error_code" VARCHAR(64),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "ldap_sync_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ldap_credential_operations" (
    "id" SERIAL NOT NULL,
    "operation_key" UUID NOT NULL DEFAULT gen_random_uuid(),
    "identity_id" INTEGER,
    "service_account_id" INTEGER,
    "kind" VARCHAR(24) NOT NULL,
    "previous_version" INTEGER NOT NULL,
    "next_version" INTEGER NOT NULL,
    "state" VARCHAR(24) NOT NULL DEFAULT 'prepared',
    "error_code" VARCHAR(64),
    "completed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "ldap_credential_operations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ldap_settings_settings_key_key" ON "ldap_settings"("settings_key");

-- CreateIndex
CREATE UNIQUE INDEX "ldap_identities_directory_key_key" ON "ldap_identities"("directory_key");

-- CreateIndex
CREATE UNIQUE INDEX "ldap_identities_employee_id_key" ON "ldap_identities"("employee_id");

-- CreateIndex
CREATE UNIQUE INDEX "ldap_identities_dn_key" ON "ldap_identities"("dn");

-- CreateIndex
CREATE UNIQUE INDEX "ldap_identities_uid_number_key" ON "ldap_identities"("uid_number");

-- CreateIndex
CREATE UNIQUE INDEX "ldap_service_accounts_account_key_key" ON "ldap_service_accounts"("account_key");

-- CreateIndex
CREATE UNIQUE INDEX "ldap_service_accounts_name_key" ON "ldap_service_accounts"("name");

-- CreateIndex
CREATE UNIQUE INDEX "ldap_service_accounts_dn_key" ON "ldap_service_accounts"("dn");

-- CreateIndex
CREATE UNIQUE INDEX "ldap_groups_group_key_key" ON "ldap_groups"("group_key");

-- CreateIndex
CREATE UNIQUE INDEX "ldap_groups_name_key" ON "ldap_groups"("name");

-- CreateIndex
CREATE UNIQUE INDEX "ldap_groups_dn_key" ON "ldap_groups"("dn");

-- CreateIndex
CREATE UNIQUE INDEX "ldap_groups_gid_number_key" ON "ldap_groups"("gid_number");

-- CreateIndex
CREATE INDEX "ldap_group_members_identity_id_deleted_at_idx" ON "ldap_group_members"("identity_id", "deleted_at");

-- CreateIndex
CREATE UNIQUE INDEX "ldap_group_members_group_id_identity_id_key" ON "ldap_group_members"("group_id", "identity_id");

-- CreateIndex
CREATE UNIQUE INDEX "ldap_sync_events_event_key_key" ON "ldap_sync_events"("event_key");

-- CreateIndex
CREATE INDEX "ldap_sync_events_state_available_at_leased_until_idx" ON "ldap_sync_events"("state", "available_at", "leased_until");

-- CreateIndex
CREATE UNIQUE INDEX "ldap_sync_events_entity_type_entity_key_source_version_key" ON "ldap_sync_events"("entity_type", "entity_key", "source_version");

-- CreateIndex
CREATE UNIQUE INDEX "ldap_credential_operations_operation_key_key" ON "ldap_credential_operations"("operation_key");

-- CreateIndex
CREATE INDEX "ldap_credential_operations_state_updated_at_idx" ON "ldap_credential_operations"("state", "updated_at");

-- AddForeignKey
ALTER TABLE "ldap_identities" ADD CONSTRAINT "ldap_identities_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ldap_group_members" ADD CONSTRAINT "ldap_group_members_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "ldap_groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ldap_group_members" ADD CONSTRAINT "ldap_group_members_identity_id_fkey" FOREIGN KEY ("identity_id") REFERENCES "ldap_identities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ldap_credential_operations" ADD CONSTRAINT "ldap_credential_operations_identity_id_fkey" FOREIGN KEY ("identity_id") REFERENCES "ldap_identities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ldap_credential_operations" ADD CONSTRAINT "ldap_credential_operations_service_account_id_fkey" FOREIGN KEY ("service_account_id") REFERENCES "ldap_service_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE ldap_settings
  ALTER COLUMN public_attributes SET NOT NULL,
  ADD CONSTRAINT ldap_settings_singleton CHECK (settings_key = 'primary'),
  ADD CONSTRAINT ldap_settings_limits CHECK (revision > 0 AND search_size_limit BETWEEN 1 AND 1000000
    AND search_time_limit_seconds BETWEEN 1 AND 300 AND connection_limit BETWEEN 1 AND 10000
    AND page_size_limit BETWEEN 1 AND 500),
  ADD CONSTRAINT ldap_settings_posix_range CHECK (posix_uid_start BETWEEN 10000 AND 2000000000
    AND posix_gid_start BETWEEN 10000 AND 2000000000),
  ADD CONSTRAINT ldap_settings_attributes CHECK (cardinality(public_attributes) > 0
    AND array_position(public_attributes, NULL) IS NULL),
  ADD CONSTRAINT ldap_settings_kerberos CHECK (NOT kerberos_enabled OR
    (length(kerberos_realm) > 0 AND length(kerberos_service_principal) > 0
      AND kerberos_realm IS NOT NULL AND kerberos_service_principal IS NOT NULL));
ALTER TABLE ldap_identities
  ADD CONSTRAINT ldap_identity_versions CHECK (source_version > 0 AND applied_version >= 0
    AND applied_version <= source_version AND credential_version >= 0),
  ADD CONSTRAINT ldap_identity_state CHECK (credential_state IN ('legacy','pending','ready','reset_required')
    AND (credential_state <> 'ready' OR credential_version > 0)),
  ADD CONSTRAINT ldap_identity_posix CHECK ((uid_number IS NULL OR uid_number >= 10000)
    AND (gid_number IS NULL OR gid_number >= 10000));
ALTER TABLE ldap_service_accounts
  ALTER COLUMN public_attributes SET NOT NULL,
  ADD CONSTRAINT ldap_service_versions CHECK (source_version > 0 AND applied_version >= 0
    AND applied_version <= source_version AND credential_version >= 0),
  ADD CONSTRAINT ldap_service_attributes CHECK (cardinality(public_attributes) > 0
    AND array_position(public_attributes, NULL) IS NULL);
ALTER TABLE ldap_groups
  ADD CONSTRAINT ldap_group_versions CHECK (source_version > 0 AND applied_version >= 0
    AND applied_version <= source_version),
  ADD CONSTRAINT ldap_group_posix CHECK (gid_number IS NULL OR gid_number >= 10000);
ALTER TABLE ldap_sync_events
  ADD CONSTRAINT ldap_sync_entity CHECK (entity_type IN ('employee','service_account','group','settings')),
  ADD CONSTRAINT ldap_sync_state CHECK (state IN ('pending','processing','completed','failed')
    AND source_version > 0 AND attempts >= 0);
ALTER TABLE ldap_credential_operations
  ADD CONSTRAINT ldap_credential_subject CHECK ((identity_id IS NOT NULL) <> (service_account_id IS NOT NULL)),
  ADD CONSTRAINT ldap_credential_versions CHECK (previous_version >= 0 AND next_version = previous_version + 1),
  ADD CONSTRAINT ldap_credential_kind CHECK (kind IN ('migration','password_change','password_reset','activation','bootstrap','service_secret')),
  ADD CONSTRAINT ldap_credential_state CHECK (state IN ('prepared','applied','completed','failed','needs_input'));
CREATE UNIQUE INDEX ldap_credential_identity_pending_key ON ldap_credential_operations(identity_id)
  WHERE deleted_at IS NULL AND state IN ('prepared','applied','needs_input');
CREATE UNIQUE INDEX ldap_credential_service_pending_key ON ldap_credential_operations(service_account_id)
  WHERE deleted_at IS NULL AND state IN ('prepared','applied','needs_input');

-- Retain the same management timestamps for SQL, Prisma and recovery workers.
CREATE TRIGGER ldap_settings_updated BEFORE UPDATE ON ldap_settings
  FOR EACH ROW EXECUTE FUNCTION set_record_updated_at();
CREATE TRIGGER ldap_identities_updated BEFORE UPDATE ON ldap_identities
  FOR EACH ROW EXECUTE FUNCTION set_record_updated_at();
CREATE TRIGGER ldap_service_accounts_updated BEFORE UPDATE ON ldap_service_accounts
  FOR EACH ROW EXECUTE FUNCTION set_record_updated_at();
CREATE TRIGGER ldap_groups_updated BEFORE UPDATE ON ldap_groups
  FOR EACH ROW EXECUTE FUNCTION set_record_updated_at();
CREATE TRIGGER ldap_group_members_updated BEFORE UPDATE ON ldap_group_members
  FOR EACH ROW EXECUTE FUNCTION set_record_updated_at();
CREATE TRIGGER ldap_sync_events_updated BEFORE UPDATE ON ldap_sync_events
  FOR EACH ROW EXECUTE FUNCTION set_record_updated_at();
CREATE TRIGGER ldap_credential_operations_updated BEFORE UPDATE ON ldap_credential_operations
  FOR EACH ROW EXECUTE FUNCTION set_record_updated_at();

-- Projection events hold metadata only. Workers read the current owning rows.
-- Owning-field edits advance the generation even for SQL clients that do not
-- explicitly manage it. Worker acknowledgements do not enqueue another edit.
CREATE FUNCTION sph_ldap_projection_version() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  previous jsonb := to_jsonb(OLD);
  current_row jsonb := to_jsonb(NEW);
  version_column text := TG_ARGV[0];
  excluded text[] := ARRAY['updated_at','created_at',TG_ARGV[0],'applied_version',
    'credential_version','last_used_at','certificate_not_after'];
  previous_version bigint := (previous->>TG_ARGV[0])::bigint;
  next_version bigint := (current_row->>TG_ARGV[0])::bigint;
BEGIN
  IF current_row->TG_ARGV[1] IS DISTINCT FROM previous->TG_ARGV[1] THEN
    RAISE EXCEPTION 'LDAP directory identifiers are immutable' USING ERRCODE = '23514';
  END IF;
  IF next_version IS DISTINCT FROM previous_version AND next_version <> previous_version + 1 THEN
    RAISE EXCEPTION 'LDAP projection generation must advance by one' USING ERRCODE = '23514';
  END IF;
  IF next_version = previous_version AND current_row - excluded IS DISTINCT FROM previous - excluded THEN
    NEW := jsonb_populate_record(NEW,jsonb_build_object(version_column,previous_version + 1));
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER ldap_identity_generation BEFORE UPDATE ON ldap_identities
  FOR EACH ROW EXECUTE FUNCTION sph_ldap_projection_version('source_version','directory_key');
CREATE TRIGGER ldap_service_generation BEFORE UPDATE ON ldap_service_accounts
  FOR EACH ROW EXECUTE FUNCTION sph_ldap_projection_version('source_version','account_key');
CREATE TRIGGER ldap_group_generation BEFORE UPDATE ON ldap_groups
  FOR EACH ROW EXECUTE FUNCTION sph_ldap_projection_version('source_version','group_key');
CREATE TRIGGER ldap_settings_generation BEFORE UPDATE ON ldap_settings
  FOR EACH ROW EXECUTE FUNCTION sph_ldap_projection_version('revision','settings_key');

CREATE FUNCTION sph_ldap_entity_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  entity_key text;
  version bigint;
BEGIN
  entity_key := to_jsonb(NEW)->>TG_ARGV[1];
  version := (to_jsonb(NEW)->>TG_ARGV[2])::bigint;
  IF TG_OP = 'INSERT' OR (to_jsonb(OLD)->>TG_ARGV[2])::bigint IS DISTINCT FROM version THEN
    INSERT INTO ldap_sync_events(entity_type,entity_key,source_version)
      VALUES (TG_ARGV[0],entity_key,version);
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER ldap_identity_event AFTER INSERT OR UPDATE ON ldap_identities
  FOR EACH ROW EXECUTE FUNCTION sph_ldap_entity_event('employee','directory_key','source_version');
CREATE TRIGGER ldap_service_event AFTER INSERT OR UPDATE ON ldap_service_accounts
  FOR EACH ROW EXECUTE FUNCTION sph_ldap_entity_event('service_account','account_key','source_version');
CREATE TRIGGER ldap_group_event AFTER INSERT OR UPDATE ON ldap_groups
  FOR EACH ROW EXECUTE FUNCTION sph_ldap_entity_event('group','group_key','source_version');
CREATE TRIGGER ldap_settings_event AFTER INSERT OR UPDATE ON ldap_settings
  FOR EACH ROW EXECUTE FUNCTION sph_ldap_entity_event('settings','settings_key','revision');

CREATE FUNCTION sph_ldap_employee_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'employees' THEN
    UPDATE ldap_identities SET source_version = source_version + 1 WHERE employee_id = NEW.id;
  ELSE
    UPDATE ldap_identities SET source_version = source_version + 1
      WHERE employee_id = NEW.employee_id OR (TG_OP IN ('UPDATE','DELETE') AND employee_id = OLD.employee_id);
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER ldap_employee_projection AFTER UPDATE ON employees
  FOR EACH ROW EXECUTE FUNCTION sph_ldap_employee_event();
CREATE TRIGGER ldap_employee_role_projection AFTER INSERT OR UPDATE OR DELETE ON employee_roles
  FOR EACH ROW EXECUTE FUNCTION sph_ldap_employee_event();
CREATE TRIGGER ldap_employee_department_projection AFTER INSERT OR UPDATE OR DELETE ON employee_departments
  FOR EACH ROW EXECUTE FUNCTION sph_ldap_employee_event();
CREATE TRIGGER ldap_employee_team_projection AFTER INSERT OR UPDATE OR DELETE ON employee_teams
  FOR EACH ROW EXECUTE FUNCTION sph_ldap_employee_event();
CREATE TRIGGER ldap_employee_position_projection AFTER INSERT OR UPDATE OR DELETE ON employee_positions
  FOR EACH ROW EXECUTE FUNCTION sph_ldap_employee_event();

CREATE FUNCTION sph_ldap_master_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'branches' THEN
    UPDATE ldap_identities SET source_version = source_version + 1
      WHERE employee_id IN (SELECT id FROM employees WHERE branch_id = NEW.id);
  ELSIF TG_TABLE_NAME = 'roles' THEN
    UPDATE ldap_identities SET source_version = source_version + 1
      WHERE employee_id IN (SELECT employee_id FROM employee_roles WHERE role_id = NEW.id);
  ELSIF TG_TABLE_NAME = 'employment_departments' THEN
    UPDATE ldap_identities SET source_version = source_version + 1
      WHERE employee_id IN (SELECT employee_id FROM employee_departments WHERE department_id = NEW.id);
  ELSIF TG_TABLE_NAME = 'teams' THEN
    UPDATE ldap_identities SET source_version = source_version + 1
      WHERE employee_id IN (SELECT employee_id FROM employee_teams WHERE team_id = NEW.id);
  ELSIF TG_TABLE_NAME = 'employment_positions' THEN
    UPDATE ldap_identities SET source_version = source_version + 1
      WHERE employee_id IN (SELECT employee_id FROM employee_positions WHERE position_id = NEW.id);
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER ldap_branch_projection AFTER UPDATE ON branches
  FOR EACH ROW EXECUTE FUNCTION sph_ldap_master_event();
CREATE TRIGGER ldap_role_projection AFTER UPDATE ON roles
  FOR EACH ROW EXECUTE FUNCTION sph_ldap_master_event();
CREATE TRIGGER ldap_department_projection AFTER UPDATE ON employment_departments
  FOR EACH ROW EXECUTE FUNCTION sph_ldap_master_event();
CREATE TRIGGER ldap_team_projection AFTER UPDATE ON teams
  FOR EACH ROW EXECUTE FUNCTION sph_ldap_master_event();
CREATE TRIGGER ldap_position_projection AFTER UPDATE ON employment_positions
  FOR EACH ROW EXECUTE FUNCTION sph_ldap_master_event();

CREATE FUNCTION sph_ldap_group_member_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE ldap_groups SET source_version = source_version + 1
    WHERE id = NEW.group_id OR (TG_OP IN ('UPDATE','DELETE') AND id = OLD.group_id);
  RETURN NEW;
END;
$$;
CREATE TRIGGER ldap_group_member_projection AFTER INSERT OR UPDATE OR DELETE ON ldap_group_members
  FOR EACH ROW EXECUTE FUNCTION sph_ldap_group_member_event();

INSERT INTO ldap_settings(settings_key) VALUES ('primary');

CREATE TABLE ldap_machine_requests (
  id SERIAL PRIMARY KEY,
  request_key UUID NOT NULL UNIQUE,
  key_id VARCHAR(64) NOT NULL,
  expires_at TIMESTAMPTZ(3) NOT NULL,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at TIMESTAMPTZ(3)
);
CREATE INDEX ldap_machine_request_expiry ON ldap_machine_requests(expires_at,deleted_at);
CREATE TRIGGER ldap_machine_requests_updated BEFORE UPDATE ON ldap_machine_requests
  FOR EACH ROW EXECUTE FUNCTION set_record_updated_at();

-- Cross-store transition metadata is committed atomically with provider selection.
-- Deferral allows identity finalization and Employee changes in either order.
CREATE FUNCTION sph_ldap_provider_invariant() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  employee_key integer;
BEGIN
  IF TG_TABLE_NAME = 'employees' THEN employee_key := NEW.id;
  ELSIF TG_OP = 'DELETE' THEN employee_key := OLD.employee_id;
  ELSE
    employee_key := NEW.employee_id;
    IF TG_OP = 'UPDATE' AND (NEW.employee_id IS DISTINCT FROM OLD.employee_id
        OR NEW.directory_key IS DISTINCT FROM OLD.directory_key) THEN
      RAISE EXCEPTION 'LDAP identity ownership is immutable' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM employees WHERE id = employee_key AND credential_provider = 'ldap'
      AND deleted_at IS NULL)
    AND NOT EXISTS (SELECT 1 FROM ldap_identities WHERE employee_id = employee_key AND deleted_at IS NULL
      AND credential_version > 0 AND credential_state IN ('ready','reset_required')) THEN
    RAISE EXCEPTION 'LDAP credential provider requires a finalized identity' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE CONSTRAINT TRIGGER ldap_employee_provider_invariant AFTER INSERT OR UPDATE ON employees
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sph_ldap_provider_invariant();
CREATE CONSTRAINT TRIGGER ldap_identity_provider_invariant AFTER INSERT OR UPDATE OR DELETE ON ldap_identities
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sph_ldap_provider_invariant();

COMMIT;
