[CmdletBinding()]
param()

. (Join-Path $PSScriptRoot 'maintenance-common.ps1')

Push-Location $script:RepositoryRoot
$maintenanceLock = $null
try {
	Assert-MaintenancePrerequisites
	$maintenanceLock = Enter-SphMaintenance
	if (-not (Get-ComposeContainerId -Service 'ldap')) { throw 'An installed LDAP service is required.' }
	Wait-ComposeServiceHealthy -Service 'db'
	$identity = Get-DatabaseIdentity
	$sql = @'
SELECT json_build_object('searchSize', search_size_limit, 'searchSeconds', search_time_limit_seconds,
    'connections', connection_limit, 'pageSize', page_size_limit)
FROM ldap_settings WHERE settings_key = 'primary' AND deleted_at IS NULL;
'@
	$limits = Get-DatabaseScalar -Database $identity.Database -User $identity.User -Sql $sql
	if (-not $limits) { throw 'The saved LDAP limits are missing.' }
	$arguments = @('compose', '-f', (Join-Path $script:RepositoryRoot 'docker-compose.local.yml'), 'run', '--rm', '--no-deps', '--pull', 'never', '-T',
		'ldap-initialization', 'node', '/app/initialize.mjs', '--apply-runtime-limits')
	Invoke-SphCheckpointCommand -Arguments $arguments -InputJson $limits | Out-Null
	Invoke-Compose -Arguments @('restart', 'ldap')
	Wait-ComposeServiceHealthy -Service 'ldap'
	Write-Host 'Saved limits applied to the LDAP service.'
} finally {
	if ($maintenanceLock) { Remove-Item -LiteralPath $maintenanceLock }
	Pop-Location
}
