# Personal list columns

Use **Display columns** to select and reorder fields. The final identifier stays visible.
Restore defaults changes the draft. Save applies it, and Cancel discards it. The same
employee sees the same choices after a language change or in another browser. Column
settings do not replace saved searches, change export permissions or give access to
additional records.

Drag the right edge of a column heading or focus the grip and use the left
and right arrows (10 pixels, or 50 with Shift). Home and End select 64 and
2,000 pixels. Escape cancels a drag. Double-click or press Delete to restore
automatic sizing. Save commits the new widths and Cancel discards the changes.

In **Display columns**, enter a whole width in pixels or clear the field for
automatic sizing. **Pin first column** follows the first visible field after
reordering. If less than 160 pixels would remain for other columns, pinning
pauses until there is room. Mobile cards retain the selected fields without
applying table widths. Gantt has its own browser-specific width.

## Resources and permissions

All three resources support GET and PUT with a browser session. The API validates
the current employee, permissions and context on each request. Personal API keys
cannot call these resources. PUT requires the same origin and an `x-settings-owner`
header equal to the decimal employee ID from GET. The server determines ownership
from the session. Both methods return private, non-cacheable JSON.

| Path under `/v1/personal-settings/` | Version | Storage in `employee_settings` |
| --- | --- | --- |
| `list-preferences/{screen}` | 1 | `list_preferences`, keyed by screen |
| `project-columns` | 2 | `project_columns` |
| `project-ticket-columns` | 3 | `project_ticket_columns` |

The general resource accepts the following screens. A list's read permissions are
required for both methods. The five Projects screens, including the two dedicated
resources, also require `projects.preferences.update` for PUT. No business record
is changed by saving a layout.

| Screen | Required access | Keep at least one |
| --- | --- | --- |
| employees | employees.read within scope. teams requires teams.read | employee |
| assets | assets.read within the storage branch scope | assetTag |
| books | books.read | name |
| workflows | workflows.read within the existing request scope | title |
| teams | teams.read. memberCount requires employee access and follows its branch scope | name |
| teamMembers | teams.read, scoped employees.read and an active team | employeeCode, lastName |
| skills | skills.read | name |
| clients | clients.read | name |
| engagements | engagements.read | name |
| softwareProducts | software.read | name |
| softwareContracts | software.read | reference |
| projectMembers | projects.read and project access | lastName, employeeCode |
| projectMemberCandidates | projectMembers access, projects.members.manage and management access to an unarchived project | lastName, employeeCode |
| ticketChildren | projects.read and project access | number, title |
| ldapGroups, ldapServiceAccounts | system administrator with system.ldap.read | name |

Pass one positive integer `teamId` query parameter for teamMembers and one
`projectId` for projectMembers, projectMemberCandidates or ticketChildren. These
IDs establish the context for authorization. The layout applies across authorized
teams or projects. Other query parameters are rejected. Role controls and row
actions stay under their existing guards. Single-column lists have no chooser.

The dedicated project catalogue requires `projects.read` and retains code or name.
The shared ticket list requires `projects.read` and retains ticket or title. See
[Projects](Projects.md#navigation-cross-project-search-and-personal-columns)
for field IDs, legacy data and project visibility.

## Reading and saving

A 200 response includes `status: "success"`, `responseCode: 200` and `data`.
Data contains `employeeId`, `screen`, `availableColumns` in catalogue order, and
the six layout fields below. Ticket responses also include authorized
`customColumns` with a stable key and Japanese and English labels. For example,
a first PUT to `/v1/personal-settings/list-preferences/books` can use:

```json
{
  "schemaVersion": 1,
  "revision": 0,
  "columns": ["name", "author"],
  "order": ["name", "cover", "author", "copyCount", "rental"],
  "widths": { "name": 320 },
  "pinned": "name"
}
```

Submit only these six fields. Use the version and revision from the latest GET
or successful PUT. `columns` lists visible IDs in order. `order` includes hidden
IDs and preserves the same relative order for visible IDs. Missing IDs are
appended in catalogue order. Both arrays require unique, authorized IDs.
`widths` maps IDs to integer CSS pixels from 64 through 2,000. Omit a width for
the default. `pinned` is the first visible ID or null. The request limit is
65,536 bytes and a ticket layout can show up to 1,017 columns.

The API filters unavailable fields from saved layouts. If the remaining layout
has no identifier, or the stored format is invalid, GET uses authorized defaults
without modifying the row. A newer unsupported version cannot be overwritten.
A successful save increments that screen's revision and records an audit event
in the same transaction. Simultaneous saves to different screens preserve each
other. A stale revision returns 409. Reload the current layout before making a
new choice. A changed owner also returns 409 and the previous user's draft must
be discarded.

Failures include `status: "error"`, the HTTP `responseCode` and an `error` object.
Mixed credentials return 400, missing authentication 401, insufficient access
or invalid origin 403, unknown screens or missing targets 404, conflicts or
an archived candidate context 409, and invalid input 422. Unknown and
unauthorized column IDs have the same validation error.

Migration `m0063` adds one nullable JSONB column. Existing preferences remain
in place. Layouts contain IDs and display options only. Labels, row values,
credentials, context IDs and authorization decisions are excluded.

Appearance, analytics and list saves lock the same employee row, including
on first use. Each save preserves the other active settings. A soft-deleted
row behaves like a new one. Its first successful save starts from database
defaults, so old selections and display options cannot reappear. Reading
preferences never reactivates a deleted row.
