# SME Portal Hub ( SPH )

[日本語版はこちら](./README_JA.md)

[![GitHub Release](https://img.shields.io/github/v/release/HidekiMorisaki/sph)](https://github.com/HidekiMorisaki/sph/releases) [![License](https://img.shields.io/github/license/HidekiMorisaki/sph)](https://github.com/HidekiMorisaki/sph/blob/main/LICENSE)

![SME Portal Hub](./docs/gallery/TitleImage.png)

SME Portal Hub (abbreviated as SPH) is a web-based system that enables small and medium-sized enterprises to build their own internal portal sites. It is being developed to streamline internal operations and bring company information together in one place through capabilities such as employee management, internal calendar creation and publishing, and various asset management functions.

> [!NOTE]
> SPH is currently under active development. It can be installed and evaluated, but some functionality remains incomplete. Existing features may also change substantially in future updates.

In v0.11.0, you can choose compact, standard or comfortable list spacing and adjust filters while a search is running. On phones, suggestions move to stay visible above the keyboard. You can also move dialogs and resize Gantt chart columns without dragging.

[What's new in v0.11.0](./CHANGELOG.md#v0110---2026-12-22)

## Main features

| Feature                                | Overview                                                                        |
| -------------------------------------- | ------------------------------------------------------------------------------- |
| Employee analytics                     | Analyze employees using multiple metrics                                        |
| Financial analytics                    | View charts showing published financial trends by branch and year               |
| Employee management and access control | Manage employee information and role-based access control                       |
| LDAP and shared sign-in                | [Use one employee credential for SPH and configured LDAP applications, and manage directory access in System Settings](docs/LDAP_Authentication.md) |
| Project management                     | [Manage hierarchical tickets, ticket panels, Gantt views, time entries and history, with Markdown descriptions and comments](docs/Projects.md) |
| Schedule and meeting invitations        | Manage personal and shared schedules, invitations, recurring events and changes to individual occurrences |
| Notifications                          | Check unread notifications and open the related event, request or ticket        |
| Work calendars                         | Define working days, holidays and working hours, and assign calendars to employees |
| Workflow forms and approvals           | [Design forms, submit requests, manage sequential approvals and retain submission history](docs/Workflows.md) |
| Teams, skills and engagements           | Manage teams, employee skills, clients and employee participation in engagements |
| Location management                    | Manage branches, rooms, and storage locations                                   |
| IT asset management                    | Manage IT asset records, assignments, returns, and change history               |
| License management                     | Manage software licenses                                                        |
| Book management                        | Manage bibliographic records, physical copies, reservations, loans, and returns |
| Master data management                 | Manage employee-related and other master data                                   |
| My Page and widgets                     | [Arrange clocks, calculators, notes and other widgets; create custom widgets with the SDK](docs/Widget_SDK.md) |
| Personal settings                      | Set time zone, display language and currency, and [choose a theme and list spacing for your account](docs/Themes.md) |

## Installation instructions

| Your goal                                              | Read this section                                                             |
| ------------------------------------------------------ | ----------------------------------------------------------------------------- |
| Try and evaluate the system                            | [Quick Start for Users](#quick-start-for-users)                               |
| Install on a server for access from other PCs          | [Installing on a server or another PC](#installing-on-a-server-or-another-pc) |
| Diagnose an installation problem                       | [Quick Start troubleshooting](#quick-start-troubleshooting)                   |
| Start or stop an existing installation                 | [Starting and stopping the system](#starting-and-stopping-the-system)         |

Financial figures use the [Bank of Japan Time-Series Data Search](https://www.stat-search.boj.or.jp/index_en.html) API for USD/JPY conversion. Monthly rates are stored in the database and are not automatically revised. If you install SPH and make it publicly available, review the [Bank of Japan API usage notice](https://www.stat-search.boj.or.jp/info/api_notice_en.pdf) and provide the required service notification before publication. The financial page displays the data source.
Optional installer samples include published financial periods and clearly marked
fictional exchange rates so the trends can be explored without a live API request.

## Quick Start for Users

### 1. Prerequisites

Git, Docker, and Docker Compose are required for installation. Install them beforehand and confirm that they work correctly.
Local-only installation uses host port `3000` by default. Internal HTTP uses the selected web port. A public HTTPS installation uses ports `80` and `443`, and internal HTTPS uses port `443`. The installer also checks loopback ports `5432` for PostgreSQL and `389` and `636` for LDAP and LDAPS. Confirm that the required ports are free.

### 2. Download

```bash
git clone https://github.com/HidekiMorisaki/sph.git
cd sph
```

### 3. Run the installer

| Platform      | Run from the downloaded folder                                    |
| ------------- | ----------------------------------------------------------------- |
| Windows       | Double-click `install.bat`, or run `.\install.ps1` in PowerShell. |
| macOS / Linux | Run `bash ./install.sh` in a terminal.                            |

The installer supports English and Japanese. After selecting the display language, follow the interactive prompts to install the system. The installer builds and starts the system, then shows the URL and sign-in instructions.

LDAP initialization sets up the shared credential store as part of installation. Access from LDAP applications is disabled by default. To enable it, configure directory access and certificate trust in [LDAP administration](docs/LDAP_Authentication.md). The web connection mode controls access to the SPH website.

> [!NOTE]
> At the "Sample data" prompt, select "2. Add" to automatically add sample data in the selected language. Use these samples to evaluate SPH.

## Installing on a server or another PC

Run the download and installer steps on the machine that will host the system.
Choose a connection mode in the installer:

| Mode           | URL and certificate                                                                                                 | Network and trust requirements                                                                                                                                                                                                                 |
| -------------- | ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local only     | `http://localhost:3000` by default                                                                                  | Available only from the PC where SPH is installed. The web port binds only to that PC's loopback interface.                                                                                                                                    |
| Internal HTTP  | `http://` followed by the server's private IPv4 address and optional web port                                       | Allow access only from devices on the local area network. All traffic, including passwords, session cookies, and employee and asset data, is unencrypted, but no server certificate is required.                                               |
| Internal HTTPS | Your internal `https://` hostname, with a certificate issued and renewed by the built-in Caddy CA                   | Allow access only from devices on the local area network. Client devices must be able to reach TCP `443` on the server. An administrator must securely distribute the exported CA root certificate to each client and configure it as trusted. |
| Public domain  | Your `https://` domain, with a Let's Encrypt certificate obtained and renewed automatically by the built-in gateway | Point public DNS to this server and make TCP `80` and `443` reachable from the internet. During installation, you must enter an ACME contact email address and accept the Let's Encrypt subscriber agreement.                                  |

For the internal HTTPS mode, the installer exports the public CA root certificate to `.runtime/ca/root.crt`. Verify the certificate's identity on the server before distributing it to client devices through your organization's certificate management process. The CA private key is stored in Docker's `gateway_data` volume. Include the `gateway_data` volume in backups: losing it changes the CA and invalidates existing trust. Certificates are renewed automatically while the CA data persists.

For the public mode, verify DNS and firewall access before installation. Certificate issuance requires an internet-reachable domain and ports `80`/`443`; the installer checks DNS and waits for the HTTPS health endpoint. If it stops, inspect `docker compose -f docker-compose.local.yml logs gateway`, correct DNS/firewall reachability, and resume with the recovery instructions below. The ACME provider's [subscriber agreement](https://letsencrypt.org/repository/) applies.

Connection settings are saved in `.env` as `GATEWAY_TLS_MODE`, `GATEWAY_HTTP_PUBLISH`, `GATEWAY_HTTPS_PUBLISH`, `APP_ORIGIN`, `HTTP_PORT`, and `CORS_ALLOWED_ORIGINS` (plus `ACME_EMAIL` for a public domain). After changing them, regenerate `.runtime/gateway/Caddyfile` with `node scripts/install-maintenance.mjs gateway-config`, then run `docker compose -f docker-compose.local.yml up -d --build --no-deps api frontend gateway`. Do not edit the generated Caddyfile independently of `.env`.

## Quick Start troubleshooting

### The installer stopped

The installer is for new installations only. Existing `.env` files, SPH containers, or the `sph-db-data` volume cause it to stop without replacing them. For an existing installation, use the normal start, update, or recovery procedures.

Installation failures report the stopped stage, the failed operation or detected condition, and the next checks to make. Docker's raw output is suppressed because it can contain credentials. When the underlying cause is unknown, the message says so; suggested checks are not a diagnosis.

If a new installation failed after saving `.env`, retain that file, `.runtime/gateway/Caddyfile`, database storage, and the `gateway_data` volume. Resolve the prerequisite or startup problem, then run `docker compose -f docker-compose.local.yml up -d --build --wait --wait-timeout 300` from the repository root and check service status below. If the Caddyfile is missing, regenerate it with `node scripts/install-maintenance.mjs gateway-config` first. In internal mode, export the public CA root again with `docker cp sph-gateway:/data/caddy/pki/authorities/local/root.crt .runtime/ca/root.crt`. If no configuration or SPH storage was created, rerun the installer. Never generate a replacement encryption key for encrypted data. Keep `.env` protected and back it up separately from the database.

After recovering startup, finish the removal of initial setup credentials. Remove only `INITIAL_ADMIN_*` lines from `.env`, retaining the database password and encryption key. Recreate `db` and `api` with `docker compose -f docker-compose.local.yml up -d --no-build --no-deps --force-recreate --wait --wait-timeout 300 db api`, then remove the completed migration container with `docker compose -f docker-compose.local.yml rm -f migration` and verify the application responses below. If `.env.install-clean` remains, keep it protected until recovery is complete, then securely remove this temporary file. It may contain credentials.

### Verify the installation

The local startup order is database readiness → successful migration → API readiness → frontend → gateway. `GET /v1/health` checks the API process and configuration; `GET /v1/readiness` additionally checks the database, authentication schema, session write permissions and unfinished migrations.
Readiness returns only a generic 200/503 JSON result, with caching disabled.

The frontend waits for `/v1/readiness` at `API_INTERNAL_ORIGIN` before listening. This applies to both Docker images and `npm start`; set that server-only origin when running outside Compose. Migration remains a separate job.
The sign-in page also checks readiness through the public `/v1/readiness` route and validates the session before showing the form. It displays a startup message, switches to an unavailable message after 30 seconds, and retries automatically.
A dependency failure during sign-in returns to this waiting state without replaying credentials.
If services are hosted separately, route `/v1/*` to the API on the same public origin and run migrations successfully before releasing the API.

Show all containers, including the one-time migration container:

```bash
docker compose -f docker-compose.local.yml ps -a
```

The expected state is:

- `db`, `api`, `frontend`, and `gateway` are running.
- If present, the one-time `migration` container has exited with status code `0`.

If startup is still in progress or a service failed, inspect the logs:

```bash
docker compose -f docker-compose.local.yml logs migration
docker compose -f docker-compose.local.yml logs api frontend gateway db
```

Verify the API through the gateway. For local mode, replace the example port if changed:

```bash
curl http://localhost:3000/v1/health
```

Windows PowerShell users can run:

```powershell
Invoke-RestMethod http://localhost:3000/v1/health
```

A successful response reports that the `equipment-api` service is healthy. For HTTPS modes, use the configured `https://` application URL instead. In internal mode, first trust `.runtime/ca/root.crt` on the checking device.

### The web page does not open

Check that all long-running services are running and healthy:

```bash
docker compose -f docker-compose.local.yml ps -a
docker compose -f docker-compose.local.yml logs gateway frontend api
```

Also confirm that the selected web port is not already used by another application.

### The migration container failed

Review its logs:

```bash
docker compose -f docker-compose.local.yml logs migration
```

Common causes include missing or invalid `INITIAL_ADMIN_*` values, an initial password that does not meet the strength requirements, or employment type and branch names that do not match the initial master data.

After correcting `.env`, rerun:

```bash
docker compose -f docker-compose.local.yml up -d --build
```

### A port is already in use

Local mode binds the gateway to host loopback port `3000` by default; HTTPS modes bind ports `80` and `443`; internal HTTP binds the selected port on the server's private IPv4 address. PostgreSQL binds only to host loopback port `5432`.
Free the required ports before installation. For an existing local installation, change `HTTP_PORT`, `GATEWAY_HTTP_PUBLISH`, `APP_ORIGIN`, and `CORS_ALLOWED_ORIGINS` together, then regenerate the gateway configuration as described above.

### Bind mounts do not work

Some Docker environments cannot reliably bind-mount projects stored on removable drives. Move the repository to an internal drive, such as `C:\projects\sph`, and start the system again.

## Starting and stopping the system

View service status:

```bash
docker compose -f docker-compose.local.yml ps -a
```

Follow logs:

```bash
docker compose -f docker-compose.local.yml logs -f
```

Restart the application:

```bash
docker compose -f docker-compose.local.yml restart
```

Stop and remove the containers while preserving database data:

```bash
docker compose -f docker-compose.local.yml down
```

Start the existing installation again:

```bash
docker compose -f docker-compose.local.yml up -d
```

The PostgreSQL, LDAP and gateway named volumes are retained by `docker compose -f docker-compose.local.yml down`. Keep the volume selection recorded by the restore tool if you have recovered to new volumes. Do not add the `--volumes` option unless permanent data removal is intentional and a suitable backup exists.

<a id="upgrading-to-the-latest-version"></a>

## Backup, update, and restore

Run the maintenance commands from the installed Git checkout. Use `scripts/backup.ps1` or `scripts/backup.sh` for a standalone backup. With LDAP, the backup includes PostgreSQL, the LDAP directory, deployment settings, keys, and the corresponding Docker images. Store it with restricted access.

For an installation on a supported update path, `scripts/update.ps1` or `scripts/update.sh` verifies a backup before updating from the configured Git upstream. The maintenance guide covers update prerequisites, the first update from a pre-LDAP installation, and recovery to new volumes. Read the guide before changing an existing installation.

[Backup, update, and restore guide](docs/Backup_Update_and_Restore.md) · [Release history](CHANGELOG.md)

## Gallery

These screenshots show v0.11.0 in dark mode with fictional sample data.

### Dashboard
![Employee analytics](./docs/gallery/EmployeeAnalysis_en.png)
![Financial trends](./docs/gallery/FinancialTrends_en.png)

### Schedule
![Schedule](./docs/gallery/Schedule_en.png)

### Work calendars
![Work calendars](./docs/gallery/WorkCalendars_en.png)

### Employees
![Employees](./docs/gallery/EmployeeList_en.png)

### Projects — ticket panel
![Project ticket panel](./docs/gallery/ProjectTicketPanel_en.png)

### Projects — Gantt chart
![Project Gantt chart](./docs/gallery/ProjectGantt_en.png)

### System Settings — LDAP
![LDAP directory and connection settings](./docs/gallery/LdapSettings_en.png)

### Personal settings — themes and list spacing
![Theme and list spacing options in Appearance](./docs/gallery/PersonalThemes_en.png)

## Acknowledgements

### Design

The UI design was inspired by [Gentelella v4 - Free Admin Dashboard Template](https://github.com/colorlibhq/gentelella). We are grateful to the Gentelella contributors—and to all developers who generously make high-quality design templates available to the community at no cost.

### Libraries

We also thank the contributors to the libraries and font used for barcode scanning, PDF reports, and image processing:

- [Quagga2](https://github.com/ericblade/quagga2): Reads ISBN barcodes through the browser camera. Notices for the browser bundle and its included modules are preserved in [the bundled licenses](./frontend/static/vendor/quagga2-1.12.1/LICENSES.txt); see [ISBN camera scanning](./docs/ISBN_Scanner.md) for source and version details.
- [jsPDF](https://github.com/parallax/jsPDF): Generates PDF reports in the browser.
- [Noto Sans JP](https://github.com/notofonts/noto-cjk): Provides the font embedded in English and Japanese PDF reports. See the [font source and transformation record](./frontend/static/fonts/README.md) and [SIL Open Font License](./frontend/static/fonts/OFL.txt).
- [pngjs](https://github.com/pngjs/pngjs) and [jpeg-js](https://github.com/jpeg-js/jpeg-js): Process avatar images and book covers. License texts and copyright notices are linked in [the image processing license record](./docs/licenses/README.md).

See [third-party license records](./licenses/README.md) for component-specific license texts, notices, and source records. These acknowledgements complement the applicable license and redistribution requirements.

### APIs

We use the following external APIs and public data sources. We thank their providers for making these services and data available.

- [zipcloud Postal Code Search API](https://zipcloud.ibsnet.co.jp/doc/api): Looks up Japanese address candidates from postal codes.
- [Zippopotam.us API](https://zippopotam.us/): Looks up U.S. address candidates from ZIP codes.
- [GeoNames](https://www.geonames.org/): Supplies the underlying postal code data used by Zippopotam.us. See [postal address data sources and usage conditions](./docs/Postal_Address_Data_Sources.md).
- [openBD](https://openbd.jp/): Provides bibliographic details and available book covers for ISBN lookup in the book catalog.
- [Bank of Japan Time-Series Data Search API](https://www.stat-search.boj.or.jp/index_en.html): Retrieves monthly average USD/JPY exchange rates for converting financial figures. The Bank of Japan does not guarantee the content of SPH.
- [Cabinet Office of Japan public holiday data](https://www8.cao.go.jp/chosei/shukujitsu/gaiyou.html): Supplies the public CSV data imported into Japanese work calendars.
- [U.S. Office of Personnel Management (OPM) federal holiday data](https://www.opm.gov/policy-data-oversight/pay-leave/federal-holidays/): Supplies the public iCalendar data imported into U.S. work calendars.
- [GitHub Releases API](https://docs.github.com/en/rest/releases/releases): Checks for newer published versions on the System Information page.

Local source development requires `node vendor/npm/prepare.mjs` before dependency installation. See [reviewed toolchain instructions](vendor/npm/README.md). Docker builds use the committed lockfile extractor and Node tasks without npm.
