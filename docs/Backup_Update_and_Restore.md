# Backup, update, and restore

The maintenance tools in `scripts/` are intended for operators of installed SME Portal Hub systems. Run them from a terminal on the computer that hosts the Git checkout and Docker Compose installation.

## Important safety information

- A normal update is one command: `update.ps1` on Windows or `update.sh` on macOS/Linux.
- The update command verifies a backup before it runs `git pull --ff-only` or rebuilds containers.
- An installation with the LDAP service uses a physical checkpoint of PostgreSQL, LDAP, deployment configuration, keys, and images. Earlier installations use a PostgreSQL dump. Keep a separate protected copy of `.env`, `.runtime/gateway/Caddyfile`, and the Docker `gateway_data` volume when using the dump format.
- Backups contain employee records, authentication data, sessions, history, and logically deleted data. LDAP checkpoints also contain private keys and deployment secrets. Store backups under restricted permissions and copy important backups to separately protected storage.
- Restore switches the active installation to the earlier snapshot. Use it for recovery from a known, trusted backup.
- Preserve the backup and diagnose the failure before changing the checked-out revision or restoring data after a failed update. The tools leave Git revision selection to the operator.
- Never use `docker compose -f docker-compose.local.yml down --volumes` as part of an update.

## Prerequisites

Before running a maintenance command:

1. Start Docker Desktop or the Docker service.
2. Confirm that `git`, `docker`, and `docker compose` are available.
3. Keep the repository's `.env` file in place.
4. Commit or otherwise resolve every local Git change. The update tool refuses to run with a dirty worktree.
5. Configure the current branch with an upstream remote. The update tool refuses to guess which remote branch to pull.
6. Ensure there is enough free disk space on the host and in Docker storage. LDAP checkpoint operations need space for a copy of every captured volume, staging copies, and an image archive. Restore keeps the previous volumes while creating new ones. The earlier dump format also needs a temporary restore-verification database.

The default backup location is a sibling of the repository named `sph-backups`. For example, an installation at `C:\projects\sph` writes to `C:\projects\sph-backups`. A backup location inside the Git repository is rejected.

## Update the system

Run the command from the repository root.

Windows PowerShell:

```powershell
.\scripts\update.ps1
```

macOS or Linux:

```bash
./scripts/update.sh
```

To use another backup root outside the repository, pass it as the first argument:

```powershell
.\scripts\update.ps1 -BackupRoot 'D:\Protected\sph-backups'
```

```bash
./scripts/update.sh /protected/sph-backups
```

The tool performs these operations in order:

1. Validates Docker Compose, `.env`, the Git worktree, and the upstream branch.
2. Ensures PostgreSQL is healthy.
3. Stops `gateway`, `frontend`, and `api` to prevent writes.
4. Creates and verifies either an LDAP checkpoint or a PostgreSQL dump. The checkpoint stops LDAP and PostgreSQL in order, captures their volumes after clean shutdown, and resumes these services. The dump path verifies the complete archive against a temporary PostgreSQL database.
5. Runs `git pull --ff-only`.
6. Generates the gateway configuration from `.env`, rebuilds services, validates the supported migration history for a database-only backup, then starts services and runs the migration job.
7. Waits for the API and frontend health checks and confirms that `/v1/health` reports the version in `VERSION`.

If the update fails before Git changes the checked-out revision, the tool attempts to restart the previous application containers. If a verified backup was created, its location is printed and it is retained. Do not immediately restore it: first inspect the error and container logs.

When updating a deployment recovered to new volumes, retain the recovery
configuration. Before updating, confirm that the Compose volume names match the
running service mounts and that the published addresses are correct. The
`SPH_RECOVERY_VOLUME_SUFFIX` setting selects the recovered volume set.

For the first update from a pre-LDAP installation, keep the verified PostgreSQL
dump and the matching pre-update images. After updating, verify an SPH login and
the configured LDAP Bind and search paths, then create an LDAP checkpoint.

## Create a standalone backup

Windows PowerShell:

```powershell
.\scripts\backup.ps1
```

macOS or Linux:

```bash
./scripts/backup.sh
```

An optional backup-root argument works the same way as it does for the update command. Backup, update, and restore share an installation lock. Wait for the running maintenance command to finish before starting another.

For LDAP installations, the tools create a private backup directory. They stop the gateway, frontend, API, LDAP and PostgreSQL, copy the stopped storage, and resume previously running services. The complete backup contains:

- `checkpoint/manifest.json` and `checkpoint/snapshot/` with PostgreSQL, LDAP MDB, LDAP authority and service configuration, gateway data and configuration, `.env`, and the generated Caddyfile. The snapshot checksums cover each payload file and bind the checkpoint identity, source revision, database name, and image IDs.
- `images.tar` with the exact seven service image IDs from the installation, and `images.sha256` with the archive checksum. Keep these together with `checkpoint/`.

For earlier installations, the backup directory contains:

- `database.dump`: a PostgreSQL custom-format dump of the complete database.
- `manifest.json`: the product version, source commit, UTC creation time, database and PostgreSQL versions, archive checksum, and restore-verification result.

