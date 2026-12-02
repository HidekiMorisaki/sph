#!/usr/bin/env bash

set -Eeuo pipefail

SCRIPT_DIRECTORY="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
# shellcheck source=maintenance-common.sh
source "$SCRIPT_DIRECTORY/maintenance-common.sh"

cd "$SPH_REPOSITORY_ROOT"
assert_maintenance_prerequisites
enter_sph_maintenance
[[ -n "$(compose_container_id ldap)" ]] || { echo 'An installed LDAP service is required.' >&2; exit 1; }
wait_compose_service_healthy db
get_database_identity
sql="SELECT json_build_object('searchSize', search_size_limit, 'searchSeconds', search_time_limit_seconds,
    'connections', connection_limit, 'pageSize', page_size_limit)
FROM ldap_settings WHERE settings_key = 'primary' AND deleted_at IS NULL;"
limits="$(database_scalar "$SPH_DATABASE_NAME" "$SPH_DATABASE_USER" "$sql")"
[[ -n "$limits" ]] || { echo 'The saved LDAP limits are missing.' >&2; exit 1; }
printf '%s\n' "$limits" | sph_compose run --rm --no-deps --pull never -T ldap-initialization node /app/initialize.mjs --apply-runtime-limits >/dev/null
sph_compose restart ldap
wait_compose_service_healthy ldap
echo 'Saved limits applied to the LDAP service.'
