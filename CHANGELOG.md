# Changelog

[日本語版はこちら](./CHANGELOG_JA.md)

User-facing changes to SME Portal Hub are documented below by release.

## [v0.12.0] - 2027-01-01

### New features

- Open the command palette from the top bar or press Ctrl+K or Command+K to find pages and actions in English or Japanese.
- Search the command palette for employees, IT assets, books, projects and tickets you can view. Open a result to see details or select “Show more” to browse all matches in a category.
- Choose which columns to show and in what order on lists such as employees, IT assets and books. Your settings carry over when you change browsers or switch languages.
- Resize list columns by dragging, using the keyboard or entering a width. Pin the first column to keep it in view as you scroll horizontally.
- When you return to a list after viewing or editing an item, your search and position are restored. If the original row is gone, focus moves to a nearby row.
- Select employees or books on the current page to copy their CSV fields or export just those rows to CSV.
- Star pages and saved filters to open them from the sidebar. You can also revisit your 10 most recent pages or clear your history across devices.
- In employee, IT asset and ticket lists, you can open details on the right and select another row to compare records without leaving the list.
- On My Page, use Work cards to choose and arrange today’s schedule, pending approvals, assigned tickets, recent pages, assets to review and unread notifications.

### Bug fixes

- Updated dependencies to include security fixes. The ISBN camera scanner now uses Quagga2 1.13.0, which bundles Lodash 4.18.1.
- Updated SvelteKit, its Node.js adapter, Svelte, the LDAP client and a migration tool dependency to address security issues.
- Updated the OpenTelemetry exporters in the gateway to fix issues with sensitive data in error logs, lost telemetry and stalled retries.
- Fixed a problem on short screens where tabs covered the Close scanner button or the scanned ISBN in the Add book form. Use the info button beside ISBN for lookup instructions.

## [v0.11.0] - 2026-12-22

### Existing feature improvements

- Updating a search no longer restarts the delay when earlier results arrive. Closing employee details or leaving employee analytics stops pending data requests.
- Updated colors and spacing in Projects and notifications. Gantt dates and ticket due dates are easier to read, and the attachment field now fits on mobile screens.
- On touchscreens, dates and multiple options are easier to select. Pickers adjust to the space above the on-screen keyboard.
- Move dialogs, adjust Gantt and workflow column widths, and position or resize workflow fields without dragging.
- Click or tap a handle to reorder list items and widgets without dragging.
- Keyboard focus is easier to see, and help popovers close when focus moves on. Help popovers stay beside their buttons when the page layout changes. The interface respects your reduced motion setting.
- Server information now separates usage from total capacity, and the notification menu closes when keyboard focus moves outside it.
- The widget editor’s JSON import button, SDK guide and storage guide now use the display language, including Markdown downloads.
- Made management codes and asset status easier to scan, aligned license renewal times with contract status and highlighted book titles.
- Made it easier to distinguish primary and secondary employee assignments and to read team sizes, skill names, client contacts and contract dates in lists.
- Made it easier to add the first widget, locate today and the current time, and read empty request lists and annual work calendar totals.
- Sign-in supports Japanese and English. Account setup shows password requirements before you type.
- Find system settings by name and compare theme colors before selecting a theme in personal settings.
- Ticket panels put titles first and flag overdue work. Gantt dates, EVM figures, comments and history are easier to compare.
- Forms reveal the first error across tabs. Employee forms highlight changes and let you jump between sections.
- Choose compact, standard or comfortable list spacing in Appearance. Your choice follows you across browsers.
- Collapsed search panels show active criteria.
- Grouped the unassigned asset count, date and branch scope together and added visual comparisons by type and branch.
- Added revenue, net profit and margin for the selected end year, plus annual figures and changes in net profit.
- Grouped employee metrics by reference date and reporting period for easier comparison.
- Updated filter and list error messages and added Japanese account setup instructions. Employee analytics and PDF reports now show the reporting dates and use the correct Japanese unit for years of service.

