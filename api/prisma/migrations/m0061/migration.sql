BEGIN;

ALTER TABLE personal_api_keys ADD COLUMN write_scopes TEXT[] NOT NULL DEFAULT '{}' CHECK (
  cardinality(write_scopes) <= 17 AND array_position(write_scopes, NULL) IS NULL
  AND write_scopes <@ ARRAY[
    'employees:create','employees:update','employees:delete',
    'it-assets:create','it-assets:update','it-assets:delete','it-assets:credentials.write',
    'books:create','books:update','books:delete','books:purchases.write',
    'projects:create','projects:update','projects:delete','tickets:create','tickets:update','tickets:delete'
  ]::text[]
  AND ('employees' = ANY(resources) OR NOT (write_scopes && ARRAY['employees:create','employees:update','employees:delete']))
  AND ('it-assets' = ANY(resources) OR NOT (write_scopes && ARRAY['it-assets:create','it-assets:update','it-assets:delete','it-assets:credentials.write']))
  AND ('books' = ANY(resources) OR NOT (write_scopes && ARRAY['books:create','books:update','books:delete','books:purchases.write']))
  AND ('projects' = ANY(resources) OR NOT (write_scopes && ARRAY['projects:create','projects:update','projects:delete']))
  AND ('tickets' = ANY(resources) OR NOT (write_scopes && ARRAY['tickets:create','tickets:update','tickets:delete']))
);

COMMIT;
