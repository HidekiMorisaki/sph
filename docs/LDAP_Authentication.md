# LDAP shared credentials

SPH provides an LDAP directory and a shared credential store for SPH sign-in
and LDAP-enabled applications. LDAP administration is available under
**System Settings → LDAP**. It covers public LDAP access, published attributes,
POSIX settings, groups and search service accounts. The settings dialog also
saves search and connection limits. Run the maintenance CLI to apply saved
limits, renew service certificates, issue or revoke client certificates, or
install, replace or disable an external Kerberos profile.

## Single-host initialization

The product Compose configuration starts LDAP initialization, LDAP, database
migration, the API and the frontend in dependency order. The initialization job
runs without network access. It creates a deployment-specific CA, service
certificates and private keys, and a machine authorization key on a dedicated
authority volume. It publishes the configuration each peer needs to separate
volumes for the LDAP engine and API. The CA private key stays on the authority
volume. Directories use mode 0700 and files use mode 0600. UID 65534 owns the
LDAP configuration and MDB data. UID 0 owns the API configuration.

`LDAP_BASE_DN` defaults to `dc=sph,dc=local` and `LDAP_HOSTNAME` defaults to
`localhost`. The CA and initial service certificates use RSA 3072 and SHA-256.
The CA is valid for 3,650 days and the service certificates for 365 days.
The server certificate includes `LDAP_HOSTNAME` in its subject alternative name
(SAN). Clients must trust the issuing CA. LDAP and LDAPS bind to host loopback
ports 389 and 636 by default. Use `LDAP_PUBLISH` and `LDAPS_PUBLISH` to set the
host bindings. Public LDAP access defaults to disabled in LDAP administration.
The shared credential store continues to operate independently.

Initialization retains its manifest and original keys and reuses the same
generation when rerun. It can recover from concurrent runs and partially
published peer configuration. Invalid original keys, mismatched configuration
or incorrect ownership or permissions prevent startup. Initialization rejects
changes to the base DN or hostname of an existing deployment.

The API and migration job load the private JSON specified by
`SPH_LDAP_API_CONFIGURATION_FILE` before initializing services. They apply only
the allowed LDAP setting keys, with explicit environment variables taking
precedence. During initial deployment they record the credential store's base
DN and certificate expiration in the database. A database with existing LDAP
identities, groups or service accounts rejects a change to the base DN.

### Renew LDAP and internal service certificates

Check the service certificate expiration in LDAP administration and schedule a
maintenance window before it expires. Take a [consistent checkpoint](Backup_Update_and_Restore.md)
and run the appropriate command from the product checkout.

```powershell
.\scripts\renew-ldap-certificates.ps1
```

```sh
bash scripts/renew-ldap-certificates.sh
```

The command takes the same maintenance lock as backup. It stops the gateway,
frontend, API and LDAP in that order and uses the deployment's existing images
to renew the certificates. It brings services back up starting with LDAP and
checks that they are running.

Renewal retains the CA, machine authorization key and Kerberos profile. It
replaces the LDAP and API server and client certificates and keys. It writes
the new certificates and keys to protected, generation-specific directories
and commits the deployment manifest once both peer configurations are ready.
Services load the replacement certificates and mutual TLS pins on startup.

If the cutover stops partway through, rerun the command with PowerShell
`-Resume` or Bash `--resume`. This runs initialization, republishes the
committed generation and starts the services. Check LDAPS with a client that
trusts the existing CA, sign in to SPH and verify the new expiration date in
LDAP administration. When the CA is near expiration, certificate lifetime is
capped by the CA's remaining validity. Rotating the CA and updating client
trust require separate maintenance.

### SASL EXTERNAL with client certificates

An employee can use a registered client certificate over LDAPS or StartTLS.
The employee generates a private key and a PEM-encoded PKCS #10 certificate
signing request (CSR) on the client and gives the operator the CSR. Supported
keys are RSA (2,048–8,192 bits), ECDSA (P-256, P-384 or P-521) and Ed25519.
The system administrator looks up the employee's `directoryKey` using
`GET /v1/ldap-identities`.

Create a UTF-8 JSON request file with string fields `directoryKey` and
`certificateRequest`. The latter contains the full PEM-encoded CSR as a JSON
string.

```powershell
.\scripts\ldap-client-certificates.ps1 -Operation issue -RequestFile issue.json
.\scripts\ldap-client-certificates.ps1 -Operation list
.\scripts\ldap-client-certificates.ps1 -Operation revoke -RequestFile revoke.json
```

```sh
bash scripts/ldap-client-certificates.sh issue issue.json
bash scripts/ldap-client-certificates.sh list
bash scripts/ldap-client-certificates.sh revoke revoke.json
```

Give the returned `certificate` to the employee. Configure the LDAP client with
that certificate, its original private key and the SPH CA, then select the SASL
EXTERNAL mechanism. Certificates are valid for at most 90 days. Check
`expiresAt` in the issuance result. Registration uses the employee's stable
directory identifier, so it survives a change to the sign-in name or DN.
Disabling the employee affects Bind and operations on authenticated connections.

