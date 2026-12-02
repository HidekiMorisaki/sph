BEGIN;

ALTER TABLE "employee_settings" ALTER COLUMN "theme_id" SET DEFAULT 'slate';

UPDATE "employee_settings"
SET "theme_id" = 'slate', "updated_at" = CURRENT_TIMESTAMP
WHERE "theme_id" = 'default';

COMMIT;