### Bug fixes

- Fixed employee and skill forms that showed unavailable editing, saving or deletion actions as enabled. Employee forms now show the correct branch and current role.
- Fixed an error when opening the change history of a storage location.
- Updated BusyBox, Kerberos and the Go library used by gosu. The gateway now uses go-jose v4.1.9 exclusively to address vulnerabilities in token and certificate handling.

## [v0.10.0] - 2026-12-12

### New features

- Issue named API keys in Personal settings. A single key can read multiple selected resources, including employees, IT assets, books, projects, and tickets, within your current permissions. When issuing a key, you can allow create, update, and delete operations individually. Changes made with a key are recorded in the audit log.
- System administrators can explicitly allow API keys on a verified internal HTTP connection from System settings.
- Replace or revoke your own API keys in Personal settings. Replacing a key revokes the old key immediately.
- In an emergency, system administrators can revoke an employee’s API key through the administration API. The revocation is recorded in the audit log.

### Existing feature improvements

- Updated Node.js to 22.24.0 and Go to 1.26.12, and applied security fixes to OpenSSL and BusyBox in the Alpine 3.24 container images.
- When restoring a backup on Windows, SPH can build a checkpoint reader from a pinned Node.js image if the previous LDAP initialization image is missing. This allows SPH to verify and restore the backup.
- When you restore a backup, SPH revokes any active personal API keys in the restored data before services resume. Issue new keys to reconnect your integrations.

## [v0.9.0] - 2026-12-02

### New features

- Employees can use the same credentials to sign in to SPH and connected LDAP applications. LDAPS sign-in was verified with Redmine and Nextcloud in test environments. External Kerberos integration is available as an option.
- Under System settings → LDAP, administrators can manage directory access, published attributes, groups, POSIX accounts, and search accounts limited to the operations an application needs. Maintenance commands apply limits for search results, search time, concurrent connections, and page size. They also renew service certificates using the existing certificate authority and issue or revoke client certificates.
- LDAP installations can back up PostgreSQL and the LDAP directory together with their configuration, keys, and service images. Restore verifies the backup and brings the services back with new volumes.
- Choose and preview the Default, Dark2026, or Warm2026 palette in Personal settings. SPH saves the palette per account and starts existing accounts with the gray Default palette. Browser controls and scrollbars follow the chosen light or dark mode from the first page load.

### Existing feature improvements

- Updated security packages used by the gateway and container runtime. New installations and updates use the same pinned setup image.
- LDAP automatically removes request records after they are no longer needed to reject duplicates.
- On phones, open a record's details and use its row actions independently. The top bar gives the current page name priority, and search hints and empty selections are easier to read.
- Place workflow form components in specific cells without dragging. In the horizontal daily schedule, use arrow keys to move between time slots and Tab to advance to the next control.
- Improved spacing between stacked cards in dialogs, including the project budget editor and team member settings.

### Bug fixes

- Fixed LDAP-aware backups and updates failing immediately after a fresh installation. Fixed checkpoint creation on native Linux hosts with the default Docker runtime restrictions.
- Sign-in attempts during LDAP credential changes receive the standard invalid-credentials response and count toward the sign-in limit.
- Fixed the installer failing its connection check after services started in local-only mode on Linux.
- Fixed keyboard focus escaping the employee create and edit dialogs. The collapsed sidebar keeps accessible link names, and a skip link takes users directly to the main content.

## [v0.8.0] - 2026-11-15

### New features

- Added monthly earned value management (EVM) to projects. Monthly budgets, standard hourly rates, time entries, expenses and evidence-based progress produce planned value (PV), earned value (EV) and actual cost (AC), with variance, efficiency and completion forecasts. Baselines and confirmed reports retain versions and correction history, with project-specific charts.
- Added code block titles in project descriptions, ticket descriptions and comments. Write :title after the language name to show the title in the code header.
- Added a Child tickets card to ticket details, with direct child creation using a fixed project and parent, and return to the parent after saving or cancelling.
- Added a History tab to ticket details for updates and related operations, including comments, checklists, time entries and attachments. Description changes show added and removed lines in the original Markdown.