The dump includes application rows, audit/history data, logically deleted rows, authentication data, and Prisma migration history. It does not include `.env`, Docker images, or the Git checkout.

## Consolidated initial schema

Fresh installations use the single `m0046/migration.sql` baseline. It creates
all 123 application tables in their final form, including SQL-only checks,
partial indexes, generated IDs, business-code sequences, functions and triggers.
There are no intermediate column/type/check alterations, renames, data backfills
or retired OKR tables. Final foreign-key attachment and sequence ownership are
resolved after the referenced tables exist. The complete migration is atomic.

The baseline registers the seven current official widget releases (initially
unapproved) and the default account-invitation lifetime. Administrator profiles,
role grants, required master data and optional localized samples are initialized
by the separate installer job, with the same behavior as the previous chain.

Existing migration histories must not replay this SQL. This source consolidation
supports a fresh installation, not an automatic transition from an older chain.
The `baseline-existing.mjs` maintenance helper verifies a backed-up installation's
current baseline and subsequent bundled migration names/checksums, accepting a
completed prefix before pending migrations are applied. It preserves history and rejects
older, unknown or unfinished histories; it no longer rewrites Prisma metadata.
Restore older backups with their matching source revision. Do not edit checksums
to conceal a history mismatch.

The v0.9.0 installer applies all 14 bundled migrations from `m0046` through
`m0059`. The personal-theme migrations are `m0047` and `m0048`. The LDAP
and common-credential migrations follow in `m0049` through `m0059`.

### Completed migration container

An LDAP checkpoint requires successfully completed `ldap-initialization` and
`migration` containers. The installer removes the migration container used for
initial setup, removes the initial administrator settings, and retains the
successful migration container recreated from the same image with the cleaned
configuration.

For an earlier v0.9.0 development installation with a missing `migration`
container, use the same installed source revision and Compose configuration.
Before continuing, verify the running product revision against the installation
record, compare the database's successful Prisma migration names and checksums
with that revision, and confirm that the locally selected migration image ID
matches the image recorded for the installation. Confirm the active database
and LDAP mounts and the absence of `INITIAL_ADMIN_*` from the environment file
and the resolved job environment. Stop if any of these checks is inconclusive.

From the verified checkout, recreate only the migration job and require its exit
code to be `0` before retrying the backup. These commands use the local image
and the existing service dependencies.

```sh
docker compose -f docker-compose.local.yml up -d --no-build --no-deps migration
docker wait sph-migration
```

## Restore a backup

The backup format determines the restore operation. Both formats invalidate restored sessions, password-reset tokens, and account invitations before returning the installation to service. Users must sign in again.

Windows PowerShell:

```powershell
.\scripts\restore.ps1 -BackupPath 'C:\projects\sph-backups\sph-0.1.0-YYYYMMDDTHHMMSSZ'
```

macOS or Linux:

```bash
./scripts/restore.sh /path/to/sph-backups/sph-0.1.0-YYYYMMDDTHHMMSSZ
```

The tool validates the backup and configured database name before asking for confirmation. To proceed, type the exact confirmation shown, such as `RESTORE equipment_db`.

For supervised automation, the expected database name may be provided explicitly. This does not bypass any archive or database validation:

```powershell
.\scripts\restore.ps1 -BackupPath 'D:\Protected\sph-backups\sph-0.1.0-YYYYMMDDTHHMMSSZ' -ConfirmDatabaseName 'equipment_db'
```

```bash
./scripts/restore.sh /protected/sph-backups/sph-0.1.0-YYYYMMDDTHHMMSSZ equipment_db
```

### LDAP checkpoint

Use a checkout with the checkpoint-capable Compose configuration and the same Docker platform as the captured images. The tool validates the image archive checksum and each snapshot file, then restores the data to new named volumes with the recorded ownership and permissions. It activates the recovered `.env` and Caddyfile, records the new volume selector in `.env`, and starts services from the captured image IDs. A running source installation must have the same database name.

In a fresh checkout, the restore command builds the checkpoint reader from the pinned Node image and the checkout's verification code. On Windows, it also builds the reader when the LDAP initialization container is absent or points to an image missing from the local Docker image store. Keep the pinned base image in the Docker cache or make it available through the configured image registry. A reader build failure stops the restore before services are stopped. A successful restore brings up the recovered configuration, so reserve its published ports before confirming the operation.

Keep the original volumes and the private configuration directory printed by the restore command until you verify the recovered system. If activation fails, the tool attempts to return to the previous configuration and running services. Failed recovery volumes are retained for diagnosis. Use a separate installation for periodic recovery tests so that its DNS, published ports, and test users are isolated.

### Earlier PostgreSQL dump

The tool verifies the PostgreSQL archive catalog and replaces the configured database. Restore with the matching pre-LDAP source and deployment configuration. If replacement fails after it begins, services remain stopped. Keep the backup unchanged, inspect the failure and `docker compose -f docker-compose.local.yml logs`, and correct the cause before retrying.

## Backup retention

The tools never delete successful backups. Establish a retention policy appropriate for the sensitivity and volume of your data. Periodically test recovery on a separate protected installation, and securely delete expired backup sets according to your organization's data-handling policy.
