$ErrorActionPreference = 'Stop'
$projectDirectory = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $projectDirectory
$workDirectory = Join-Path $projectDirectory 'work'
New-Item -ItemType Directory -Force -Path $workDirectory | Out-Null
$address = 'http://127.0.0.1:4317'
$healthy = $false
try { $health = Invoke-RestMethod -Uri "$address/api/health" -TimeoutSec 2; $healthy = $health.application -eq 'creative-workshop' } catch {}
if (-not $healthy) {
    $nodeCommand = Get-Command node -ErrorAction Stop
    $serviceProcess = Start-Process -FilePath $nodeCommand.Source -ArgumentList @('--use-system-ca','server.mjs') -WorkingDirectory $projectDirectory -WindowStyle Hidden -RedirectStandardOutput (Join-Path $workDirectory 'server.out.log') -RedirectStandardError (Join-Path $workDirectory 'server.err.log') -PassThru
    $serviceProcess.Id | Set-Content -LiteralPath (Join-Path $workDirectory 'server.pid')
    for ($attempt = 0; $attempt -lt 20; $attempt++) {
        Start-Sleep -Milliseconds 300
        if ($serviceProcess.HasExited) { throw 'Мастерская не запустилась. Проверьте work/server.err.log. Возможно, порт 4317 занят.' }
        try { $health = Invoke-RestMethod -Uri "$address/api/health" -TimeoutSec 1; if ($health.application -eq 'creative-workshop') { $healthy = $true; break } } catch {}
    }
}
if (-not $healthy) { throw 'Не удалось открыть мастерскую. Проверьте журнал запуска.' }
Start-Process $address
