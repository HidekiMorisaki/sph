BEGIN;

CREATE TABLE personal_api_keys (
  id SERIAL PRIMARY KEY,
  public_id VARCHAR(22) NOT NULL UNIQUE,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  name VARCHAR(120) NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  digest BYTEA NOT NULL CHECK (octet_length(digest) = 32),
  resources TEXT[] NOT NULL CHECK (
    cardinality(resources) BETWEEN 1 AND 5 AND array_position(resources, NULL) IS NULL
    AND resources <@ ARRAY['employees','it-assets','books','projects','tickets']::text[]
  ),
  hourly_limit INTEGER NOT NULL CHECK (hourly_limit BETWEEN 1 AND 10000),
  expires_at TIMESTAMPTZ(3) NOT NULL,
  last_used_at TIMESTAMPTZ(3),
  revoked_at TIMESTAMPTZ(3),
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at TIMESTAMPTZ(3),
  CHECK (expires_at > created_at AND expires_at <= created_at + INTERVAL '2160 hours')
);
CREATE INDEX personal_api_keys_employee_id_created_at_id_idx ON personal_api_keys(employee_id, created_at, id);

CREATE TABLE api_key_request_windows (
  id SERIAL PRIMARY KEY,
  bucket VARCHAR(64) NOT NULL UNIQUE,
  window_start TIMESTAMPTZ(3) NOT NULL,
  count INTEGER NOT NULL CHECK (count > 0),
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at TIMESTAMPTZ(3)
);
CREATE INDEX api_key_request_windows_window_start_idx ON api_key_request_windows(window_start);

CREATE TABLE api_key_settings (
  id SERIAL PRIMARY KEY,
  key TEXT NOT NULL DEFAULT 'main' UNIQUE CHECK (key = 'main'),
  internal_http_origin TEXT,
  gateway_fingerprint VARCHAR(64),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at TIMESTAMPTZ(3),
  CHECK ((internal_http_origin IS NULL AND gateway_fingerprint IS NULL)
    OR (internal_http_origin IS NOT NULL AND gateway_fingerprint IS NOT NULL))
);
INSERT INTO api_key_settings DEFAULT VALUES;

DO $$
DECLARE selected_permission_id integer; code text;
BEGIN
  -- Fresh installations seed the current catalog after migrations.
  IF NOT EXISTS (SELECT 1 FROM roles) THEN RETURN; END IF;
  FOREACH code IN ARRAY ARRAY['system.api_keys.revoke', 'system.api_keys.settings.read', 'system.api_keys.settings.update'] LOOP
    INSERT INTO permissions(name) VALUES ('Operation: ' || code) RETURNING id INTO selected_permission_id;
    INSERT INTO permission_operations(operation, permission_id) VALUES (code, selected_permission_id);
    INSERT INTO role_permissions(role_id, permission_id, scope_type)
      SELECT id, selected_permission_id, 'global'
      FROM roles WHERE default_key = 'system_administrator' AND deleted_at IS NULL;
  END LOOP;
END;
$$;

COMMIT;
