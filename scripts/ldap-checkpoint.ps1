function Get-SphCheckpointContainers {
	$containers = [ordered]@{}
	foreach ($service in @('db', 'ldap', 'api', 'frontend', 'gateway', 'ldap-initialization', 'migration')) {
		$id = Invoke-Compose -Arguments @('ps', '--all', '--quiet', $service) -Capture
		if ($id -notmatch '^[0-9a-f]{64}$') { throw "A single $service container is required for an LDAP checkpoint." }
		$containers[$service] = $id
	}
	return $containers
}

function Get-SphCheckpointVolumeMounts {
	param([System.Collections.IDictionary]$Containers)
	$mounts = @(
		@('ldapAuthority', 'ldap-initialization', '/var/lib/sph-ldap-authority'),
		@('ldapEngine', 'ldap', '/run/sph-ldap-engine'),
		@('ldapApi', 'api', '/run/sph-ldap-api'),
		@('ldapData', 'ldap', '/var/lib/sph-ldap'),
		@('database', 'db', '/var/lib/postgresql/data'),
		@('gatewayData', 'gateway', '/data'),
		@('gatewayConfig', 'gateway', '/config')
	)
	foreach ($mount in $mounts) {
		$root, $service, $target = $mount
		$metadata = Invoke-ExternalCommand -FilePath 'docker' -Arguments @('inspect', '--format', '{{json .Mounts}}', $Containers[$service]) -Capture | ConvertFrom-Json
		$source = @($metadata | Where-Object { $_.Destination -ceq $target -and $_.Type -ceq 'volume' })
		if ($source.Count -ne 1 -or $source[0].Name -notmatch '^[A-Za-z0-9][A-Za-z0-9_.-]+$') { throw "The $service $root named volume is unavailable." }
		'--mount'
		"type=volume,source=$($source[0].Name),target=/checkpoint-volumes/$root,readonly"
	}
}

function Protect-SphCheckpointPath {
	param([IO.FileSystemInfo]$Item)
	$identity = [Security.Principal.WindowsIdentity]::GetCurrent().User
	if ($Item -is [IO.DirectoryInfo]) {
		$security = [Security.AccessControl.DirectorySecurity]::new()
		$inheritance = 'ContainerInherit,ObjectInherit'
	} else {
		$security = [Security.AccessControl.FileSecurity]::new()
		$inheritance = 'None'
	}
	$security.SetAccessRuleProtection($true, $false)
	foreach ($principal in @($identity, [Security.Principal.SecurityIdentifier]::new('S-1-5-18'))) {
		$rule = [Security.AccessControl.FileSystemAccessRule]::new($principal, 'FullControl', $inheritance, 'None', 'Allow')
		$security.AddAccessRule($rule)
	}
	if ($Item.PSObject.Methods['SetAccessControl']) { $Item.SetAccessControl($security) }
	else { [IO.FileSystemAclExtensions]::SetAccessControl($Item, $security) }
}

function New-SphPrivateBackupDirectory {
	param([string]$Path)
	if (Test-Path -LiteralPath $Path) { throw 'The checkpoint backup directory already exists.' }
	$directory = New-Item -ItemType Directory -Path $Path
	Protect-SphCheckpointPath -Item $directory
}

function Install-SphPrivateCheckpointFile {
	param([string]$Source, [string]$Destination)
	if (-not (Test-Path -LiteralPath $Destination)) { New-Item -ItemType File -Path $Destination | Out-Null }
	Protect-SphCheckpointPath -Item (Get-Item -LiteralPath $Destination -Force)
	$inputFile = [IO.File]::OpenRead($Source)
	try {
		$outputFile = [IO.File]::Open($Destination, [IO.FileMode]::Truncate, [IO.FileAccess]::Write, [IO.FileShare]::None)
		try { $inputFile.CopyTo($outputFile) }
		finally { $outputFile.Dispose() }
	} finally { $inputFile.Dispose() }
}

function Invoke-SphCheckpointCommand {
	param([string[]]$Arguments, [string]$InputJson)
	$previousErrorAction = $ErrorActionPreference
	try {
		$ErrorActionPreference = 'Continue'
		$result = if ($InputJson) { $InputJson | & docker @Arguments 2>$null } else { & docker @Arguments 2>$null }
		$code = $LASTEXITCODE
	} finally { $ErrorActionPreference = $previousErrorAction }
	if ($code -ne 0) { throw "A Docker checkpoint operation failed with exit code $code." }
	return ($result -join "`n") | ConvertFrom-Json
}

