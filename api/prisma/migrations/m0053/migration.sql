BEGIN;

ALTER TABLE ldap_settings ALTER COLUMN public_attributes SET DEFAULT
  ARRAY['objectClass','uid','cn','givenName','sn','mail','employeeNumber','ou','memberOf','member']::TEXT[];
UPDATE ldap_settings SET
  public_attributes=ARRAY['objectClass','uid','cn','givenName','sn','mail','employeeNumber','ou','memberOf','member']::TEXT[],
  revision=revision+1
WHERE public_attributes=ARRAY['uid','cn','givenName','sn','mail','employeeNumber','ou','memberOf']::TEXT[];

COMMIT;
