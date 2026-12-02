BEGIN;

ALTER TABLE ldap_service_accounts
  ADD COLUMN proxy_target_keys uuid[] NOT NULL DEFAULT '{}'::uuid[],
  ADD CONSTRAINT ldap_service_accounts_proxy_targets_bounded
    CHECK (cardinality(proxy_target_keys) <= 50 AND array_position(proxy_target_keys, NULL) IS NULL);

COMMIT;