function New-SphLdapCheckpoint {
	param([string]$BackupRoot)
	Assert-DatabaseReady
	$identity = Get-DatabaseIdentity
	$containers = Get-SphCheckpointContainers
	$mounts = @(Get-SphCheckpointVolumeMounts -Containers $containers)
	$images = [ordered]@{}
	$running = @()
	foreach ($service in $containers.Keys) {
		$images[$service] = Invoke-ExternalCommand -FilePath 'docker' -Arguments @('inspect', '--format', '{{.Image}}', $containers[$service]) -Capture
		$state = Invoke-ExternalCommand -FilePath 'docker' -Arguments @('inspect', '--format', '{{json .State}}', $containers[$service]) -Capture | ConvertFrom-Json
		if ($service -in 'migration', 'ldap-initialization' -and ($state.Status -ne 'exited' -or $state.ExitCode -ne 0)) {
			throw "The $service job must have finished successfully before the checkpoint."
		}
		if ($state.Running) { $running += $service }
	}
	$version = (Get-Content -LiteralPath (Join-Path $script:RepositoryRoot 'VERSION') -Raw).Trim()
	$revision = Invoke-ExternalCommand -FilePath 'git' -Arguments @('-C', $script:RepositoryRoot, 'rev-parse', 'HEAD') -Capture
	$id = [Guid]::NewGuid().ToString('N')
	$tag = 'sph-checkpoint-' + $id
	$root = Resolve-BackupRoot -BackupRoot $BackupRoot
	for ($directory = Get-Item -LiteralPath $root; $null -ne $directory; $directory = $directory.Parent) {
		if ($directory.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'The checkpoint root must resolve through regular directories.' }
	}
	$directory = Join-Path $root "sph-$version-ldap-$([DateTime]::UtcNow.ToString('yyyyMMddTHHmmssZ'))-$($id.Substring(0, 8))"
	$archive = Join-Path $directory 'images.tar'
	$bundle = Join-Path $directory 'checkpoint'
	$envFile = Join-Path $script:RepositoryRoot '.env'
	$gatewayFile = Join-Path $script:RepositoryRoot '.runtime/gateway/Caddyfile'
	foreach ($file in @($envFile, $gatewayFile)) {
		$item = Get-Item -LiteralPath $file
		if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Checkpoint configuration must be a regular file.' }
	}
	New-SphPrivateBackupDirectory -Path $directory
	$metadata = [ordered]@{productVersion = $version; sourceCommit = $revision; databaseName = $identity.Database; images = $images} | ConvertTo-Json -Depth 4 -Compress
	$helper = $images['ldap-initialization']
	$exporter = "$tag-export"
	$stage = "$tag-stage"
	try {
		Invoke-ExternalCommand -FilePath 'docker' -Arguments @('volume', 'create', $tag) -Capture | Out-Null
		try {
			foreach ($services in @(@('gateway', 'frontend', 'api'), @('ldap'), @('db'))) {
				$active = @($services | Where-Object { $_ -in $running })
				if ($active.Count) { Invoke-Compose -Arguments (@('stop') + $active) -Capture | Out-Null }
			}
			foreach ($service in @('db', 'ldap', 'api', 'migration', 'ldap-initialization')) {
				$state = Invoke-ExternalCommand -FilePath 'docker' -Arguments @('inspect', '--format', '{{json .State}}', $containers[$service]) -Capture | ConvertFrom-Json
				if ($state.Running -or ($service -in 'db', 'ldap' -and $state.ExitCode -ne 0)) { throw "The $service writer did not stop cleanly." }
			}
			$arguments = @('run', '--rm', '-i', '--network', 'none', '--read-only', '--cap-drop', 'ALL', '--cap-add', 'DAC_OVERRIDE',
				'--security-opt', 'no-new-privileges', '--tmpfs', '/tmp:rw,noexec,nosuid,size=16m',
				'--mount', "type=volume,source=$tag,target=/checkpoint", '--mount', "type=bind,source=$envFile,target=/checkpoint-configuration/environment,readonly",
				'--mount', "type=bind,source=$gatewayFile,target=/checkpoint-configuration/Caddyfile,readonly") + $mounts + @($helper, 'node', '/app/checkpoint-bundle-cli.mjs', 'capture')
			$checkpoint = Invoke-SphCheckpointCommand -Arguments $arguments -InputJson $metadata
		} finally {
			foreach ($service in $running) {
				Invoke-ExternalCommand -FilePath 'docker' -Arguments @('start', $containers[$service]) -Capture | Out-Null
				if ($service -in 'db', 'ldap', 'api', 'frontend') { Wait-ComposeServiceHealthy -Service $service }
			}
		}
		Invoke-ExternalCommand -FilePath 'docker' -Arguments @('create', '--name', $exporter, '--network', 'none', '--mount', "type=volume,source=$tag,target=/checkpoint,readonly", $helper) -Capture | Out-Null
		Invoke-ExternalCommand -FilePath 'docker' -Arguments @('cp', "${exporter}:/checkpoint/bundle", $bundle) -Capture | Out-Null
		Invoke-ExternalCommand -FilePath 'docker' -Arguments @('volume', 'create', $stage) -Capture | Out-Null
		$staged = Invoke-SphCheckpointCommand -Arguments @('run', '--rm', '--network', 'none', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
			'--mount', "type=bind,source=$bundle,target=/host-checkpoint,readonly", '--mount', "type=volume,source=$stage,target=/checkpoint", $helper, 'node', '/app/checkpoint-bundle-cli.mjs', 'stage')
		if ($staged.checkpointId -cne $checkpoint.checkpointId -or $staged.sha256 -cne $checkpoint.sha256) { throw 'The exported checkpoint did not match the capture.' }
		Invoke-ExternalCommand -FilePath 'docker' -Arguments (@('image', 'save', '--output', $archive) + @($images.Values | Select-Object -Unique)) -Capture | Out-Null
		$archiveHash = Get-SphFileSha256 -Path $archive
		[IO.File]::WriteAllText((Join-Path $directory 'images.sha256'), $archiveHash + "`n", [Text.UTF8Encoding]::new($false))
		return $directory
	} catch {
		Write-Warning "The private checkpoint was not completed: $directory"
		throw
	} finally {
		try { Invoke-ExternalCommand -FilePath 'docker' -Arguments @('rm', '-f', $exporter) -Capture | Out-Null } catch {}
		foreach ($volume in @($stage, $tag)) {
			try { Invoke-ExternalCommand -FilePath 'docker' -Arguments @('volume', 'rm', $volume) -Capture | Out-Null } catch {}
		}
	}
}

