# Personal API keys

In Personal settings → API keys, issue a key with a name, one or more selected resources, an expiration of 1–90 days and an hourly request limit of 1–10,000. The defaults are 90 days and 1,000 requests per hour. A key starts with read access to the selected resources. Select the write scopes the integration needs when issuing the key. Confirm your current password, then copy the key from the one-time display into your integration's secret store.

## Read business data

Send the key in the `X-API-Key` header. For example, with a key configured for **Employees** and **IT assets**, run both requests with the same shell secret:

```sh
printf 'X-API-Key: %s\n' "$SPH_API_KEY" | curl --header @- "https://sph.example.com/v1/employees?limit=20"
printf 'X-API-Key: %s\n' "$SPH_API_KEY" | curl --header @- "https://sph.example.com/v1/it-assets?limit=20"
```

Use HTTPS by default. API key access over HTTP is available in local-only loopback deployments and, with explicit approval in System settings, in internal HTTP deployments. Keep session cookies off key-authenticated requests. Send the key only in the header and keep credentials out of HTTP logs.

| Resource | Supported GET paths |
| --- | --- |
| `employees` | `/v1/employees`, `/v1/employees/{id}` |
| `it-assets` | `/v1/it-assets`, `/v1/it-assets/{id}` |
| `books` | `/v1/book-titles`, `/v1/book-titles/{id}`, `/v1/book-copies`, `/v1/book-copies/{id}` |
| `projects` | `/v1/projects`, `/v1/projects/{project}` |
| `tickets` | `/v1/projects/{project}/tickets`, `/v1/projects/{project}/tickets/{ticket}` |

Project and ticket identifiers accept positive numeric IDs or their canonical business codes. Lists use `sortBy`, `sortOrder`, `offset` and `limit` pagination. Each request applies the owner's current permissions, branch scope, record visibility and field restrictions. Ticket detail includes attachment metadata. Downloading attachment content uses a separate route outside the key's scope.

An invalid, expired or revoked key returns `401`. A disallowed transport, a missing resource or write scope, or insufficient operation permissions returns `403`. An employee or IT asset detail outside the caller's branch scope returns `404`, and a private project outside the caller's visibility returns `403`. Requests with both a key and a session cookie return `400`.

The API applies three independent limits. Exceeding one returns `429` with `Retry-After` in seconds.

- Each key shares its hourly limit across all selected resources. Authenticated requests that reach authorization count even when authorization denies them. The window resets at the next UTC hour.
- Thirty failed key authentications per client address trigger a source limit. Further requests with any key from that address are rejected until the next UTC minute.
- Password confirmation for owner key changes and for enabling internal HTTP shares ten attempts per employee per UTC minute.

When returned, `X-RateLimit-Limit`, `X-RateLimit-Remaining` and `X-RateLimit-Reset` describe the applicable window. The reset value is Unix time in seconds.

## Write business data

The same header authenticates the existing write operations below. A request needs the corresponding resource and write scope on the key. SPH also checks the owner's current role, operation permissions, branch scope and project access as applicable. Requests that lack a required key scope receive `403 API_KEY_SCOPE_REQUIRED`.

Send `Content-Type: application/json` on write requests, including bodyless `DELETE` requests. This lets the server distinguish REST requests from browser form submissions.

| Resource | Collection path for `POST` | Record path for `PATCH` and `DELETE` | Write scopes |
| --- | --- | --- | --- |
| `employees` | `/v1/employees` | `/v1/employees/{id}` | `employees:create`, `employees:update`, `employees:delete` |
| `it-assets` | `/v1/it-assets` | `/v1/it-assets/{id}` | `it-assets:create`, `it-assets:update`, `it-assets:delete` |
| `books` | `/v1/book-titles`, `/v1/book-copies` | `/v1/book-titles/{id}`, `/v1/book-copies/{id}` | `books:create`, `books:update`, `books:delete` |
| `projects` | `/v1/projects` | `/v1/projects/{project}` | `projects:create`, `projects:update`, `projects:delete` |
| `tickets` | `/v1/projects/{project}/tickets` | `/v1/projects/{project}/tickets/{ticket}` | `tickets:create`, `tickets:update`, `tickets:delete` |

- **IT asset credentials.** Direct `PUT` or `DELETE` on `/v1/it-assets/{id}/credentials/{credentialType}` requires `it-assets:credentials.write` and the `it-assets` resource. Adding, replacing, or clearing credentials through an asset's `POST` or `PATCH` also requires the corresponding create or update scope. The existing permission and credential access checks apply. Password retrieval remains session-only.
- **Book purchases.** A non-null `purchaseRequest` when creating a title or `purchaseOrderId` when creating copies requires `books:purchases.write` in addition to `books:create`. Requesting a purchase requires `books.purchases.create`. Receiving copies against an order requires `books.purchases.manage` for the order's branch and the owner must be its principal or deputy. Copy registration requires the existing `Idempotency-Key` header.
- **Employees.** Existing role assignment rules apply. Employee registration that issues an invitation is subject to the existing sensitive-request transport check, even if internal HTTP API key access is approved. Standalone invitation operations require a browser session.
- **Projects and tickets.** Existing membership and revision checks apply. Include the current `revision` in the JSON body for `PATCH` or the query string for `DELETE`. Other project operations such as attachment uploads or downloads require a browser session.

SPH records the owner, public key identifier, operation and target record in the same database transaction as the change. The credential itself is kept out of the audit log.

## Manage and revoke keys

