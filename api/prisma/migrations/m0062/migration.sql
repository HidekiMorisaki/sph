ALTER TABLE "employee_settings"
  ADD COLUMN "list_density" VARCHAR(16) NOT NULL DEFAULT 'standard',
  ADD CONSTRAINT "employee_settings_list_density_check"
    CHECK ("list_density" IN ('compact', 'standard', 'comfortable'));