function Write-SphImageOverride {
	param([string]$Path, [System.Collections.IDictionary]$Images)
	$services = [ordered]@{}
	foreach ($name in $Images.Keys) { $services[$name] = @{image = $Images[$name]; pull_policy = 'never'} }
	[IO.File]::WriteAllText($Path, (@{services = $services} | ConvertTo-Json -Depth 4), [Text.UTF8Encoding]::new($false))
}

function Resolve-SphCheckpointReaderImage {
	[CmdletBinding()]
	param([string]$PreviousImage)
	if ($PSBoundParameters.ContainsKey('PreviousImage')) {
		if ($PreviousImage -cnotmatch '^sha256:[0-9a-f]{64}$') { throw 'A local SPH checkpoint reader is required.' }
		try {
			$localImageIds = (Invoke-ExternalCommand -FilePath 'docker' -Arguments @('image', 'ls', '--all', '--no-trunc', '--format', '{{.ID}}') -Capture) -split '\r?\n'
		} catch { throw "Unable to list local Docker images for checkpoint recovery. $($_.Exception.Message)" }
		if ($localImageIds -ccontains $PreviousImage) { return $PreviousImage }
		Write-Warning 'The previous LDAP initialization image is unavailable locally. Building the SPH checkpoint reader.'
	}
	try {
		$reader = Invoke-ExternalCommand -FilePath 'docker' -Arguments @('build', '--quiet', '--target', 'checkpoint-reader', '-f', (Join-Path $script:RepositoryRoot 'ldap/Dockerfile'), $script:RepositoryRoot) -Capture
	} catch { throw "Unable to build the SPH checkpoint reader. $($_.Exception.Message)" }
	if ($reader -cnotmatch '^sha256:[0-9a-f]{64}$') { throw 'A local SPH checkpoint reader is required.' }
	return $reader
}

