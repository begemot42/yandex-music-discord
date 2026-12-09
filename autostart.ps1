param([switch]$Disable, [switch]$PrepareOnly, [string]$Executable, [switch]$IfEnabled)

$ErrorActionPreference = 'Stop'
$taskName = 'Yandex Music in Discord'
$localInstall = Join-Path $env:LOCALAPPDATA 'YandexMusicDiscord'
$entryPoint = Join-Path $localInstall 'presence.mjs'

function Stop-Background {
    $scriptPattern = [regex]::Escape('"' + $entryPoint + '"')
    $portableRoot = Join-Path $localInstall 'bin'
    $portablePattern = '^' + [regex]::Escape($portableRoot + '\') + '[a-f0-9]+\\Yandex Music in Discord\.exe$'
    Get-CimInstance Win32_Process -Filter "Name='node.exe' OR Name='Yandex Music in Discord.exe'" |
        Where-Object {
            $_.CommandLine -match ' --background\s*$' -and
            ($_.CommandLine -match $scriptPattern -or $_.ExecutablePath -match $portablePattern)
        } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -ErrorAction SilentlyContinue }
}

if ($Disable) {
    $existing = Get-ScheduledTask -TaskName $taskName -TaskPath '\' -ErrorAction SilentlyContinue
    if ($existing) {
        if ($existing.State -eq 'Running') {
            Stop-ScheduledTask -TaskName $taskName -TaskPath '\'
        }
        Unregister-ScheduledTask -TaskName $taskName -TaskPath '\' -Confirm:$false
    }
    Stop-Background
    Write-Output 'Autostart disabled.'
    return
}

if ($PSScriptRoot -ne $localInstall) {
    New-Item -ItemType Directory -Path $localInstall -Force | Out-Null
    foreach ($file in 'presence.mjs', 'browser.mjs', 'covers.mjs', 'windows.mjs', 'media.ps1', 'Background.vbs') {
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot $file) -Destination $localInstall -Force
    }

    $extensionDir = Join-Path $localInstall 'browser-extension'
    New-Item -ItemType Directory -Path $extensionDir -Force | Out-Null
    foreach ($file in 'manifest.json', 'player.js', 'content.js', 'discord.js', 'background.js') {
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot "browser-extension\$file") -Destination $extensionDir -Force
    }
}

$keyPath = Join-Path $localInstall 'browser-extension\bridge-key.json'
if (-not (Test-Path -LiteralPath $keyPath)) {
    $bytes = New-Object byte[] 32
    $random = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $random.GetBytes($bytes) } finally { $random.Dispose() }
    @{ key = [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant() } |
        ConvertTo-Json -Compress | Set-Content -LiteralPath $keyPath -Encoding Ascii
}

if ($PrepareOnly) { return }

$existing = Get-ScheduledTask -TaskName $taskName -TaskPath '\' -ErrorAction SilentlyContinue
if ($IfEnabled -and (!$existing -or $existing.State -eq 'Disabled')) { return }

$launcher = Join-Path $localInstall 'Background.vbs'
$wscript = Join-Path ([Environment]::SystemDirectory) 'wscript.exe'
$arguments = '//B //NoLogo "' + $launcher + '" '
if ($Executable) {
    if (-not (Test-Path -LiteralPath $Executable -PathType Leaf)) { throw 'Application file not found.' }
    $arguments += '"' + $Executable + '"'
    if ($IfEnabled -and $existing.Actions.Arguments -contains $arguments -and $existing.State -eq 'Running') {
        return
    }
} else {
    $node = Get-Command node.exe -CommandType Application | Select-Object -First 1 -ExpandProperty Source
    $arguments += '"' + $node + '" "' + $entryPoint + '"'
}

if ($existing.State -eq 'Running') {
    Stop-ScheduledTask -TaskName $taskName -TaskPath '\'
}
Stop-Background

$account = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$principal = New-ScheduledTaskPrincipal -UserId $account -LogonType Interactive -RunLevel Limited
$action = New-ScheduledTaskAction -Execute $wscript -Argument $arguments -WorkingDirectory $localInstall
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $account
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -Hidden -ExecutionTimeLimit ([TimeSpan]::Zero)
Register-ScheduledTask -TaskName $taskName -TaskPath '\' -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
Start-ScheduledTask -TaskName $taskName -TaskPath '\'
Write-Output 'Autostart enabled.'