### Existing feature improvements

- Migrated to SvelteKit 3.2.0 and incorporated security fixes in the related web toolchain.
- Updated Node.js to 22.23.5, PostgreSQL to 16.16 and Go to 1.26.11, and incorporated security fixes in gateway dependencies and OS packages.
- Improved the database startup user-switching helper (gosu) to reject oversized user and group entries.
- Changed project and ticket descriptions and comments to Input/Preview tabs. Ticket creation and editing, and comment creation and editing, now provide a searchable Users to notify field for selecting multiple recipients.
- Moved Generate invitation link from the employee editor to the employee detail footer.
- Made the validity period of employee invitation links configurable in System settings.
- Unified the code, email address, invitation link and password copy buttons with a shared copy icon.
- Enabled Not set searches for ticket start and due dates and other optional search dates, including retirement, disposal, contract and book-copy purchase dates.
- Made project history details always visible and removed the collapse controls and Changes heading.
- Extended optional installation data with two description revisions and status, comment and checklist history. Tickets in all three projects demonstrate description differences.
- Discontinued the blitz.cloud distribution and removed its installer, deployment configuration and installation instructions. Use the standard Docker installation.
- Consolidated fresh-install database migrations into a single baseline that creates the final tables, columns and constraints directly.

### Bug fixes

- Fixed reopening schedule details from the same notification after closing them.
- Prevented schedule notifications from being marked as read before detail rendering completes or when detail loading is cancelled or superseded.
- Fixed duplicate notification requests when focus or visibility changes occur while a request is in progress.
- Fixed workflow list searches failing when a template filter is selected.
- Fixed missing vertical padding around calendar names in the desktop work-calendar selection list.

## [v0.7.0] - 2026-11-01

### New features

- Added project management with hierarchical ticket management, ticket panel and Gantt views, time tracking, history and other features. Project descriptions, ticket descriptions and comments support Markdown editing and live previews, with pasted and stored images, 193 code formats, language selection and copying, and automatic links to accessible project and ticket IDs.
- Added shared header notifications with unread counts, read controls and links to the relevant event. Private details are resolved using current access permissions.
- Added schedule management with meeting invitations, recurring events, per-occurrence changes and copying events into new drafts.
- Added workflow management with a designer for creating templates (application forms) using drag-and-drop components and grouping, sequential approvals, returns, comments, attachments, linked notifications and immutable submitted versions. Create templates from System settings.

### Existing feature improvements

- Standardized empty search selections as Any and added Not set for optional selections.
- Moved the account menu from the sidebar footer to the right of the header theme toggle. A profile image or person icon replaces the visible name and role, with access to My Page, Personal settings and Sign out.
- Unified drag-and-drop handles with six-dot icons arranged in two columns of three, clearly distinguishing reordering from the hamburger icons used to collapse menus.
- Added tax-inclusive purchase amount entry for IT assets, individual book copies and license contracts. Zero is allowed for free transfers. Book forms prefill available prices and estimate domestic tax-exclusive JPY prices at 10% tax. Amounts can be edited manually.
- Remember the selected saved filter for employees, books and IT assets per user in the same browser, and restore its latest conditions on the next visit.
- Added confirmation and bulk returns of IT assets and books when retiring or deleting employees, with date selection and future deletion scheduling, changes and cancellation. Retirement or deletion is blocked while assets remain unreturned.
- Added tabs to some modals to make information easier to review.
- Organized license contract, IT asset, book, role, branch, team and client detail modals into tabs.
- Renamed the English label for client engagements from Projects to Engagements as part of introducing the Projects group.

### Bug fixes

