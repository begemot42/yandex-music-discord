param([string]$Executable)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
[Windows.Forms.Application]::EnableVisualStyles()

$installer = Join-Path $PSScriptRoot 'autostart.ps1'
$localInstall = Join-Path $env:LOCALAPPDATA 'YandexMusicDiscord'
$extensionDir = Join-Path $localInstall 'browser-extension'
$taskName = 'Yandex Music in Discord'

$form = New-Object Windows.Forms.Form
$form.Text = 'Яндекс Музыка в Discord'
$form.ClientSize = [Drawing.Size]::new(575, 340)
$form.StartPosition = 'CenterScreen'
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false
$form.AutoScaleMode = 'Dpi'
$form.Font = [Drawing.Font]::new('Segoe UI', 10)

function Add-Control($type, $caption, $x, $y, $width, $height) {
    $item = New-Object "Windows.Forms.$type"
    $item.Text = $caption
    $item.SetBounds($x, $y, $width, $height)
    $form.Controls.Add($item)
    return $item
}

$auto = Add-Control CheckBox 'Запускать при входе в Windows' 20 18 510 30
$auto.AutoCheck = $false
$manual = Add-Control Button 'Запустить вручную' 20 64 170 34
$title = Add-Control Label 'Расширение для браузера' 20 119 530 26
$title.Font = [Drawing.Font]::new($form.Font, [Drawing.FontStyle]::Bold)
$browser = Add-Control ComboBox '' 20 151 170 36
$browser.DropDownStyle = 'DropDownList'
[void]$browser.Items.AddRange(@('Chrome', 'Edge', 'Яндекс Браузер'))
$browser.SelectedIndex = 0
$open = Add-Control Button 'Открыть расширения' 202 149 180 34
$copy = Add-Control Button 'Скопировать путь' 392 149 161 34
$steps = Add-Control Label "В браузере включите режим разработчика и нажмите «Загрузить распакованное расширение». Вставьте скопированный путь и обновите вкладки Музыки и Discord." 20 198 530 72
$status = Add-Control Label '' 20 280 530 46

function Refresh-Autostart {
    $task = Get-ScheduledTask -TaskName $taskName -TaskPath '\' -ErrorAction SilentlyContinue
    $auto.Checked = [bool]($task -and $task.State -ne 'Disabled')
    $manual.Enabled = -not $auto.Checked
}

function Copy-ExtensionPath {
    & $installer -PrepareOnly
    [Windows.Forms.Clipboard]::SetText($extensionDir)
}

$auto.Add_Click({
    try {
        $auto.Enabled = $false
        $setting = if ($auto.Checked) { 'Автозапуск выключен.' } else { 'Автозапуск включён.' }
        & $installer -Executable $Executable -Disable:($auto.Checked) | Out-Null
        Refresh-Autostart
        $status.Text = $setting
    } catch {
        $status.Text = $_.Exception.Message
        Refresh-Autostart
    } finally {
        $auto.Enabled = $true
    }
})

$manual.Add_Click({
    try {
        & $installer -PrepareOnly
        if ($Executable) {
            Start-Process -FilePath $Executable -ArgumentList '--run' -WorkingDirectory $localInstall
        } else {
            $node = Get-Command node.exe -CommandType Application | Select-Object -First 1 -ExpandProperty Source
            $arguments = '"' + (Join-Path $localInstall 'presence.mjs') + '"'
            Start-Process -FilePath $node -ArgumentList $arguments -WorkingDirectory $localInstall
        }
        $status.Text = 'Закройте окно скрипта, чтобы остановить ручной запуск.'
    } catch {
        $status.Text = $_.Exception.Message
    }
})

$copy.Add_Click({
    try {
        Copy-ExtensionPath
        $status.Text = 'Путь к расширению скопирован.'
    } catch {
        $status.Text = $_.Exception.Message
    }
})

$open.Add_Click({
    try {
        Copy-ExtensionPath
        switch ($browser.SelectedItem) {
            'Chrome' {
                $address = 'chrome://extensions'
                $relative = 'Google\Chrome\Application\chrome.exe'
                $name = 'chrome.exe'
            }
            'Edge' {
                $address = 'edge://extensions'
                $relative = 'Microsoft\Edge\Application\msedge.exe'
                $name = 'msedge.exe'
            }
            default {
                $address = 'browser://extensions'
                $relative = 'Yandex\YandexBrowser\Application\browser.exe'
                $name = 'browser.exe'
            }
        }
        $exe = @($env:LOCALAPPDATA, $env:ProgramFiles, ${env:ProgramFiles(x86)}) |
            Where-Object { $_ } | ForEach-Object { Join-Path $_ $relative } |
            Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
        if (-not $exe) {
            foreach ($hive in 'HKCU:', 'HKLM:') {
                $appPath = Get-Item -LiteralPath "$hive\Software\Microsoft\Windows\CurrentVersion\App Paths\$name" -ErrorAction SilentlyContinue
                if ($appPath) {
                    $candidate = $appPath.GetValue('')
                    if ($candidate -and (Test-Path -LiteralPath $candidate -PathType Leaf)) {
                        $exe = $candidate
                        break
                    }
                }
            }
        }
        if ($exe) {
            Start-Process -FilePath $exe -ArgumentList $address -WindowStyle Normal
            $status.Text = 'Страница расширений открыта. Путь к папке скопирован.'
        } else {
            $status.Text = "Откройте $address вручную. Путь к папке скопирован."
        }
    } catch {
        $status.Text = $_.Exception.Message
    }
})

Refresh-Autostart
[void]$form.ShowDialog()