function Restore-SphLdapCheckpoint {
	param([string]$BackupDirectory, [string]$ConfirmDatabaseName)
	$archive = Join-Path $BackupDirectory 'images.tar'
	$archiveChecksum = Join-Path $BackupDirectory 'images.sha256'
	$bundle = Join-Path $BackupDirectory 'checkpoint'
	foreach ($file in @($archive, $archiveChecksum)) {
		$item = Get-Item -LiteralPath $file
		if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Checkpoint image files must be regular files.' }
	}
	$archiveHash = (Get-Content -LiteralPath $archiveChecksum -TotalCount 1).Trim()
	if ($archiveHash -notmatch '^[0-9a-f]{64}$' -or (Get-SphFileSha256 -Path $archive) -cne $archiveHash) {
		throw 'The checkpoint image archive checksum does not match.'
	}
	if ($env:SPH_RECOVERY_VOLUME_SUFFIX) { throw 'Set the recovery volume selector in the installation .env, without a shell environment override.' }
	$id = [Guid]::NewGuid().ToString('N')
	$prefix = "sph-recovery-$id"
	$stage = "$prefix-stage"
	$configurationVolume = "$prefix-configuration"
	$extractor = "$prefix-extract"
	$work = Join-Path $script:RepositoryRoot ".runtime/$prefix"
	New-SphPrivateBackupDirectory -Path $work
	$envFile = Join-Path $script:RepositoryRoot '.env'
	$gatewayFile = Join-Path $script:RepositoryRoot '.runtime/gateway/Caddyfile'
	$previousImages = [ordered]@{}
	$previousRunning = [ordered]@{}
	$volumeNames = [ordered]@{}
	$switched = $false
	$completed = $false
	try {
		$hadConfig = Test-Path -LiteralPath $envFile -PathType Leaf
		$hadGateway = Test-Path -LiteralPath $gatewayFile -PathType Leaf
		foreach ($path in @($envFile, $gatewayFile)) {
			$existing = Get-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue
			if ($existing -and ($existing.PSIsContainer -or ($existing.Attributes -band [IO.FileAttributes]::ReparsePoint))) {
				throw 'Installed configuration must use regular files.'
			}
		}
		if ($hadConfig) { Copy-Item -LiteralPath $envFile -Destination (Join-Path $work 'previous.env') }
		if ($hadGateway) { Copy-Item -LiteralPath $gatewayFile -Destination (Join-Path $work 'previous.Caddyfile') }
		if ($hadConfig) {
			foreach ($service in @('db', 'ldap', 'api', 'frontend', 'gateway', 'ldap-initialization', 'migration')) {
				$container = Invoke-Compose -Arguments @('ps', '--all', '--quiet', $service) -Capture
				if (-not $container) { continue }
				if ($container -notmatch '^[0-9a-f]{64}$') { throw "The $service recovery target is ambiguous." }
				$previousImages[$service] = Invoke-ExternalCommand -FilePath 'docker' -Arguments @('inspect', '--format', '{{.Image}}', $container) -Capture
				if ((Invoke-ExternalCommand -FilePath 'docker' -Arguments @('inspect', '--format', '{{.State.Running}}', $container) -Capture) -eq 'true') {
					if ($service -in 'migration', 'ldap-initialization') { throw "The $service writer must finish before recovery." }
					$previousRunning[$service] = $container
				}
			}
		}
		$readerParameters = @{}
		if ($previousImages.Contains('ldap-initialization')) { $readerParameters.PreviousImage = $previousImages['ldap-initialization'] }
		$helper = Resolve-SphCheckpointReaderImage @readerParameters
		Invoke-ExternalCommand -FilePath 'docker' -Arguments @('volume', 'create', $stage) -Capture | Out-Null
		$manifest = Invoke-SphCheckpointCommand -Arguments @('run', '--rm', '--network', 'none', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
			'--mount', "type=bind,source=$bundle,target=/host-checkpoint,readonly", '--mount', "type=volume,source=$stage,target=/checkpoint", $helper, 'node', '/app/checkpoint-bundle-cli.mjs', 'stage')
		if ($previousRunning.Contains('db') -and ((Get-DatabaseIdentity).Database -cne $manifest.databaseName)) { throw 'The checkpoint database name differs from the target.' }
		$confirmation = if ($ConfirmDatabaseName) { "RESTORE $ConfirmDatabaseName" } else { Read-Host "Switch this installation to the checkpoint for $($manifest.databaseName). Type RESTORE $($manifest.databaseName) to continue" }
		if ($confirmation -cne "RESTORE $($manifest.databaseName)") { throw 'Restore confirmation did not match.' }
		Write-Host 'Checkpoint verified. Loading the captured images.'
		Invoke-ExternalCommand -FilePath 'docker' -Arguments @('image', 'load', '--input', $archive) -Capture | Out-Null
		$images = [ordered]@{}
		foreach ($image in $manifest.images.PSObject.Properties) {
			$actual = Invoke-ExternalCommand -FilePath 'docker' -Arguments @('image', 'inspect', '--format', '{{.Id}}', $image.Value) -Capture
			if ($actual -cne $image.Value) { throw "The captured image for $($image.Name) is missing." }
			$images[$image.Name] = $actual
		}
		$raw = Invoke-Compose -Arguments @('config', '--no-interpolate', '--no-env-resolution', '--format', 'json') -Capture | ConvertFrom-Json
		$suffix = '-' + $prefix
		$mappings = [ordered]@{ldapAuthority = 'ldap_authority'; ldapEngine = 'ldap_engine_configuration'; ldapApi = 'ldap_api_configuration'; ldapData = 'ldap_data';
			database = 'db_data'; gatewayData = 'gateway_data'; gatewayConfig = 'gateway_config'}
		$restoreMounts = @()
		$roots = [ordered]@{}
		foreach ($root in $mappings.Keys) {
			$template = [string]$raw.volumes.($mappings[$root]).name
			$placeholder = '${SPH_RECOVERY_VOLUME_SUFFIX:-}'
			if (-not $template.EndsWith($placeholder, [StringComparison]::Ordinal)) { throw 'The Compose volume selector is unavailable.' }
			$volumeNames[$root] = $template.Replace($placeholder, $suffix)
		}
		$volumeNames['applicationConfiguration'] = $configurationVolume
		foreach ($root in $volumeNames.Keys) {
			$volume = $volumeNames[$root]
			if ($volume -notmatch '^[A-Za-z0-9][A-Za-z0-9_.-]+$') { throw 'A recovery volume name is invalid.' }
			Invoke-ExternalCommand -FilePath 'docker' -Arguments @('volume', 'create', $volume) -Capture | Out-Null
			$roots[$root] = "/checkpoint-volumes/$root"
			$restoreMounts += @('--mount', "type=volume,source=$volume,target=$($roots[$root])")
		}
		$inputJson = @{roots = $roots; source = '/checkpoint/snapshot'; expectedManifestHash = $manifest.sha256} | ConvertTo-Json -Depth 3 -Compress
		Write-Host 'Restoring checkpoint data to new volumes.'
		$result = Invoke-SphCheckpointCommand -InputJson $inputJson -Arguments (@('run', '--rm', '-i', '--network', 'none', '--read-only', '--cap-drop', 'ALL',
			'--cap-add', 'CHOWN', '--cap-add', 'DAC_OVERRIDE', '--security-opt', 'no-new-privileges', '--mount', "type=volume,source=$stage,target=/checkpoint,readonly") +
			$restoreMounts + @($helper, 'node', '/app/offline-snapshot-cli.mjs', 'restore'))
		if ($result.checkpointId -cne $manifest.checkpointId) { throw 'The staged checkpoint identity differs from the restore.' }
		Invoke-ExternalCommand -FilePath 'docker' -Arguments @('create', '--name', $extractor, '--network', 'none', '--mount', "type=volume,source=$configurationVolume,target=/configuration,readonly", $helper) -Capture | Out-Null
		$newEnv = Join-Path $work 'recovered.env'
		$newGateway = Join-Path $work 'recovered.Caddyfile'
		Invoke-ExternalCommand -FilePath 'docker' -Arguments @('cp', "${extractor}:/configuration/environment", $newEnv) -Capture | Out-Null
		Invoke-ExternalCommand -FilePath 'docker' -Arguments @('cp', "${extractor}:/configuration/Caddyfile", $newGateway) -Capture | Out-Null
		$lines = @(Get-Content -LiteralPath $newEnv -Encoding UTF8 | Where-Object { $_ -notmatch '^\s*(?:export\s+)?SPH_RECOVERY_VOLUME_SUFFIX\s*=' })
		[IO.File]::WriteAllLines($newEnv, ($lines + "SPH_RECOVERY_VOLUME_SUFFIX=$suffix"), [Text.UTF8Encoding]::new($false))
		$pins = Join-Path $work 'recovered-images.json'
		Write-SphImageOverride -Path $pins -Images $images
		$script:SphRecoveryComposeOverride = $pins
		Invoke-Compose -Arguments @('--env-file', $newEnv, 'config', '--no-env-resolution', '--quiet') -Capture | Out-Null
		Write-Host 'Activating the recovered configuration and invalidating SPH sessions.'
		$switched = $true
		foreach ($service in @('gateway', 'frontend', 'api', 'ldap', 'db')) {
			if ($previousRunning.Contains($service)) { Invoke-ExternalCommand -FilePath 'docker' -Arguments @('stop', $previousRunning[$service]) -Capture | Out-Null }
		}
		New-Item -ItemType Directory -Path (Split-Path -Parent $gatewayFile) -Force | Out-Null
		Install-SphPrivateCheckpointFile -Source $newEnv -Destination $envFile
		Install-SphPrivateCheckpointFile -Source $newGateway -Destination $gatewayFile
		Invoke-Compose -Arguments @('up', '-d', '--no-build', '--no-deps', '--force-recreate', 'db')
		Wait-ComposeServiceHealthy -Service 'db'
		$identity = Get-DatabaseIdentity
		if ($identity.Database -cne $manifest.databaseName) { throw 'The restored PostgreSQL database name differs from the checkpoint.' }
		$invalidate = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'invalidate-restored-credentials.sql')
		Invoke-Compose -Arguments @('exec', '-T', 'db', 'psql', '--no-psqlrc', '--set', 'ON_ERROR_STOP=1', '--username', $identity.User, '--dbname', $identity.Database, '--command', $invalidate)
		Invoke-Compose -Arguments @('up', '-d', '--no-build', '--force-recreate')
		Wait-MigrationSucceeded
		foreach ($service in 'ldap', 'api', 'frontend') { Wait-ComposeServiceHealthy -Service $service }
		Assert-RunningVersion -ExpectedVersion $manifest.productVersion
		$completed = $true
		Write-Host "LDAP checkpoint restored. Previous configuration retained in $work."
	} catch {
		if ($switched) {
			try {
				Invoke-Compose -Arguments @('stop') -Capture | Out-Null
				if ($hadConfig) { Install-SphPrivateCheckpointFile -Source (Join-Path $work 'previous.env') -Destination $envFile }
				elseif (Test-Path -LiteralPath $envFile) { Remove-Item -LiteralPath $envFile }
				if ($hadGateway) { Install-SphPrivateCheckpointFile -Source (Join-Path $work 'previous.Caddyfile') -Destination $gatewayFile }
				elseif (Test-Path -LiteralPath $gatewayFile) { Remove-Item -LiteralPath $gatewayFile }
				if ($previousRunning.Count) {
					$rollback = Join-Path $work 'previous-images.json'
					Write-SphImageOverride -Path $rollback -Images $previousImages
					$script:SphRecoveryComposeOverride = $rollback
					Invoke-Compose -Arguments (@('up', '-d', '--no-build', '--no-deps', '--force-recreate') + @($previousRunning.Keys))
				}
			} catch { Write-Warning "Automatic rollback did not finish. The previous configuration and volume references are retained in $work." }
		}
		throw
	} finally {
		$script:SphRecoveryComposeOverride = $null
		try { Invoke-ExternalCommand -FilePath 'docker' -Arguments @('rm', '-f', $extractor) -Capture | Out-Null } catch {}
		foreach ($volume in @($stage, $configurationVolume)) {
			try { Invoke-ExternalCommand -FilePath 'docker' -Arguments @('volume', 'rm', $volume) -Capture | Out-Null } catch {}
		}
		if (-not $completed -and $volumeNames.Count) { Write-Warning "Recovery volumes retained for diagnosis: $suffix" }
	}
}
function Test-SphLdapCheckpointInstallation {
	return [bool](Invoke-Compose -Arguments @('ps', '--all', '--quiet', 'ldap') -Capture)
}