- Fixed the widget review preview so display size selections change its width and height while retaining the chosen design.
- Standardized text sizes in shared search dates, tickets, schedules, notifications and financial charts so inputs and event text remain readable on phones.
- Fixed excess space below the book editor footer when selecting Purchase requests or Copies and loans tabs.
- Fixed the lower edges of Change cover and Refresh openBD details buttons being obscured in the book editor.
- Fixed notification borders being obscured by sticky tab backgrounds in detail and edit modals.
- Fixed an issue where clicking Home in the hamburger menu briefly displayed the system startup screen.
- Enabled system administrators to edit the branch administrator role's name, notes and permissions, and delete it when unassigned. Branch operation scopes and system administrator role protection are preserved.

## [v0.6.0] - 2026-10-23

### New features

- Added widgets that system administrators can approve for use on My Page. The official catalogue includes World clock, Calculator (Standard), Calculator (Programmer), Notes, Timer, Stopwatch and Unit converter, with size selection, multiple instances and drag reordering.
- Added a widget SDK and code editor for custom HTML, CSS and JavaScript widgets, with private drafts, isolated previews, JSON distribution and administrator approval. All seven official widgets use the same SDK.
- Added Simple search, Advanced search and personal Saved filters to IT assets, including type, branch and unassigned filters and conditions inherited from Asset Overview.
- Added Asset Overview to the Dashboard group, with unassigned IT asset totals by type and branch and links to matching assets, excluding disposed assets.
- Added ISBN barcode scanning with PC and smartphone cameras to fill the ISBN and look up book details during registration.

### Existing feature improvements

- Improved the installer with preflight checks for write access, Docker, disk space and memory, plus guidance and confirmation before continuing when resources may be insufficient. Messages, questions, choices and default values are distinguished by color, and aligned progress bars show both stage and overall percentages.
- Height limits for modal windows now follow the available viewport. Long content uses as much screen height as possible, with vertical scrolling only when content exceeds the available height.
- Unified license, master management, system settings and personal settings pages with tabs that remember and restore each user’s selection.
- Improved smartphone layouts throughout the application.
- The System information page now remembers each user's selected tab in the browser and restores it on the next visit or reload.
- Updated the pinned Prisma transitive dependency mysql2 to 3.24.6.
- Updated the PostgreSQL connection library pg to 8.23.1.
- Updated Prisma CLI, Client, and the PostgreSQL adapter to 7.10.1.
- Role settings now automatically include supporting permissions required by selected operations and make operation permissions and scopes easier to review. Unused operation permissions have also been removed.
- Action buttons for employees, IT assets, books, licenses and settings now reflect the user’s operation permissions, scope and the state of the target data.
- Limited failed sign-in attempts by account and source, shared across API instances and restarts. The sign-in page explains the restriction and shows the remaining wait.
- Restricted changes, deletion and invitation reissue for employees with system management permissions to system administrators. Changes that would leave no active system administrator are also prevented, including scheduled departures, role changes and concurrent operations.
- Unified permission and scope checks for IT asset credential changes, including changes made during asset creation, editing and moves. Failed authorization no longer allows partial changes to be saved.
- Aligned branch administrator permissions for catalogue and inventory viewing, title registration, personal reservations and purchase requests, and management of physical copies and loans within their branch. Purchase management checks both operation scope and branch principal or deputy requirements.
- Fixed IT asset master reordering to check master management operation permissions, allowing authorized business administrators to reorder entries.
- Team deletion now checks membership removal and employee viewing permissions and scopes for every active member. Deletion is rejected for the entire team when any member is outside the permitted scope.

### Bug fixes

