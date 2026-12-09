param([switch]$Check, [int]$ParentProcessId = 0)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName System.Runtime.WindowsRuntime

$managerType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType=WindowsRuntime]
$mediaType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType=WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethodDefinition -and
    $_.GetParameters().Length -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1

function Wait-WinRt($Operation, [type]$ResultType) {
    $task = $asTask.MakeGenericMethod($ResultType).Invoke($null, @($Operation))
    if (-not $task.Wait(3000)) {
        throw 'Windows media session request timed out.'
    }
    return $task.Result
}

$manager = Wait-WinRt ($managerType::RequestAsync()) $managerType
do {
    if ($ParentProcessId -and -not (Get-Process -Id $ParentProcessId -ErrorAction SilentlyContinue)) {
        break
    }
    $sources = @()
    $track = $null

    foreach ($session in $manager.GetSessions()) {
        $source = $session.SourceAppUserModelId
        $sources += $source
        if ($track -or $source -notmatch '^(ru\.yandex\.desktop\.music|YandexMusic(?:\.exe)?|A025C540\.Yandex\.Music_[^!]+!App)$') {
            continue
        }

        try {
            $playback = $session.GetPlaybackInfo()
            if ($playback.PlaybackStatus.ToString() -ne 'Playing') {
                continue
            }
            $media = Wait-WinRt ($session.TryGetMediaPropertiesAsync()) $mediaType
            if (-not $media -or [string]::IsNullOrWhiteSpace($media.Title)) {
                continue
            }
            $timing = $session.GetTimelineProperties()
            $track = @{
                title = $media.Title
                artist = $media.Artist
                album = $media.AlbumTitle
                position = ($timing.Position - $timing.StartTime).TotalMilliseconds
                duration = ($timing.EndTime - $timing.StartTime).TotalMilliseconds
                updatedAt = $timing.LastUpdatedTime.ToUnixTimeMilliseconds()
                rate = $playback.PlaybackRate
            }
        } catch {
            [Console]::Error.WriteLine($_.Exception.Message)
        }
    }

    [Console]::WriteLine((@{ sources = $sources; track = $track } | ConvertTo-Json -Compress))
    if (-not $Check) { Start-Sleep -Seconds 2 }
} while (-not $Check)
