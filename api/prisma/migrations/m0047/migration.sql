ALTER TABLE "employee_settings"
ADD COLUMN "theme_id" VARCHAR(32) NOT NULL DEFAULT 'default',
ADD CONSTRAINT "employee_settings_theme_id_check"
CHECK ("theme_id" IN ('default', 'slate', 'warm'));