- Kept the sign-in form hidden until the API and database are ready, with automatic retry during startup. Local Docker now starts the frontend after API readiness and publishes through the gateway after both are healthy.
- Updated frontend esbuild to 0.28.2 with the Windows development server file access security fix.
- Updated API and frontend Vite to 7.3.7 with development server security fixes.
- Kept Caddy 2.11.7 and rebuilt the gateway with Go 1.26.10, HTTP/2 security fixes and updated CA certificates.
- Applied the Alpine zlib security fix to the Docker environment.
- Updated PostCSS to 8.5.30, including security fixes for CSS processing and its nanoid dependency.
- Updated Svelte to 5.57.2 to address vulnerabilities affecting server-side rendering and related processing.
- Updated SvelteKit to 2.70.3 and its devalue dependency to address frontend security vulnerabilities.
- Updated the SvelteKit cookie dependency to 0.7.2 with stricter cookie field validation.
- Updated source-map-js to 1.2.2 to address denial of service when processing malformed source maps.
- Moved JavaScript and CSS preload hints into HTML to prevent page reload failures on reverse proxies with small response-header limits.
- Fixed the role editor in System settings appearing behind the fixed header.
- Aligned sign-in, sessions, invitations and administrator protection with the Japanese retirement date, stopping access at midnight.
- Prevented caching of protected API responses, including authentication and error responses.
- Rejected IDs outside the database integer range before querying, avoiding internal errors for invalid IDs.


## [v0.5.0] - 2026-10-18

### New features

- Added the Business Management group for managing teams, skills, clients and projects. Employees can belong to multiple teams across departments and branches.
- Added Simple search, Advanced search, and Saved filters to the Employees page. Save frequently used search conditions as a filter, then click its name to run the search again.
- Added provisional license management for software licenses.
- Added a Book management page for introducing books to employees and managing reservations, loans and returns for company-owned books. Employees can also register books and request new or additional copies for their own branch. Branch principals and deputies manage approval and ordering, and requests are completed automatically when linked physical copies are registered.
- Added current CPU and memory measurements with history for the last hour, 24 hours and 7 days, plus current DB filesystem free space and database size, to System information. Display period and refresh interval (1, 5 or 10 minutes) are saved and restored. Only monitoring data refreshes automatically.
- You can now upload a profile picture from Personal settings.

### Existing feature improvements

