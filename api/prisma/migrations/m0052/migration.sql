BEGIN;

ALTER TABLE ldap_credential_operations
  ADD COLUMN invitation_id INTEGER,
  ADD CONSTRAINT ldap_credential_invitation_fk FOREIGN KEY (invitation_id)
    REFERENCES account_invitations(id) ON DELETE RESTRICT,
  ADD CONSTRAINT ldap_credential_invitation_kind CHECK
    (invitation_id IS NULL OR (kind = 'activation' AND identity_id IS NOT NULL));
CREATE INDEX ldap_credential_invitation_idx ON ldap_credential_operations(invitation_id);

COMMIT;
