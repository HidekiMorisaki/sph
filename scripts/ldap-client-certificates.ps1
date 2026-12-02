[CmdletBinding()]
param(
	[Parameter(Mandatory)][ValidateSet('issue','list','revoke')][string]$Operation,
	[string]$RequestFile
)

. (Join-Path $PSScriptRoot 'maintenance-common.ps1')

$inputJson = $null
if ($Operation -eq 'list') {
	if ($RequestFile) { throw 'List does not take a request file.' }
} else {
	if (-not $RequestFile) { throw 'Issue and revoke require a JSON request file.' }
	$file = Get-Item -LiteralPath $RequestFile
	if ($file.PSIsContainer -or $file.Length -gt 16384) { throw 'Use a request file of up to 16 KiB.' }
	$inputJson = [IO.File]::ReadAllText($file.FullName, [Text.Encoding]::UTF8)
	if (-not $inputJson.Trim()) { throw 'The JSON request file is empty.' }
}

Push-Location $script:RepositoryRoot
$maintenanceLock = $null
try {
	$maintenanceLock = Enter-SphMaintenance
	Assert-MaintenancePrerequisites
	if (-not (Get-ComposeContainerId -Service 'ldap')) { throw 'An installed LDAP service is required.' }
	$operationFlag = @{
		issue = '--issue-client-certificate'
		list = '--list-client-certificates'
		revoke = '--revoke-client-certificate'
	}[$Operation]
	$arguments = @('compose', '-f', (Join-Path $script:RepositoryRoot 'docker-compose.local.yml'), 'run', '--rm', '--no-deps',
		'--pull', 'never', '-T', 'ldap-initialization', 'node', '/app/initialize.mjs', $operationFlag)
	# Preserve the JSON array when listing zero or one registration.
	if ($Operation -eq 'list') {
		Invoke-ExternalCommand -FilePath 'docker' -Arguments $arguments -Capture
		return
	}
	$result = Invoke-SphCheckpointCommand -Arguments $arguments -InputJson $inputJson
	Invoke-Compose -Arguments @('restart', 'ldap') -Capture | Out-Null
	Wait-ComposeServiceHealthy -Service 'ldap'
	$result | ConvertTo-Json -Compress
} finally {
	if ($maintenanceLock) { Remove-Item -LiteralPath $maintenanceLock }
	Pop-Location
}
