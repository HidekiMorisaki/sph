has_sph_ldap_installation() {
	local container_id
	container_id="$(sph_compose ps --all --quiet ldap)" || return 2
	[[ -n "$container_id" ]]
}

stage_sph_checkpoint_bundle() {
	local helper=$1 bundle=$2 stage=$3
	# The private host bundle belongs to the operator. Permit reads through its
	# owner-only permissions while keeping the bind mount read-only.
	docker run --rm --network none --read-only --cap-drop ALL --cap-add DAC_OVERRIDE \
		--security-opt no-new-privileges \
		--mount "type=bind,source=$bundle,target=/host-checkpoint,readonly" \
		--mount "type=volume,source=$stage,target=/checkpoint" \
		"$helper" node /app/checkpoint-bundle-cli.mjs stage
}

new_sph_ldap_checkpoint() (
	set -Eeuo pipefail
	trap - ERR
	umask 077
	local services=(db ldap api frontend gateway ldap-initialization migration)
	local db=0 ldap=1 api=2 frontend=3 gateway=4 initialization=5 migration=6
	local -a containers=() images=() running=()
	local slot service id state version revision tag directory archive exporter stage bundle
	local restart_needed=false
	local -a mounts=()

	restart_checkpoint_services() {
		local resumed resume_slot
		for resume_slot in "$db" "$ldap" "$api" "$frontend" "$gateway"; do
			resumed=${services[$resume_slot]}
			if [[ -n "${running[$resume_slot]:-}" ]]; then
				docker start "${containers[$resume_slot]}" >/dev/null || return 1
				if [[ "$resumed" != gateway ]]; then wait_compose_service_healthy "$resumed" || return 1; fi
			fi
		done
		restart_needed=false
	}
	cleanup_checkpoint() {
		local code=$?
		if [[ "$restart_needed" == true ]]; then restart_checkpoint_services || code=1; fi
		if [[ -n "${exporter:-}" ]]; then docker rm -f "$exporter" >/dev/null 2>&1 || true; fi
		if [[ -n "${stage:-}" ]]; then docker volume rm "$stage" >/dev/null 2>&1 || true; fi
		if [[ -n "${tag:-}" ]]; then docker volume rm "$tag" >/dev/null 2>&1 || true; fi
		if (( code != 0 )) && [[ -n "${directory:-}" ]]; then printf 'The private checkpoint was not completed: %s\n' "$directory" >&2; fi
		return "$code"
	}
	trap cleanup_checkpoint EXIT

	assert_database_ready
	get_database_identity
	for slot in "${!services[@]}"; do
		service=${services[$slot]}
		id="$(sph_compose ps --all --quiet "$service")"
		[[ "$id" =~ ^[0-9a-f]{64}$ ]] || { printf 'A single %s container is required for an LDAP checkpoint.\n' "$service" >&2; return 1; }
		containers[$slot]=$id
		images[$slot]="$(docker inspect --format '{{.Image}}' "$id")"
		[[ "${images[$slot]}" =~ ^sha256:[0-9a-f]{64}$ ]] || return 1
		state="$(docker inspect --format '{{.State.Status}} {{.State.ExitCode}}' "$id")"
		if [[ "$service" == migration || "$service" == ldap-initialization ]]; then
			[[ "$state" == 'exited 0' ]] || { printf '%s must finish successfully before the checkpoint.\n' "$service" >&2; return 1; }
		elif [[ "$state" == running* ]]; then running[$slot]=true
		fi
	done

	local root target volume
	while read -r root slot target; do
		volume="$(docker inspect --format "{{range .Mounts}}{{if and (eq .Destination \"$target\") (eq .Type \"volume\")}}{{println .Name}}{{end}}{{end}}" "${containers[$slot]}")"
		[[ "$volume" =~ ^[A-Za-z0-9][A-Za-z0-9_.-]+$ ]] || { printf 'The %s named volume is unavailable.\n' "$root" >&2; return 1; }
		mounts+=(--mount "type=volume,source=$volume,target=/checkpoint-volumes/$root,readonly")
	done <<EOF
ldapAuthority $initialization /var/lib/sph-ldap-authority
ldapEngine $ldap /run/sph-ldap-engine
ldapApi $api /run/sph-ldap-api
ldapData $ldap /var/lib/sph-ldap
database $db /var/lib/postgresql/data
gatewayData $gateway /data
gatewayConfig $gateway /config
EOF

	local env_file="$SPH_REPOSITORY_ROOT/.env" gateway_file="$SPH_REPOSITORY_ROOT/.runtime/gateway/Caddyfile"
	[[ -f "$env_file" && ! -L "$env_file" && -f "$gateway_file" && ! -L "$gateway_file" ]] || { echo 'Checkpoint configuration must use regular files.' >&2; return 1; }
	resolve_backup_root "${1:-}"
	version="$(tr -d '\r\n' < "$SPH_REPOSITORY_ROOT/VERSION")"
	[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+([+.-][0-9A-Za-z.+-]+)?$ ]] || return 1
	revision="$(git -C "$SPH_REPOSITORY_ROOT" rev-parse HEAD)"
	[[ "$revision" =~ ^([0-9a-f]{40}|[0-9a-f]{64})$ ]] || return 1
	directory="$(mktemp -d "$SPH_BACKUP_ROOT/sph-$version-ldap-$(date -u '+%Y%m%dT%H%M%SZ')-XXXXXXXX")"
	archive="$directory/images.tar"
	bundle="$directory/checkpoint"
	tag="sph-checkpoint-${directory##*-}"
	exporter="$tag-export"
	stage="$tag-stage"
	local helper=${images[$initialization]}
	docker volume create "$tag" >/dev/null
	restart_needed=true
	local active=()
	for slot in "$gateway" "$frontend" "$api"; do
		if [[ -n "${running[$slot]:-}" ]]; then active+=("${services[$slot]}"); fi
	done
	if [[ -n "${active[0]:-}" ]]; then sph_compose stop "${active[@]}" >&2; fi
	for slot in "$ldap" "$db"; do
		if [[ -n "${running[$slot]:-}" ]]; then sph_compose stop "${services[$slot]}" >&2; fi
	done
	for slot in "$db" "$ldap" "$api" "$migration" "$initialization"; do
		service=${services[$slot]}
		state="$(docker inspect --format '{{.State.Status}} {{.State.ExitCode}}' "${containers[$slot]}")"
		if [[ "$state" != exited* || ( "$service" == db || "$service" == ldap ) && "$state" != 'exited 0' ]]; then
			printf 'The %s writer did not stop cleanly.\n' "$service" >&2
			return 1
		fi
	done
	local metadata checkpoint verified separator=''
	metadata="$(printf '{"productVersion":"%s","sourceCommit":"%s","databaseName":"%s","images":{' "$version" "$revision" "$SPH_DATABASE_NAME"
		for slot in "${!services[@]}"; do
			printf '%s"%s":"%s"' "$separator" "${services[$slot]}" "${images[$slot]}"
			separator=,
		done
		printf '}}')"
	checkpoint="$(printf '%s' "$metadata" | docker run --rm -i --network none --read-only --cap-drop ALL --cap-add DAC_OVERRIDE \
		--security-opt no-new-privileges --tmpfs /tmp:rw,noexec,nosuid,size=16m \
		--mount "type=volume,source=$tag,target=/checkpoint" --mount "type=bind,source=$env_file,target=/checkpoint-configuration/environment,readonly" \
		--mount "type=bind,source=$gateway_file,target=/checkpoint-configuration/Caddyfile,readonly" \
		"${mounts[@]}" "$helper" node /app/checkpoint-bundle-cli.mjs capture)"
	restart_checkpoint_services
	docker create --name "$exporter" --network none --mount "type=volume,source=$tag,target=/checkpoint,readonly" "$helper" >/dev/null
	docker cp "$exporter:/checkpoint/bundle" "$bundle" >&2
	docker volume create "$stage" >/dev/null
	verified="$(stage_sph_checkpoint_bundle "$helper" "$bundle" "$stage")"
	# The normalized JSON has the same values but a different field order.
	local checkpoint_id
	checkpoint_id="$(manifest_string "$bundle/manifest.json" checkpointId)"
	[[ "$checkpoint_id" =~ ^[0-9a-f-]{36}$ && "$checkpoint" == *"\"checkpointId\":\"$checkpoint_id\""* && "$verified" == *"\"checkpointId\":\"$checkpoint_id\""* ]] || return 1
	docker image save --output "$archive" "${images[@]}"
	sha256_file "$archive" > "$directory/images.sha256"
	printf '%s\n' "$directory"
)