Specify `registrationId` in the revocation request JSON. Issuance and revocation
take the shared maintenance lock and restart LDAP, interrupting existing
connections. If the restart fails, list registrations to check whether the
change took effect. Revoke the registration if needed before restarting LDAP.
Restoring an older checkpoint can restore registrations revoked after the
checkpoint was taken. Reapply those revocations as part of recovery.

## Consistent checkpoints

The initialization image contains `offline-snapshot.mjs` and
`offline-snapshot-cli.mjs`. The checkpoint captures data, configuration and
keys at a consistent point while the API, LDAP and PostgreSQL are stopped. It
stores them in private storage and records the SHA-256 hash, byte count, UID,
GID and mode for each file. Restore verifies the entire payload before writing
to new, empty volumes. The checkpoint code rejects symlinks, hard links,
special files and paths that escape their expected root. Physical database
recovery uses the product database image from the checkpoint.

The internal CLI accepts `create`, `verify`, `restore` and `stage`. Input is
JSON on standard input with `roots` and `destination` or `source` and
`expectedManifestHash`, as required by the operation. Standard output contains
only the checkpoint UUID and verification metadata. `roots` maps the logical
areas `ldapAuthority`, `ldapEngine`, `ldapApi`, `ldapData`, `database`,
`gatewayData`, `gatewayConfig` and `applicationConfiguration` to absolute
Linux directory paths. Private application configuration includes `.env` and
`Caddyfile`. If a restore fails partway through, keep the incomplete volumes
and retry with new, empty volumes.

Use `stage` to import a host snapshot into a private Linux volume. Supply
`source`, `destination`, `roots` and `expectedManifestHash`. It verifies all
input paths and hashes before copying to a new destination, then checks byte
counts and hashes during the copy. Host UID and mode metadata are ignored
during staging. The destination uses root ownership and modes 0700/0600.
Restore reads the original UID, GID and mode from the snapshot manifest.
Manifest reads use a bounded stream of up to 32 MiB and reject symlinks, hard
links and special files. Restrict access to backup directories on the host
because they contain credentials.

Backup and update capture all eight areas in an LDAP-enabled Compose
deployment. They check the stopped database and LDAP services and the volumes
actually in use, take the snapshot, then restart the previously running
services. They verify the exported checkpoint and save the image IDs and
archives for all seven services at capture time.

Restore uses a verified checkpoint and new volumes. It selects the restored
volumes in `.env` and starts them with the original images. Before starting the
gateway, it invalidates SPH sessions, reset tokens and invitations in the
restored database. It retains the old volumes and the configuration from
before the switch. See [Backup, update and restore](Backup_Update_and_Restore.md)
for operator commands and storage requirements.

## Credential ownership

`employees.credential_provider` supports `legacy` and `ldap`. Existing accounts
keep the legacy provider until migration completes. Migration clears the
employee's scrypt hash and records the shared credential generation. Sign-in
and identity verification for LDAP-backed accounts use the shared store.

The store holds Argon2id and SCRAM-SHA-256/512 verifiers. A single native MDB
Modify operation updates all verifiers, the operation UUID, the credential
generation and the password history together. An Assertion Control verifies
the employee mapping key and previous generation, rejecting a conflicting
update.

Argon2id uses 64 MiB, three iterations and parallelism of one. SCRAM uses
65,536 PBKDF2 iterations. The verifiers use independent salts. SCRAM and
password history checks apply SASLprep. Simple Bind and PLAIN verify the
original input against Argon2id. Password history retains the latest ten
generations including the current password, and rejects reuse after
normalization. Entries that predate password history retain their previous
raw-input Argon2id verifier in the older generation. For that generation, reuse
detection covers the original input string.

## Credential operation journal and recovery

1. Lock the employee, check authentication and migration state and unfinished
   operations, then reserve an operation UUID.
2. Commit the reservation in the database. The journal stores neither
   passwords nor verifiers.
3. Serialize retries for the same employee under the employee lock and apply
   the generation-checked LDAP update.
4. Confirm the LDAP operation marker and finalize the generation and provider
   in the database.
5. Invalidate existing SPH sessions and record the audit event in the same
   database transaction.

If the LDAP update succeeds and the response is lost, recover the result from
the operation UUID and generation. If the process stops before database
finalization, the same marker enables recovery without re-entering the
password. If the process stops before the LDAP update, the user must re-enter
the password. LDAP authentication is denied while the operation is pending.
Database constraints reject legacy scrypt updates that conflict with migration.

If a retry uses the same UUID with a different password, it reports a mismatch
against the committed password. A self-service password change reuses the
employee's unfinished operation.

## Internal credential service

The LDAP engine and API communicate over mutual TLS. The service verifies the
client certificate and checks its SHA-256 fingerprint against the allowlist.
The API verifies the issuing CA and the server hostname.

