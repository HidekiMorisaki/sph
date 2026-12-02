BEGIN;

ALTER TABLE ldap_credential_operations
  ADD COLUMN recovery_available_at timestamptz(3) NOT NULL DEFAULT (clock_timestamp() + interval '30 seconds'),
  ADD COLUMN recovery_attempts integer NOT NULL DEFAULT 0,
  ADD CONSTRAINT ldap_credential_recovery_attempts CHECK (recovery_attempts >= 0);
CREATE INDEX ldap_credential_recovery_due_idx ON ldap_credential_operations(recovery_available_at,id)
  WHERE deleted_at IS NULL AND identity_id IS NOT NULL AND state IN ('prepared','applied','needs_input');

COMMIT;
