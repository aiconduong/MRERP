param([int]$TimeoutSeconds = 180, [switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)

function Test-SessionApi {
    try {
        $session = Invoke-RestMethod 'http://localhost:4173/api/v1/auth/session/' -TimeoutSec 5
        return $session.authenticated -is [bool]
    } catch { return $false }
}

# Keep active overlays: starting local must not remove integration configuration.
$composeArgs = @('compose')
$container = docker ps -aq --filter 'name=^/mrerp-backend-1$'
if ($LASTEXITCODE -ne 0) { throw 'Cannot contact Docker.' }
$files = $null
if ($container) {
    $labels = docker inspect $container --format '{{json .Config.Labels}}' | ConvertFrom-Json
    if ($LASTEXITCODE -ne 0) { throw 'Cannot inspect active backend configuration.' }
    $files = $labels.'com.docker.compose.project.config_files'
}
if ($files) {
    foreach ($file in ($files -split ',')) {
        if (-not (Test-Path -LiteralPath $file)) { throw "Missing active Compose file: $file" }
        $composeArgs += @('-f', $file)
    }
} else {
    $composeArgs += @('-f', 'compose.yaml', '-f', 'compose.crm.yaml')
}
$composeArgs += @('--env-file', '.env')
Write-Host '[MRERP] Starting services and waiting for API readiness...'
& docker @composeArgs up -d --wait --wait-timeout $TimeoutSeconds
if ($LASTEXITCODE -ne 0) { throw 'Services are not healthy. Application was not opened; inspect Docker logs.' }
$deadline = (Get-Date).AddSeconds($TimeoutSeconds)
do {
    if (Test-SessionApi) {
        Write-Host '[MRERP] Session API ready: http://localhost:4173/'
        if (-not $NoBrowser) { Start-Process 'http://localhost:4173/' }
        exit 0
    }
    Start-Sleep -Seconds 3
} while ((Get-Date) -lt $deadline)
throw 'Session API is unavailable through frontend. Application was not opened; inspect backend/frontend logs.'
