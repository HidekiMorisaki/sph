BEGIN;

ALTER TABLE ldap_credential_operations
  ADD COLUMN actor_employee_id INTEGER,
  ADD COLUMN previous_provider VARCHAR(16),
  ADD CONSTRAINT ldap_credential_actor_fk FOREIGN KEY (actor_employee_id) REFERENCES employees(id) ON DELETE RESTRICT,
  ADD CONSTRAINT ldap_credential_previous_provider CHECK (previous_provider IS NULL OR previous_provider IN ('legacy','ldap'));

-- Legacy callers cannot race a migration by replacing the old password while
-- an external LDAP operation is unfinished. Finalization marks the operation
-- completed in the same transaction before switching the owning Employee.
CREATE FUNCTION sph_ldap_credential_transition_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.password_hash IS DISTINCT FROM OLD.password_hash OR NEW.credential_provider IS DISTINCT FROM OLD.credential_provider)
    AND EXISTS (SELECT 1 FROM ldap_identities identity
      JOIN ldap_credential_operations operation ON operation.identity_id = identity.id
      WHERE identity.employee_id = NEW.id AND operation.deleted_at IS NULL
        AND operation.state IN ('prepared','applied','needs_input')) THEN
    RAISE EXCEPTION 'A common credential operation is unfinished' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER ldap_credential_transition_guard BEFORE UPDATE ON employees
  FOR EACH ROW EXECUTE FUNCTION sph_ldap_credential_transition_guard();

COMMIT;