- In employee forms, personal profile settings, and branch forms, you can now select Japan or the United States and use a postal code to look up and select an address. The lookup uses the [zipcloud API](https://zipcloud.ibsnet.co.jp/doc/api) for Japan and the [Zippopotam.us API](https://zippopotam.us/) for the United States. You can still enter the address manually if lookup is unavailable.
- Branch responsibility and IT asset assignee histories now display current employee names from stored IDs. Names in branch responsibility history open employee details, with return to the original history position.
- Replaced the default Svelte favicon with an SPH favicon. Supports SVG, 16/32/48px ICO, and a 180px PNG for the Apple home screen.
- Added an asset type selector beside search in the IT asset list. Your selection is retained when you navigate between pages.
- Employee names in the IT asset list, details, and change history now open employee details.
- Replaced row action kebab menus on data list pages with edit and delete icons in detail headers. Work calendar actions also appear as icons in the calendar summary.
- Changed some buttons to icons.
- Refreshed the sidebar icons.

### Bug fixes

- Fixed sign-in from a bookmarked page navigating to the home page instead of the bookmarked URL.
- Fixed protected pages briefly appearing for users who are not signed in. Sessions are now verified before rendering, including during page navigation after a session expires or is invalidated.

## [v0.4.0] - 2026-10-11

### New features

- System administrators can now add and delete roles freely. Permissions for newly added roles can be configured freely, except for the System Administrator and Branch Administrator roles.
- Added Branch Administrator as a default role. Its initial permissions allow management of employees, locations, IT assets, financial periods, and more within the assigned branch. The Branch Administrator role's permissions cannot be changed in System settings.
- Added internal HTTP, internal HTTPS, and public domain installation modes.
- You can now choose a display currency in the Localization section of personal Settings.
- Added JPY/USD amount conversion using exchange rates from the [Bank of Japan Time-Series Data Search](https://www.stat-search.boj.or.jp/index_en.html) API.
- Added a business performance analysis page. Entering amounts in Business performance visualizes business performance. You can choose whether to make business performance public or private. The visualization uses STRAC charts.

### Existing feature improvements

- Editable roles now support selecting permissions for individual operations. As part of this change, employees can be assigned only one role each.
- Added a branch selector beside search on the Employees page. You can select multiple branches, and the selection is restored when you return to the page. Branch names are no longer included in text search.
- In the Roles section of System settings, you can now click a role name to view the permissions assigned to that role.
- Improved the Roles section of System settings to show each role's assignment count as a badge.
- In Locations, you can now click the primary or deputy responsible person's name in a branch detail modal to view that employee's details.

### Bug fixes

- Fixed missing input examples in the profile section of the Settings page.
- Fixed an issue where opening an invitation link showed the sign-in page instead of the password setup form.

## [v0.3.0] - 2026-10-07

### New features

- System administrators can now choose operation permissions for each existing role.
- You can now enter Notes when creating or editing records that have a detail view. The entered Notes are available in the detail view.
- Added automatic imports of U.S. federal holidays from the Office of Personnel Management (OPM) when creating or refreshing Work calendars.

### Existing feature improvements

- Added average age to employee analytics. You can view it on the dashboard.
- Operating system vendors now have their own master list. Choose a vendor when registering an OS, and manage vendor names separately from asset manufacturers.
- Improved search in data list pages.
- Optional installer samples now attempt to import the current year's Japanese Cabinet Office and U.S. OPM holidays. If a source is unavailable, the other samples are installed and the installer tells you to refresh the affected Work calendar after signing in.
- Adjusted font sizes throughout the system to make text easier to read for people with age-related vision changes.
- Consolidated master management from 12 pages into 3 pages to make it easier to maintain. You can also change the order of master records by dragging them.
- Added page navigation links above data lists so consecutive page changes no longer require moving the pointer between the top and bottom of the list.
- Moved System information from System settings to its own page.
- Removed Website and Blog from the social links you can add in Settings, and added Threads, Bluesky and Mastodon.
- Standardized the display style of informational, warning, and error messages throughout the system.
- Work calendars were changed to show only calendars assigned to the signed-in user. However, system administrators always see all calendars.
- IT asset employee assignment choices now show names alongside employee codes, making it easier to distinguish employees with the same name.

### Bug fixes

- Fixed date pickers and employee department/position menus being hidden by form modal footers.
- Fixed new installations failing during database initialization when `install.ps1` is run from PowerShell 7.5 or later.
- Fixed the Windows backup, update, and restore scripts failing in Windows PowerShell 5.1.
- Fixed the External links table heading becoming cramped on narrow screens.
- Fixed employee ID changes failing under certain conditions.
- Updated API dependencies to address known high-severity security advisories.
- Fixed the sidebar flickering during page navigation.

## [v0.2.1] - 2026-10-05

- Fixed Japanese holiday names remaining in Japanese when English is selected as the display language.
- Fixed a bug that required HTTPS for some data registration actions even when the system was running on localhost.

## [v0.2.0] - 2026-10-03

- Added guided English/Japanese installers for Windows, macOS and Linux, with optional fictional sample data for evaluation.
- Added English/Japanese display across major pages, shared navigation and master management.
- Added an employee dashboard for headcount, age groups and turnover, with PDF export of summaries and charts.
- Added IT asset network details and encrypted password management, including a Server Administrator role and reauthentication before password display.
- Added options to include retired and deleted employees in lists and CSV exports, with read-only details for deleted employees.
- Improved updates and restores for existing installations with verified backups and encryption key checks.

## [v0.1.0] - 2026-09-30

- Initial development release.
- Product version and release information for administrators.
- Verified full-database backup, guided update, and disaster-recovery tools for Windows, macOS, and Linux.
- Public repository link in System settings.
