[CmdletBinding()]
param([switch]$Resume)

. (Join-Path $PSScriptRoot 'maintenance-common.ps1')

Push-Location $script:RepositoryRoot
$maintenanceLock = $null
try {
	$maintenanceLock = Enter-SphMaintenance
	Assert-MaintenancePrerequisites
	$services = @('ldap', 'api', 'frontend', 'gateway')
	foreach ($service in $services) {
		$id = Invoke-Compose -Arguments @('ps', '--all', '--quiet', $service) -Capture
		if ($id -notmatch '^[0-9a-f]{64}$') { throw "An installed $service container is required." }
	}
	Invoke-Compose -Arguments @('stop', 'gateway', 'frontend', 'api', 'ldap')
	$initialize = @('run', '--rm', '--no-deps', '--pull', 'never', '-T', 'ldap-initialization', 'node', '/app/initialize.mjs')
	if (-not $Resume) { $initialize += '--renew-certificates' }
	Invoke-Compose -Arguments $initialize -Capture | Out-Null
	foreach ($service in $services) {
		Invoke-Compose -Arguments @('start', $service)
		Wait-ComposeServiceHealthy -Service $service
	}
	Write-Host 'LDAP certificate maintenance completed.'
} finally {
	if ($maintenanceLock) { Remove-Item -LiteralPath $maintenanceLock }
	Pop-Location
}
