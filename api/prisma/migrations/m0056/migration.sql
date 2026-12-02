BEGIN;
CREATE INDEX ldap_service_credential_recovery_due_idx ON ldap_credential_operations(recovery_available_at,id)
  WHERE deleted_at IS NULL AND service_account_id IS NOT NULL AND state IN ('prepared','applied','needs_input');
COMMIT;