| Internal resource | Method | Inputs and result |
|---|---|---|
| `/v1/ldap-credential-operations` | POST | Atomically updates the credential using the mapping key, DN, operation UUID, previous generation and requested password. |
| `/v1/ldap-credential-observations` | POST | Uses the mapping key and DN to return the current generation and operation UUID. |
| `/v1/ldap-credential-verifications` | POST | Uses the mapping key, DN, generation and supplied password to return the verification result. |

HTTP request bodies are limited to 16 KiB and the default concurrency limit is
four. The service passes credentials used in native LDAP protocol operations
to the native client on standard input. Verifiers stay out of REST responses
and logs.

The API reads these connection settings from the environment.

- `SPH_LDAP_CREDENTIAL_ORIGIN`
- `SPH_LDAP_CREDENTIAL_CA_FILE`
- `SPH_LDAP_CREDENTIAL_CERTIFICATE_FILE`
- `SPH_LDAP_CREDENTIAL_KEY_FILE`

On Linux, the private key must be owned by the service and accessible to its
owner only. Manage it separately from the machine authorization signing key.
Product Compose loads the initialized private configuration at startup and
monitors the services.

## SPH authentication

SPH uses the shared credential provider for sign-in and for identity
verification before revealing IT asset credentials or software license keys.
Sign-in uses the existing database-backed attempt limits. Self-service password
changes use the credential operation journal. A failed change retains form
input so the user can retry the same request.

Credential store failures return HTTP 503. LDAP-backed accounts continue to
use the shared store even during an outage.

## Gradual migration from legacy sign-in

During deployment, the native LDAP engine normalizes existing employee DNs and
checks for collisions before creating LDAP identity records and sync events.
At SPH sign-in, legacy scrypt verification runs first. SPH prepares the
identity record and initial LDAP projection if necessary, then migrates the
password to the shared store. If the directory is unreachable before the
credential operation is reserved, the employee can sign in with the legacy
credential. Once SPH finalizes the shared credential, the sync worker updates
the LDAP entry to its current active state.

SPH completes the initial sign-in verification transaction before reserving
the credential operation. After finalizing the shared credential, SPH locks the
employee again and rechecks the current credential and account eligibility
before issuing a session. A failed migration request receives no session.
At the next sign-in, an employee with their own unfinished migration can prove
their identity with the legacy scrypt hash and resume the same operation UUID
with the same password.

If a password cannot be migrated, for example because it is too weak, contains
NUL or cannot be processed by SASLprep, SPH retains legacy authentication and
returns `passwordResetRequired`. The frontend opens the Password tab in
Personal Settings and guides the user in the selected language. It keeps the
sign-in password out of the settings form. Signing in again after changing the
password completes migration. Legacy password changes repeat verification after
locking the employee to prevent concurrent updates from being overwritten.

## Shared credentials from invitations

When the shared store is configured, the account setup API prepares the initial
LDAP projection and creates a shared credential. If the directory is
unreachable, it returns HTTP 503 and asks the user to retry. Deployments without
a shared store use the existing account activation flow.

Migration m0052 adds an invitation reference to the operation journal. Account
setup verifies the employee mapping, the recipient's email address and account
eligibility. The invitation must be unexpired, unused and active. Account setup
locks the employee, then the invitation, and rechecks the invitation against the
current database time immediately before the store write and at database
finalization. Account activation, invitation consumption, invalidation of other
invitations, audit recording and session invalidation share the database
transaction that finalizes the credential.

If an invitation expires or is revoked, or the employee is disabled after data
is written to the store, SPH recovers the operation marker and generation and
keeps the account inactive. When the invitation is reissued, SPH verifies
whether the old operation took effect before creating a credential for the new
invitation. The journal keeps raw invitation tokens out of persistent storage.

Initial administrator setup, self-service password changes and LDAP Password
Modify all use the shared credential store. Product Compose acceptance
verified PAM password changes through the same SPH credential operation
journal. An administrator can reissue an account invitation through the
employee invitation flow.

## Search scope and published attributes

Server Side Sort applies native ACLs and SPH's publication restrictions to
each attribute and each normalized value. It chooses the smallest readable
value as the sort key and treats a fully hidden attribute as missing. This
keeps unpublished values from affecting result order, including when a native
ACL hides only some values of a multivalued attribute. VLV and sorted paged
searches keep an independent copy of the original authorization information.
If the identity, credential generation, search scope or published attributes
change between requests, the server discards the old sort information and
returns `insufficientAccessRights`. Restart the search without the cookie or
context.

Proxy Authorization Control requires explicit `true` criticality. Omitted or
false criticality produces `protocolError`. Ordinary users cannot act as
another account. Internal provisioner updates pass Assertion, Pre-Read,
Post-Read and Modify-Increment to the native atomic MDB operation. A failed
critical read control aborts the update and preserves the failure code in the
response.

