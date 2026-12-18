$ErrorActionPreference = 'Stop'
$name = $env:ORINS_TASK_NAME
$directory = $env:ORINS_TASK_DIRECTORY
$description = 'Orins IT portal managed from ' + $directory
$argument = '--env-file-if-exists=.env server.ts --managed-windows'
$task = Get-ScheduledTask -TaskPath '\' -TaskName $name -ErrorAction SilentlyContinue

if ($task) {
    if ($task.Description -ne $description -or @($task.Actions).Count -ne 1 -or
        $task.Actions[0].WorkingDirectory -ne $directory -or $task.Actions[0].Arguments -ne $argument) {
        throw "Task '$name' sudah dipakai oleh konfigurasi lain."
    }
} elseif ($env:ORINS_TASK_COMMAND -eq 'Stop') {
    $account = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $principal = New-ScheduledTaskPrincipal -UserId $account -LogonType S4U -RunLevel Limited
    $action = New-ScheduledTaskAction -Execute $env:ORINS_TASK_NODE -Argument $argument -WorkingDirectory $directory
    $trigger = New-ScheduledTaskTrigger -AtStartup
    $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero) `
        -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew `
        -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
    $task = Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings `
        -Principal $principal -Description $description
} else {
    throw "Task '$name' belum terpasang."
}

if ($env:ORINS_TASK_COMMAND -eq 'Stop') {
    if ($task.State -in @('Running', 'Queued')) { Stop-ScheduledTask -InputObject $task }
    if ($task.Actions[0].Execute -ne $env:ORINS_TASK_NODE) {
        $action = New-ScheduledTaskAction -Execute $env:ORINS_TASK_NODE -Argument $argument -WorkingDirectory $directory
        Set-ScheduledTask -TaskPath '\' -TaskName $name -Action $action | Out-Null
    }
} else {
    if ($task.State -eq 'Disabled') { $task = Enable-ScheduledTask -InputObject $task }
    Start-ScheduledTask -InputObject $task
}
