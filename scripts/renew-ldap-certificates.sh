#!/usr/bin/env bash

set -Eeuo pipefail

SCRIPT_DIRECTORY="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
# shellcheck source=maintenance-common.sh
source "$SCRIPT_DIRECTORY/maintenance-common.sh"

initialize=(run --rm --no-deps --pull never -T ldap-initialization node /app/initialize.mjs)
case "$#:${1:-}" in
	0:) initialize+=(--renew-certificates) ;;
	1:--resume) ;;
	*) echo 'Usage: renew-ldap-certificates.sh [--resume]' >&2; exit 2 ;;
esac

cd "$SPH_REPOSITORY_ROOT"
enter_sph_maintenance
assert_maintenance_prerequisites
services=(ldap api frontend gateway)
for service in "${services[@]}"; do
	container="$(sph_compose ps --all --quiet "$service")"
	[[ "$container" =~ ^[0-9a-f]{64}$ ]] || { printf 'An installed %s container is required.\n' "$service" >&2; exit 1; }
done
sph_compose stop gateway frontend api ldap
sph_compose "${initialize[@]}" >/dev/null
for service in "${services[@]}"; do
	sph_compose start "$service"
	wait_compose_service_healthy "$service"
done
echo 'LDAP certificate maintenance completed.'