Content Synchronization with `refreshOnly` supports initial retrieval and
cookie-based changes to published attributes. Only internal CSN conditions
generated by syncprov are evaluated as internal queries. Client-supplied CSN
conditions obey the usual attribute restrictions. With `refreshAndPersist`,
the server rechecks authorization saved from the initial request before
sending an update or cookie. A change to account eligibility or published
attributes ends the search with `insufficientAccessRights`. Adds, updates,
logical deletions, restorations and physical deletions use stable Sync UUIDs.
Cancel responds with `cancelled`. Abandon stops notifications without a final
response.

A sync cookie is bound to its issuing search, authentication mechanism,
TLS and SASL protection levels, authentication and authorization identities,
and publication settings. Preserve the cookie exactly and return it with the
same search. Reconnecting with the same conditions can resume incremental
retrieval. If authentication, search or publication settings change, or the
LDAP engine restarts, the server can return `e-syncRefreshRequired` (4096).
Repeat the initial retrieval without the cookie in that case.

The engine uses OpenSSL to decode BER hexadecimal DN values in Directory
String, Country String, Printable String and IA5 String, then applies the
normal schema validation and matching rules. It converts Integer, Boolean,
OID, Bit String, Octet String, Numeric String, Telephone Number and
Generalized Time to LDAP form. Non-UTF-8 and empty Octet String naming values
retain their canonical BER representation. Existing UTF-8 naming values keep
their previous normalization keys. The naming attribute schema checker uses
the same decoder to preserve value matching and RDN protection. The DN
normalization tool loads the same NIS and SPH schema as the running engine.

Verification covered the nine standard RFC 4514 attributes, numeric OIDs,
multivalued RDNs, composed strings and representative Unicode values. The
engine recognizes all standard RFC 4517 syntax OIDs. Guide and Enhanced Guide
validate search criteria syntax. UTC Time requires a time zone and checks the
date and time. The public schema defines the matching rules referenced by
attribute types and `matchingRuleUse` in `matchingRules`. Complex ASN.1 syntax
and the full Teletex character repertoire are outside this verification
coverage. A Modify that removes an RDN value returns `notAllowedOnRDN` and
preserves the previous value.

The engine reads the global base DN and allowed attributes and the individual
service account's search base DN and attributes from a signed internal
authorization response. It compares scope at subtree boundaries after native
DN normalization and applies the intersection of both attribute lists.
OpenLDAP's `AttributeDescription` resolves OIDs, names and attribute options.

SPH applies additional restrictions before looking up cached native ACL
results. This applies to search result selectors `*` and `+`, explicitly
requested attributes, presence, equality and negation in filters, and Compare.
These restrictions prevent clients from inferring unpublished values.
`userPassword` and internal SPH credential, generation, operation and history
attributes are always withheld. Authenticated users can perform base
searches of the subschema. Anonymous clients can check connectivity using
Root DSE.

Root DSE advertises controls enabled by the running configuration. When the
shared credential provider manages password policy, Root DSE omits the
unconfigured OpenLDAP ppolicy control. It advertises the three experimental
LDAP Transactions OIDs for start, end and control to the authenticated
internal provisioner.

Restrictions apply independently to the original authentication identity and
the effective Proxy Authorization identity. Before returning a search
result, the server fetches the current policy for each identity again. It
ends the search if eligibility, credential generation or policy has changed.
It withholds entries after access changes during a search and rejects
requests if the policy lookup fails or returns an invalid or incomplete
policy.

Migration m0053 adds `objectClass` and `member` to the default published
attributes. It updates settings that match the old defaults and retains
customized lists. The engine checks service account activation and sync
state separately from global public access. The internal EXTERNAL
provisioner requires its reserved internal listener and certificate mapping.
Public listeners reject its use.