write_checkpoint_image_override() {
	local file=$1 name image delimiter=''
	shift
	{
		printf '{"services":{'
		while (( $# )); do
			name=$1 image=$2
			shift 2
			[[ "$name" =~ ^[a-z-]+$ && "$image" =~ ^sha256:[0-9a-f]{64}$ ]] || return 1
			printf '%s"%s":{"image":"%s","pull_policy":"never"}' "$delimiter" "$name" "$image"
			delimiter=,
		done
		printf '}}\n'
	} > "$file"
}

restore_sph_ldap_checkpoint() (
	set -Eeuo pipefail
	trap - ERR
	umask 077
	local backup=$1 confirm=${2:-}
	local bundle="$backup/checkpoint" archive="$backup/images.tar" archive_checksum="$backup/images.sha256"
	local expected_hash
	[[ -f "$archive" && ! -L "$archive" && -f "$archive_checksum" && ! -L "$archive_checksum" ]] || { echo 'Checkpoint image files must be regular files.' >&2; return 1; }
	read -r expected_hash < "$archive_checksum"
	expected_hash=${expected_hash%$'\r'}
	[[ "$expected_hash" =~ ^[0-9a-f]{64}$ && "$(sha256_file "$archive")" == "$expected_hash" ]] || { echo 'The checkpoint image archive checksum does not match.' >&2; return 1; }
	[[ -z "${SPH_RECOVERY_VOLUME_SUFFIX:-}" ]] || { echo 'Set the recovery volume selector in the installation .env, without a shell environment override.' >&2; return 1; }
	local env_file="$SPH_REPOSITORY_ROOT/.env" gateway_file="$SPH_REPOSITORY_ROOT/.runtime/gateway/Caddyfile"
	local had_env=false had_gateway=false switched=false completed=false
	local work prefix suffix stage configuration_volume extractor helper service id image
	local services=(db ldap api frontend gateway ldap-initialization migration)
	local -a previous_pins=() pins=() restore_mounts=() resumed=() running_ids=() fields=()
	work="$(mktemp -d "$SPH_REPOSITORY_ROOT/.runtime/sph-recovery-XXXXXXXXXXXX")"
	prefix=${work##*/}
	suffix="-$prefix"
	stage="$prefix-stage"
	configuration_volume="$prefix-configuration"
	extractor="$prefix-extract"
	helper=""

	rollback_checkpoint() {
		sph_compose stop >/dev/null || return 1
		if [[ "$had_env" == true ]]; then install -m 600 "$work/previous.env" "$env_file" || return 1
		else rm -f -- "$env_file" || return 1; fi
		if [[ "$had_gateway" == true ]]; then install -m 600 "$work/previous.Caddyfile" "$gateway_file" || return 1
		else rm -f -- "$gateway_file" || return 1; fi
		if [[ -n "${resumed[0]:-}" ]]; then
			SPH_RECOVERY_COMPOSE_OVERRIDE="$work/previous-images.json"
			write_checkpoint_image_override "$SPH_RECOVERY_COMPOSE_OVERRIDE" "${previous_pins[@]}" || return 1
			sph_compose up -d --no-build --no-deps --force-recreate "${resumed[@]}" || return 1
		fi
	}
	cleanup_recovery() {
		local code=$?
		if (( code != 0 )) && [[ "$switched" == true && "$completed" == false ]]; then
			rollback_checkpoint || printf 'Automatic rollback did not finish. Previous configuration is retained in %s.\n' "$work" >&2
		fi
		docker rm -f "$extractor" >/dev/null 2>&1 || true
		docker volume rm "$stage" "$configuration_volume" >/dev/null 2>&1 || true
		return "$code"
	}
	trap cleanup_recovery EXIT
	if [[ -f "$gateway_file" && ! -L "$gateway_file" ]]; then
		had_gateway=true
		install -m 600 "$gateway_file" "$work/previous.Caddyfile"
	elif [[ -e "$gateway_file" || -L "$gateway_file" ]]; then
		echo 'The installed gateway configuration must be a regular file.' >&2
		return 1
	fi
	if [[ -f "$env_file" && ! -L "$env_file" ]]; then
		had_env=true
		install -m 600 "$env_file" "$work/previous.env"
		local slot
		for slot in "${!services[@]}"; do
			service=${services[$slot]}
			id="$(sph_compose ps --all --quiet "$service")"
			if [[ -z "$id" ]]; then continue; fi
			[[ "$id" =~ ^[0-9a-f]{64}$ ]] || return 1
			image="$(docker inspect --format '{{.Image}}' "$id")"
			previous_pins+=("$service" "$image")
			if [[ "$service" == ldap-initialization ]]; then helper=$image; fi
			if [[ "$(docker inspect --format '{{.State.Running}}' "$id")" == true ]]; then
				if [[ "$service" == migration || "$service" == ldap-initialization ]]; then echo 'Initialization and migration must finish before recovery.' >&2; return 1; fi
				running_ids[$slot]=$id
				resumed+=("$service")
			fi
		done
	elif [[ -e "$env_file" || -L "$env_file" ]]; then
		echo 'The installed environment configuration must be a regular file.' >&2
		return 1
	fi
	if [[ -z "$helper" ]]; then
		helper="$(docker build --quiet --target checkpoint-reader -f "$SPH_REPOSITORY_ROOT/ldap/Dockerfile" "$SPH_REPOSITORY_ROOT")"
	fi
	[[ "$helper" =~ ^sha256:[0-9a-f]{64}$ ]] || { echo 'A local SPH checkpoint reader is required.' >&2; return 1; }
	docker volume create "$stage" >/dev/null
	local normalized
	normalized="$(stage_sph_checkpoint_bundle "$helper" "$bundle" "$stage")"
	# Use the validated manifest values emitted by the trusted helper.
	local database checkpoint_id snapshot_hash version parsed field i
	parsed="$(printf '%s' "$normalized" | docker run --rm -i --network none "$helper" node --input-type=module -e '
const parts=[];for await(const chunk of process.stdin)parts.push(chunk);
const value=JSON.parse(Buffer.concat(parts));
for (const field of [value.databaseName,value.checkpointId,value.sha256,value.productVersion,...Object.entries(value.images).flat()])console.log(field);
	')"
	while IFS= read -r field; do fields+=("$field"); done <<< "$parsed"
	[[ "${#fields[@]}" == 18 ]] || { echo 'The verified checkpoint description has unexpected fields.' >&2; return 1; }
	database=${fields[0]} checkpoint_id=${fields[1]} snapshot_hash=${fields[2]} version=${fields[3]}
	if [[ -n "${running_ids[0]:-}" ]]; then
		get_database_identity
		[[ "$SPH_DATABASE_NAME" == "$database" ]] || { echo 'The checkpoint database name differs from the target.' >&2; return 1; }
	fi
	if [[ -z "$confirm" ]]; then
		printf 'Switch this installation to the checkpoint for %s. Type RESTORE %s to continue: ' "$database" "$database"
		read -r confirm
	else confirm="RESTORE $confirm"; fi
	[[ "$confirm" == "RESTORE $database" ]] || { echo 'Restore confirmation did not match.' >&2; return 1; }
	printf '%s\n' 'Checkpoint verified. Loading the captured images.' >&2
	docker image load --input "$archive" >/dev/null
	for (( i=4; i<${#fields[@]}; i+=2 )); do
		image=${fields[i+1]}
		[[ "$(docker image inspect --format '{{.Id}}' "$image")" == "$image" ]] || return 1
		pins+=("${fields[i]}" "$image")
	done
	local models volumes root volume separator=''
	models="$(sph_compose config --no-interpolate --no-env-resolution --format json)"
	volumes="$(printf '%s' "$models" | docker run --rm -i --network none "$helper" node --input-type=module -e '
const chunks=[];for await(const chunk of process.stdin)chunks.push(chunk);
const model=JSON.parse(Buffer.concat(chunks));
const suffix=process.argv[1], placeholder="${SPH_RECOVERY_VOLUME_SUFFIX:-}";
for (const [root,key] of Object.entries({ldapAuthority:"ldap_authority",ldapEngine:"ldap_engine_configuration",ldapApi:"ldap_api_configuration",ldapData:"ldap_data",database:"db_data",gatewayData:"gateway_data",gatewayConfig:"gateway_config"})) {
  const name=model.volumes?.[key]?.name;
  if (!name?.endsWith(placeholder)) throw Error("The Compose volume selector is unavailable");
  console.log(root+" "+name.slice(0,-placeholder.length)+suffix);
}' -- "$suffix")"
	local roots='{'
	while read -r root volume; do
		[[ "$root" =~ ^[A-Za-z]+$ && "$volume" =~ ^[A-Za-z0-9][A-Za-z0-9_.-]+$ ]] || return 1
		docker volume create "$volume" >/dev/null
		restore_mounts+=(--mount "type=volume,source=$volume,target=/checkpoint-volumes/$root")
		roots+="$separator\"$root\":\"/checkpoint-volumes/$root\""
		separator=,
	done <<< "$volumes"
	docker volume create "$configuration_volume" >/dev/null
	restore_mounts+=(--mount "type=volume,source=$configuration_volume,target=/checkpoint-volumes/applicationConfiguration")
	roots+=',"applicationConfiguration":"/checkpoint-volumes/applicationConfiguration"}'
	local result
	printf '%s\n' 'Restoring checkpoint data to new volumes.' >&2
	result="$(printf '{"roots":%s,"source":"/checkpoint/snapshot","expectedManifestHash":"%s"}' "$roots" "$snapshot_hash" | \
		docker run --rm -i --network none --read-only --cap-drop ALL --cap-add CHOWN --cap-add DAC_OVERRIDE --security-opt no-new-privileges \
		--mount "type=volume,source=$stage,target=/checkpoint,readonly" "${restore_mounts[@]}" "$helper" node /app/offline-snapshot-cli.mjs restore)"
	[[ "$result" == *"\"checkpointId\":\"$checkpoint_id\""* ]] || return 1
	docker create --name "$extractor" --network none --mount "type=volume,source=$configuration_volume,target=/configuration,readonly" "$helper" >/dev/null
	docker cp "$extractor:/configuration/environment" "$work/checkpoint.env"
	docker cp "$extractor:/configuration/Caddyfile" "$work/recovered.Caddyfile"
	sed -E '/^[[:space:]]*(export[[:space:]]+)?SPH_RECOVERY_VOLUME_SUFFIX[[:space:]]*=/d' "$work/checkpoint.env" > "$work/recovered.env"
	printf '\nSPH_RECOVERY_VOLUME_SUFFIX=%s\n' "$suffix" >> "$work/recovered.env"
	SPH_RECOVERY_COMPOSE_OVERRIDE="$work/recovered-images.json"
	write_checkpoint_image_override "$SPH_RECOVERY_COMPOSE_OVERRIDE" "${pins[@]}"
	sph_compose --env-file "$work/recovered.env" config --no-env-resolution --quiet
	printf '%s\n' 'Activating the recovered configuration and invalidating SPH sessions.' >&2
	switched=true
	for slot in 4 3 2 1 0; do
		if [[ -n "${running_ids[$slot]:-}" ]]; then docker stop "${running_ids[$slot]}" >/dev/null; fi
	done
	mkdir -p -- "$(dirname "$gateway_file")"
	install -m 600 "$work/recovered.env" "$env_file"
	install -m 600 "$work/recovered.Caddyfile" "$gateway_file"
	sph_compose up -d --no-build --no-deps --force-recreate db
	wait_compose_service_healthy db
	get_database_identity
	[[ "$SPH_DATABASE_NAME" == "$database" ]] || { echo 'The restored PostgreSQL database name differs from the checkpoint.' >&2; return 1; }
	local invalidate='BEGIN; UPDATE sessions SET deleted_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP WHERE deleted_at IS NULL; UPDATE password_reset_tokens SET deleted_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP WHERE deleted_at IS NULL; UPDATE account_invitations SET deleted_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP WHERE deleted_at IS NULL; COMMIT;'
	sph_compose exec -T db psql --no-psqlrc --set ON_ERROR_STOP=1 --username "$SPH_DATABASE_USER" --dbname "$SPH_DATABASE_NAME" --command "$invalidate"
	sph_compose up -d --no-build --force-recreate
	wait_migration_succeeded
	for service in ldap api frontend; do wait_compose_service_healthy "$service"; done
	assert_running_version 180 "$version"
	completed=true
	printf 'LDAP checkpoint restored. Previous configuration retained in %s.\n' "$work"
)