Use **Revoke key** to end access immediately. **Replace key** atomically revokes the old key and issues a new secret with the same name, resources, write scopes and hourly limit, starting the full originally configured lifetime again. An expired key can be replaced if it has not been revoked. Replacing a revoked key returns `409`. The server records the last-use time asynchronously on a best-effort basis, at most once per minute for a key. Authenticated requests that reach authorization can update this timestamp even if authorization denies them. Rate-limited requests skip the update. Password changes and administrative password resets keep existing keys valid through their original expiry unless the key is revoked or the account loses access.

The management endpoints require the owner's browser session. Writes require same-origin JSON requests, current-password confirmation, and an eligible transport.

| Method and path | Input and result |
| --- | --- |
| `GET /v1/me/api-keys` | Paginated metadata list. Every entry includes a `writeScopes` array |
| `POST /v1/me/api-keys` | `name`, `resources` array, `currentPassword` and optional `writeScopes`, `expiresInDays` and `hourlyLimit`. Returns metadata and the one-time `key` |
| `POST /v1/me/api-keys/{id}/rotations` | `currentPassword`. Returns replacement metadata and the one-time `key` |
| `DELETE /v1/me/api-keys/{id}` | `currentPassword`. Revokes the specified key |

For an incident, a system administrator with `system.manage` and `system.api_keys.revoke` can call `DELETE /v1/employees/{employeeId}/api-keys/{keyId}` with a same-origin browser session. Supply the owner's employee ID and the public key identifier from the owner's key metadata. This operation is audited when it changes the key's state and remains available through the administrator's session when internal HTTP key access is disabled.

Omitting `writeScopes` is equivalent to sending an empty array. Each scope must appear once and its resource must appear in `resources`. Unsupported scopes, duplicate scopes, scopes outside the selected resources, and `null` return `422 INVALID_API_KEY_WRITE_SCOPES`.

## Administration

Under **System settings → Other → Allow API keys over internal HTTP**, a system administrator can enable issuance, replacement, revocation and business-data access for the configured internal HTTP origin. The default is disabled. Confirm the current password to enable access. HTTP carries passwords, API keys, and data sent or received without encryption. Use the option only on an internal network with no public port forwarding. Caddy supplies the observed protocol, host and client address and adds a transport proof. The API verifies that proof using a separately managed secret and checks the private IPv4 binding, approved origin and private client address. Changing the configured origin or gateway mode requires a new approval, even when returning to an earlier origin.

**Disable API keys over HTTP** takes effect on subsequent requests. Business-data reads and writes with a key and owner issuance, replacement and revocation through the same HTTP origin return `403`. The owner's browser session can still list key metadata. Existing keys remain usable through HTTPS within their current permissions and expiry. Use Personal settings over an eligible connection to revoke an individual key, or use the administrator's emergency revocation endpoint.

Both setting operations require a browser session with `system.manage`. `GET /v1/api-key-settings` additionally requires `system.api_keys.settings.read` and returns the saved approval (`allowInternalHttp`), whether the current connection is eligible to enable it (`internalHttpAvailable`), whether the saved approval applies to the current connection (`internalHttpActive`), and `revision`. `PATCH /v1/api-key-settings` requires `system.api_keys.settings.update` and a same-origin JSON request with `allowInternalHttp` and `expectedRevision`. Supply `currentPassword` when enabling. The change and audit record are saved in the same transaction. Reload the setting after a `409` revision conflict.

Migration `m0060` installs read-only API keys, and `m0061` adds write scopes. Keys issued before the update keep their read resources, expiration, and stored digest. They receive an empty list of write scopes. The migration job refuses to proceed if the database records a mismatched `m0060` checksum, including the checksum from the development revision that added write scopes directly to `m0060`.

The installer and updater generate `SPH_API_KEY_DIGEST_SECRET` in the protected deployment configuration. The PostgreSQL key records hold public identifiers and keyed digests. Keep the deployment configuration with the protected backup and keep it out of logs and version control. Restoring a checkpoint revokes restored keys before service startup. The database approval and corresponding gateway configuration also return to the checkpoint's state. A checkpoint taken while internal HTTP access was approved can restore that approval, so check the setting after restoration.

To replace the server digest secret, stop the API so it stops accepting keys, run the following from the installation root, and recreate the API and gateway using the existing deployment configuration. This invalidates all previous keys. Revoke those keys in Personal settings or via the administrative API to update their visible status, then issue replacements for the integrations that still need access.

### Windows PowerShell

```powershell
$setupImage = (Get-Content -Raw scripts/setup-image.txt).Trim()
docker compose -f docker-compose.local.yml stop api
if ($LASTEXITCODE -ne 0) { throw 'Could not stop the API.' }
docker run --rm --network none --mount "type=bind,source=$($PWD.Path),target=/workspace" --workdir /workspace $setupImage node scripts/install-maintenance.mjs api-key-digest-rotate
if ($LASTEXITCODE -ne 0) { throw 'API key digest rotation failed.' }
docker compose -f docker-compose.local.yml up -d --no-deps --force-recreate api gateway
```

### Linux

```sh
setup_image=$(cat scripts/setup-image.txt)
docker compose -f docker-compose.local.yml stop api &&
  docker run --rm --network none --user "$(id -u):$(id -g)" --mount "type=bind,source=$PWD,target=/workspace" --workdir /workspace "$setup_image" node scripts/install-maintenance.mjs api-key-digest-rotate &&
  docker compose -f docker-compose.local.yml up -d --no-deps --force-recreate api gateway
```

If running the maintenance command fails, keep the API stopped until the configuration has been checked. The command never prints the digest secret.