Set published attributes and public access in LDAP administration. The
settings API persists these values. Service account credentials use the
operation journal and management API described below. Changes to saved
runtime search and connection limits require the maintenance command in
[LDAP runtime service](#ldap-runtime-service).

## Password API for the LDAP engine

A dedicated mutual TLS listener accepts the user's directory mapping key,
credential generation at Bind, operation UUID and new password. It scopes
the change to the bound user. Only the pinned LDAP engine certificate can
attest that identity verification occurred at Bind. If the request supplies
the current password, the service verifies it in the shared store. If
omitted, the service checks the attested Bind generation, public LDAP
access, user eligibility and identity mapping.

An unfinished password change for that user reuses the same journal. A
committed operation is acknowledged only if the supplied new password
matches the stored password. If public LDAP access is disabled between
reservation and the store write, the service checks the operation marker.
It marks the reservation failed when the update did not take effect, so it
does not continue to block SPH authentication.

The API starts the dedicated listener when `SPH_LDAP_PASSWORD_PORT` is
configured. The initialization job supplies this configuration for product
Compose. Set the bind IP with `SPH_LDAP_PASSWORD_BIND_HOST`. The other settings
use the `SPH_LDAP_PASSWORD_` prefix and the suffixes `CA_FILE`,
`CERTIFICATE_FILE`, `KEY_FILE` and `CLIENT_FINGERPRINTS_FILE`. The fingerprint
file is a JSON array of allowed certificate SHA-256 values. On Linux, the
private key and fingerprint file must be owned by the service and accessible
to their owner only. The gateway does not expose this listener.

## Native LDAP self-service password changes

The runtime supports RFC 3062 Password Modify on an authenticated TLS
connection with at least 128-bit cipher strength. The LDAP engine connects to
the internal mutual TLS API through `SPH_LDAP_PASSWORD_SOCKET`. Verification
covered self-service changes with Simple Bind, PLAIN, SCRAM-SHA-256,
SCRAM-SHA-512, their PLUS variants and EXTERNAL.

Clients can omit `userIdentity` or supply their own DN, `dn:` form, uid or
`u:` form. The server checks uid equality using its matching rules. It
rejects changes for another user, from a search service account or through
a proxy connection with different authentication and authorization
identities. `oldPasswd` is optional and is verified when supplied.
`newPasswd` is required because the server does not generate passwords.

Password history, strength, generation checks, journaling, auditing and SPH
session invalidation use the common credential logic. After a change,
subsequent operations on LDAP connections authenticated with the previous
generation are rejected. Password Modify cannot be cancelled and an
in-progress Cancel receives `cannotCancel`. When a connection failure leaves
the result of an external update uncertain, the server closes the connection
with Notice of Disconnection without returning a failed operation result.
After reconnecting, check authentication and reconcile the operation journal.

Root DSE advertises Password Modify when the dedicated socket is configured
and the connection meets the TLS protection requirements. Product Compose
configures the internal bridge. Password changes require the internal API
to be available. See [Automatic recovery and synchronization](#automatic-recovery-and-synchronization)
for recovery after an interruption.

## Automatic recovery and synchronization

An API configured with the shared store starts credential operation recovery
and outbox synchronization at startup. HTTP readiness and public LDAP access
are independent. Each pass recovers up to four operations and synchronizes
up to four events. A full batch runs again after 25 milliseconds. Otherwise
the next pass starts after five seconds. A process avoids overlapping passes.
Multiple API processes share recovery work using employee row locks and
`SKIP LOCKED`.

Migration m0054 persists the next recovery time and attempt count. New
operations get a 30-second grace period. If the store's operation ID and
generation match, recovery finalizes the database metadata without reading
the password. It rechecks unapplied operations that need input and
generation mismatches after five minutes. Retries for store failures range
from five seconds to five minutes. The user resumes operations that require
password re-entry through an existing flow that verifies their identity.

## LDAP administration and group management

The LDAP tab in System Settings shows public access, base DN, certificate
expiration, shared store configuration and counts for migration,
synchronization and credential operations. It supports creating, editing and
deleting groups, and searching, adding and removing members. The LDAP-specific
permissions `system.ldap.read` and `system.ldap.manage` are required alongside
`system.manage`, as applicable to the operation. Migration m0055 adds the
LDAP-specific permissions to the existing default system administrator.
New installations use the current permissions catalog.

- `GET /v1/ldap-settings` returns settings and counts.
- `GET /v1/ldap-identities` returns employee directory identifiers.
- `GET` and `POST /v1/ldap-groups`, and `GET`, `PATCH` and
  `DELETE /v1/ldap-groups/{id}` manage LDAP groups.
- `GET /v1/ldap-groups/{id}/members`, and `PUT` and
  `DELETE /v1/ldap-groups/{id}/members/{identityId}` manage group memberships.

Lists use the common `offset`, `limit`, `sortBy`, `sortOrder` and `search`
parameters and return `meta`. Update, delete and membership operations take
the previously read version as a string in the JSON field `expectedVersion`.
A conflict returns HTTP 409 and the UI retains the input. Reload, review
and retry. Repeatedly adding a member preserves the existing membership.
Re-adding a removed member restores the same membership record. The
database transaction that logically deletes a group or membership also
records the outbox event. The LDAP server escapes and normalizes group names
for DNs, and SPH rejects name collisions after normalization.

LDAP administration also manages public access, published attributes,
POSIX settings and search service accounts. It displays certificate expiration,
external Kerberos status and the running search and connection limits.
Apply runtime limits with [the limits command](#ldap-runtime-service), manage
certificates with [renewal](#renew-ldap-and-internal-service-certificates) and
[client certificate commands](#sasl-external-with-client-certificates), and
configure external Kerberos with the [Kerberos CLI](LDAP_External_Kerberos.md).

## Search service accounts

Use LDAP administration to create, edit, disable or delete a search service
account and set its password. New accounts start disabled. After
synchronization to LDAP, set a strong password and enable authentication.
Limit the search base DN to the SPH directory and select only the published
attributes the application needs. Verification against the LDAP server
covered Simple Bind with the service DN and password, search scope and
attribute restrictions.

Use `GET` and `POST /v1/ldap-service-accounts`, and `GET`, `PATCH` and
`DELETE /v1/ldap-service-accounts/{id}`. Settings updates require
`expectedVersion`. Passwords stay out of list and detail responses and audit
records. For `POST /v1/ldap-service-accounts/{id}/credential-operations`, supply
`password`, `operationKey` and `expectedCredentialVersion`. The client
generates `operationKey` as a UUIDv4. A retry with the same operation and
input returns the committed result without incrementing the credential
generation.

Resume an unfinished operation using `pendingCredentialOperation` in the
account details. The journal retains the operation ID, generation and
administrator after an interruption. After confirming the store update, the
operator can recover the operation without entering the password again.
Before handing over to another administrator, check whether LDAP already
applied the operation. Applied operations are finalized under the original
administrator. For an unapplied operation, the audit log records the
handover and the new administrator.

Changing search service account credentials invalidates that account's
existing LDAP connections. Disabled, deleted, unsynchronized and pending
credential accounts are denied LDAP authentication. Service accounts
cannot use LDAP Password Modify to change employee passwords. Migration
m0056 adds a partial index for service credential recovery. The recovery
worker alternates between employees and service accounts.

### Proxy Authorization delegation

Set the delegated targets on the search service account in LDAP
administration. The system administrator can look up the employee's
`directoryKey` in `GET /v1/ldap-identities`. In REST requests, send
`proxyTargetKeys` when creating the service account or updating it with
`expectedVersion`. The list supports up to 50 entries. Omit the array on
update to preserve existing delegates or send an empty array to clear them.
Migration m0059 initializes the list as empty for new and existing service
accounts.

Bind as the service account over TLS and send the Proxy Authorization
Control (`2.16.840.1.113730.3.4.18`) on the target operation. Set criticality
to true and provide the employee's `dn:<employee DN>` as the control value.
Search, Compare and Who Am I support explicit delegation. Search results and
comparisons obey the search scope and published attributes of both the
original service account and the delegated identity. Delegation applies to
the individual operation. The connection remains bound as the service
account.

Removing delegation, disabling the service account or target employee, or
changing the valid credential generation affects subsequent operations on
existing connections. The service account's operations are denied while
synchronization is pending. Delegation grants no entry write or self-service
password change privileges. [RFC 4370](https://www.rfc-editor.org/rfc/rfc4370.html)

## Connect external applications

Configure clients running outside SPH with the public LDAP URI, the trusted
server CA, search base DN, and the search service account's DN and password.
The connection hostname must be present in the server certificate's SAN.
Configure a reachable LDAPS address and port for the external environment
when deploying SPH.

Search for employees under `ou=people,<Base DN>` with
`(&(objectClass=inetOrgPerson)(uid=<input>))`. If the client builds the search
filter, escape input according to the LDAP filter rules. Use `cn` for display
name, `givenName` and `sn` for given name and surname, and `mail` for email.
For groups, use `ou=groups,<Base DN>`, `groupOfNames` and `member`. Empty
groups contain a placeholder `member` required by the internal schema.
ACLs treat it as empty for external search and compare. Use `member` and
`memberOf` to read actual employee memberships.

Applications can use `entryUUID` to identify users across DN changes. Add it
to both the directory's published attributes and the application's search
service account attributes. `entryUUID` is an operational attribute. A search
requesting only `*` for user attributes omits it.
[RFC 4530](https://www.rfc-editor.org/rfc/rfc4530.html)

Disabling a search account rejects new Bind requests and subsequent
operations on existing connections from that account. Revoke any existing
web sessions in the application itself. In Redmine, lock the user account.
In Nextcloud, use `occ user:disable` and, for tokens that need immediate
revocation, `occ user:auth-tokens:delete`.
[Redmine user management](https://www.redmine.org/projects/redmine/wiki/RedmineUsers) ·
[Nextcloud user and token management](https://docs.nextcloud.com/server/stable/admin_manual/occ_users.html)

## LDAP message handling

Client request message IDs must be in the range 1 through 2,147,483,647.
A range check in the pinned source closes the connection before dispatching
a request with a zero or negative message ID. Verification covered server
unsolicited notifications with message ID zero and normal responses tied to
their request IDs.

## Initial administrator and password changes during migration

On the first installation with a configured shared store, SPH creates the
administrator account in an inactive state. It records the employee and
operation UUID in `initial_account_bootstraps`, added by m0057, and keeps
legacy password hashes out of the employee record. The migration job runs
the common directory projection and credential operation, verifies that the
administrator is active and the generation is projected, and then records
bootstrap completion.

After an interruption, rerun the migration job with the original
administrator input and the same store configuration. A PostgreSQL advisory
lock serializes the entire job and the same operation UUID is resumed. If
LDAP applied the write before database finalization, the job can resume from
the journal. After bootstrap completes, reruns no longer need the initial
administrator input.

The migration job builds its shared authentication logic from the same
TypeScript services used by the API. Existing callers can continue to use
`hashPassword`, `verifyPassword` and the audit functions. Older initial
deployments without a shared store use the existing password and activation
flow.

If an account that has yet to migrate changes its password in SPH Personal
Settings, SPH writes the new credential to the configured shared store. It
verifies the current password against the legacy hash first and clears the
legacy hash when it saves the new credential. The change invalidates
sessions. Retries after a store failure use the same operation UUID.

## LDAP runtime service

The engine image starts with `node /app/runtime.mjs`. It loads JSON from
`SPH_LDAP_CONFIGURATION_FILE`. The file uses service ownership and mode 0600.
The run user owns the data and runtime directories, which use mode 0700.
The data directory persists MDB and `layout.json`. The runtime directory is
protected temporary storage.

The runtime owns slapd, the authorization bridge, the optional Password
Modify bridge and the mutual TLS credential API. It creates the initial DIT
before opening public listeners. Internal store initialization can run
before the SPH API starts. On SIGTERM the runtime closes public connections,
stops child processes and clears readiness. An unexpected engine exit makes
the runtime exit with an error so Docker can restart it.

The public container ports are 1389 for LDAP and 1636 for LDAPS. TCP
forwarding passes bytes through without terminating TLS. LDAPS and StartTLS
require TLS 1.2 or newer. TLS 1.2 uses ECDHE with AES-GCM or
ChaCha20-Poly1305 and rejects static RSA key exchange and CBC cipher suites
under RFC 9325. TLS 1.3 uses the OpenSSL defaults. Both public ports share
one connection limit. The loopback credential port 2636 is outside that
limit. The engine passes search size, search time and page size to native
LDAP limits. A noncritical paged request over the page limit receives a
page within the limit and a continuation cookie. A critical request over
the limit receives `adminLimitExceeded`. The same limit applies if a client
changes the page size on a continuation request.

The runtime configures Server Side Sort and Content Synchronization overlays.
Defaults are 500 search results, 10 seconds per search, 100 connections,
100 results per page and a 1 GiB MDB map limit.

The following configuration example shows the principal settings. Prepare the
referenced files at deployment. Include the public endpoint, `localhost` and
`127.0.0.1` in the server certificate's SANs for public and internal verification.
Restart the runtime after updating the certificate or private key.

```json
{
  "baseDn": "dc=sph,dc=local",
  "hostname": "localhost",
  "realm": "sph.local",
  "dataDirectory": "/var/lib/sph-ldap",
  "runtimeDirectory": "/run/sph-ldap",
  "tls": {
    "caFile": "/run/ldap-secrets/ca.pem",
    "certificateFile": "/run/ldap-secrets/server.pem",
    "keyFile": "/run/ldap-secrets/server.key",
    "provisionerCertificateFile": "/run/ldap-secrets/provisioner.pem",
    "provisionerKeyFile": "/run/ldap-secrets/provisioner.key",
    "provisionerSubject": "cn=sph-provisioner"
  },
  "authorization": {
    "apiOrigin": "http://api:3000",
    "keyFile": "/run/ldap-secrets/machine-key.json"
  },
  "credentialService": {
    "caFile": "/run/ldap-secrets/ca.pem",
    "certificateFile": "/run/ldap-secrets/server.pem",
    "keyFile": "/run/ldap-secrets/server.key",
    "clientFingerprints": ["<64 hexadecimal digits of the allowed API client certificate SHA-256 fingerprint>"],
    "host": "0.0.0.0",
    "port": 9443
  },
  "limits": {
    "searchSize": 500,
    "searchSeconds": 10,
    "connections": 100,
    "pageSize": 100
  }
}
```

When setting a custom `baseDn`, declare the initial entry's `objectClass`
and attributes in `baseEntry`. An existing data directory rejects startup
with a different base DN. `externalIdentities` can map certificate subjects
to SPH usernames explicitly. SASL EXTERNAL uses this mapping to identify
the user and checks current SPH authorization at Bind and on subsequent
operations. Configure `kerberos` with the external `realm`, `hostname`,
`servicePrincipal`, `keytabFile`, `replayDirectory` and `kdcs`. See
[External Kerberos operations](LDAP_External_Kerberos.md) for the product
Compose CLI to install, update or disable a profile. To enable Password
Modify in a custom runtime configuration, set `apiOrigin`, `caFile`,
`certificateFile` and `keyFile` in `password`.

Product Compose imports external Kerberos settings into protected storage.
Public LDAP clients use GSSAPI and self-service Password Modify through the
same supervisor. LDAP administration can save separate values for search
size (1–1,000,000 results), search time (1–300 seconds), simultaneous
connections (1–10,000) and page size (1–500 results). Run the appropriate
maintenance command on the deployment host to apply the saved values.

```powershell
.\scripts\apply-ldap-limits.ps1
```

```bash
bash scripts/apply-ldap-limits.sh
```

The command takes the same maintenance lock as backup and writes the saved
limits to the protected LDAP volume. The LDAP restart closes existing
connections. Reload LDAP administration afterward to confirm that the saved
and applied values agree. If someone changes the saved settings during
maintenance, rerun the command.

## Runtime status and health checks

The runtime exposes `POST /v1/ldap-store-status` over mutual TLS. Send an
empty JSON object. The response includes runtime status, public LDAP
certificate expiration, the running base DN, search size, time, connection
and page limits, and the external Kerberos realm and service principal.
It uses the same certificate pin and request format restrictions as the
other internal endpoints.

`GET /v1/ldap-settings` checks runtime status with a three-second timeout.
It reports whether the store is configured separately from whether it can
be reached. `credentialStoreAvailable` is `null` if unconfigured and
`false` if configured and unreachable. `appliedConfiguration` contains
the runtime values. `configurationSynchronized` is `false` if they differ
from saved values. LDAP administration warns about the mismatch and checks
again on reload.

## POSIX account and group projection

Migration m0058 adds persistent UID/GID allocation counters, a selected primary
LDAP group and a separate immutable directory key for each POSIX group entry.
Reserved numbers range from 10000 through 2147483647. Allocation starts at the
configured lower bound and advances above the retained high water mark and all
existing owners. Disabling POSIX, logical deletion, rename and retry retain the
assigned UID and group GID. An exhausted range fails allocation.

The API commits number reservations before sending directory writes. The outbox
then publishes the current owner version. A lost directory response retains the
same numeric owner, and a retry compares LDAP projection versions. Employee
primary GIDs follow the selected LDAP group. Selecting another primary group
retains employee UIDs. An enabled configuration protects its primary group from
deletion.

The schema follows [RFC 2307](https://www.rfc-editor.org/rfc/rfc2307.html).
Employee entries use inetOrgPerson and the posixAccount auxiliary class. They
publish uidNumber, gidNumber, homeDirectory and loginShell when POSIX is enabled.
Each group has a groupOfNames entry under ou=groups and a posixGroup entry under
ou=posix-groups. The POSIX entry publishes gidNumber and memberUid. Native
memberOf and DN reference integrity continue to use the groupOfNames entry.
Both group entries share the source generation and require successful writes
before acknowledging that generation in PostgreSQL.

Acknowledging a current owner projection also completes superseded pending or
failed events up to that generation. Active leases and newer generations retain
their ownership. The maintenance worker continues full four-item batches after
25 milliseconds and polls an idle queue every five seconds.

Disabling POSIX removes the employee auxiliary class and its attributes in one
LDAP Modify. POSIX group entries become versioned tombstones with empty
memberUid. Re-enabling uses the retained numbers and current memberships.

POSIX names use printable ASCII and exclude whitespace, colon, slash, backslash
and the exact names dot and dot-dot. Enabling validates every current employee
login name and active LDAP group name. Subsequent owner edits enforce the same
constraints. Home directories and shell paths use printable ASCII absolute
paths without colon or dot/dot-dot components. Home patterns support {uid} and
{uidNumber}. Rendered home paths must fit 1024 characters. The shell path is
limited to 255 characters. Operators select actual paths for their POSIX hosts.

The system administrator uses the settings modal in the LDAP
management screen. PATCH /v1/ldap-settings requires expectedRevision and accepts
publicEnabled, publicAttributes, posixEnabled, posixUidStart, posixGidStart,
posixPrimaryGroupId, posixHomePattern, posixShell, searchSizeLimit,
searchTimeLimitSeconds, connectionLimit and pageSizeLimit. A stale revision returns
409. Input failures retain the editor draft. Group lookup uses independent
20-record REST pages. The default public attribute list stays minimal. POSIX
clients require the relevant POSIX attributes to be selected explicitly, and
service account scopes must permit them as well.

LDAP wire schema and projection, database allocation/retry and management UI
tests cover this implementation. An isolated Debian nss-pam-ldapd client checks
glibc getent, initgroups and PAM authentication/account management over verified
LDAPS. The client resolves stable numbers across rename, deletion/restoration
and POSIX disable/re-enable. The interoperability fixture supplies signed
policy responses. Product Compose acceptance also verified host NSS account
and group lookups, PAM authentication and password changes, SPH sign-in and
checkpoint restoration against the product deployment.

## Runtime Kerberos and password transport

The runtime builds the SASL plugin path and Kerberos environment from its
validated external-realm configuration. Parent SASL/Kerberos variables are
removed before launching slapd. A runtime without Kerberos configuration omits
GSSAPI from Root DSE even when the parent process has a Kerberos ticket cache,
plugin directory and keytab configured.

The isolated runtime test supplies a separate MIT KDC and verifies GSSAPI
identity mapping, current SPH authorization, atomic keytab replacement and
replay refusal across a full runtime restart. The same runtime starts the
protected password bridge from its configuration and checks verified mutual
TLS to a pinned API stand-in. Independent ldappasswd authenticates with GSSAPI
and changes the shared password. Updated Simple and both SCRAM-PLUS mechanisms
then use the new password. The real SPH database journal/session integration is
covered by the separate API integration suite.

Docker's health check runs Who Am I using SASL EXTERNAL on the protected
internal listener. It can check the credential store while public connections
are saturated or the SPH API is restarting. It also checks the LDAP engine
and supervisor PIDs and the readiness file.
