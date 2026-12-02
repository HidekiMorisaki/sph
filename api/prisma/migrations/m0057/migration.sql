BEGIN;
CREATE TABLE initial_account_bootstraps (
  id serial PRIMARY KEY,
  bootstrap_key varchar(32) NOT NULL UNIQUE DEFAULT 'primary',
  employee_id integer NOT NULL UNIQUE REFERENCES employees(id) ON DELETE RESTRICT,
  operation_key uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  completed_at timestamptz(3),
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at timestamptz(3),
  CONSTRAINT initial_account_bootstrap_key CHECK (bootstrap_key='primary')
);
CREATE TRIGGER initial_account_bootstraps_updated BEFORE UPDATE ON initial_account_bootstraps
  FOR EACH ROW EXECUTE FUNCTION set_record_updated_at();
COMMIT;
