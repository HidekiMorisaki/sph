#!/usr/bin/env bash

set -Eeuo pipefail

SCRIPT_DIRECTORY="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
# shellcheck source=maintenance-common.sh
source "$SCRIPT_DIRECTORY/maintenance-common.sh"

case "$#:${1:-}" in
	1:list) operation=--list-client-certificates ;;
	2:issue) operation=--issue-client-certificate ;;
	2:revoke) operation=--revoke-client-certificate ;;
	*) echo 'Usage: ldap-client-certificates.sh list | issue REQUEST_FILE | revoke REQUEST_FILE' >&2; exit 2 ;;
esac
request=''
if [[ $# == 2 ]]; then
	[[ -f "$2" && -s "$2" && "$(wc -c < "$2")" -le 16384 ]] || { echo 'Use a nonempty request file of up to 16 KiB.' >&2; exit 1; }
	request="$(cat -- "$2")"
fi

cd "$SPH_REPOSITORY_ROOT"
enter_sph_maintenance
assert_maintenance_prerequisites
[[ -n "$(compose_container_id ldap)" ]] || { echo 'An installed LDAP service is required.' >&2; exit 1; }
command=(run --rm --no-deps --pull never -T ldap-initialization node /app/initialize.mjs "$operation")
if [[ "$operation" == --list-client-certificates ]]; then
	sph_compose "${command[@]}"
else
	result="$(printf '%s\n' "$request" | sph_compose "${command[@]}")"
	sph_compose restart ldap >&2
	wait_compose_service_healthy ldap
	printf '%s\n' "$result"
fi
