$ErrorActionPreference = 'Stop'
$configFile = Join-Path $PSScriptRoot 'agent.json'
if (-not (Test-Path -LiteralPath $configFile -PathType Leaf)) { throw 'Use the PC-specific agent package from IT.' }
$config = Get-Content -LiteralPath $configFile -Raw | ConvertFrom-Json
if ($config.hostname -ne $env:COMPUTERNAME -or $config.secret -notmatch '^[a-f0-9]{64}$') {
    throw 'This package is not configured for this PC.'
}

$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = [Security.Principal.WindowsPrincipal]::new($identity)
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    $arguments = '-NoProfile -ExecutionPolicy RemoteSigned -File "' + $PSCommandPath + '"'
    $elevated = Start-Process -FilePath "$PSHOME\powershell.exe" -ArgumentList $arguments -Verb RunAs -Wait -PassThru
    exit $elevated.ExitCode
}

$files = 'agent.json', 'Collect-LaptopInventory.ps1', 'Send-LaptopInventory.ps1'
foreach ($file in $files) {
    if (-not (Test-Path -LiteralPath (Join-Path $PSScriptRoot $file) -PathType Leaf)) { throw "Package missing $file." }
}
$install = Join-Path ([Environment]::GetFolderPath('ProgramFiles')) 'Orins IT Laptop Agent'
if (-not (Test-Path -LiteralPath $install)) { New-Item -Path $install -ItemType Directory | Out-Null }
$directory = Get-Item -LiteralPath $install -Force
if (-not $directory.PSIsContainer -or ($directory.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw 'The installation folder is invalid.'
}
foreach ($file in $files) {
    $existing = Get-Item -LiteralPath (Join-Path $install $file) -Force -ErrorAction SilentlyContinue
    if ($existing -and ($existing.PSIsContainer -or ($existing.Attributes -band [IO.FileAttributes]::ReparsePoint))) {
        throw "The installed file $file is invalid."
    }
}
& icacls.exe $install /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Failed to restrict the installation folder.' }

$taskName = 'Orins IT Laptop Inventory'
$existingTask = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if ($existingTask -and $existingTask.State -eq 'Running') {
    Stop-ScheduledTask -TaskName $taskName
}
foreach ($file in $files) {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot $file) -Destination (Join-Path $install $file) -Force
}

$arguments = '-NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File "' + (Join-Path $install 'Send-LaptopInventory.ps1') + '"'
$action = New-ScheduledTaskAction -Execute "$PSHOME\powershell.exe" -Argument $arguments -WorkingDirectory $install
$startup = New-ScheduledTaskTrigger -AtStartup
$repeat = New-ScheduledTaskTrigger -Once -At (Get-Date).AddHours(6) -RepetitionInterval (New-TimeSpan -Hours 6)
$options = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -StartWhenAvailable -MultipleInstances IgnoreNew -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 5) `
    -ExecutionTimeLimit (New-TimeSpan -Minutes 10)
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger @($startup,$repeat) -Settings $options `
    -User 'SYSTEM' -RunLevel Highest -Description 'Reports hardware and Windows inventory to Orins IT.' -Force | Out-Null
Start-ScheduledTask -TaskName $taskName
Write-Host 'Agent scheduled at Windows startup and every six hours. First report requested.'
