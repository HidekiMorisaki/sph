BEGIN;
UPDATE sessions SET deleted_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP WHERE deleted_at IS NULL;
UPDATE password_reset_tokens SET deleted_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP WHERE deleted_at IS NULL;
UPDATE account_invitations SET deleted_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP WHERE deleted_at IS NULL;

DO $$
BEGIN
  -- Restoring an older image can bring back a schema before personal API keys.
  IF to_regclass('public.personal_api_keys') IS NOT NULL THEN
    UPDATE public.personal_api_keys SET revoked_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP
      WHERE revoked_at IS NULL AND deleted_at IS NULL;
  END IF;
END;
$$;
COMMIT;
