BEGIN;
DO $$
DECLARE code text; selected_permission_id integer;
BEGIN
  -- Fresh installations seed the current catalog after all migrations.
  IF NOT EXISTS (SELECT 1 FROM roles) THEN RETURN; END IF;
  FOREACH code IN ARRAY ARRAY['system.ldap.read','system.ldap.manage'] LOOP
    SELECT permission_id INTO selected_permission_id FROM permission_operations WHERE operation=code;
    IF NOT FOUND THEN
      INSERT INTO permissions(name) VALUES ('Operation: '||code) RETURNING id INTO selected_permission_id;
      INSERT INTO permission_operations(operation,permission_id) VALUES (code,selected_permission_id);
    END IF;
    INSERT INTO role_permissions(role_id,permission_id,scope_type)
      SELECT role.id,selected_permission_id,'global' FROM roles role
      JOIN permissions permission ON permission.id=selected_permission_id AND permission.deleted_at IS NULL
      JOIN permission_operations operation ON operation.permission_id=permission.id AND operation.deleted_at IS NULL
      WHERE role.default_key='system_administrator' AND role.deleted_at IS NULL
      ON CONFLICT (role_id,permission_id) DO NOTHING;
  END LOOP;
END;
$$;
COMMIT;
