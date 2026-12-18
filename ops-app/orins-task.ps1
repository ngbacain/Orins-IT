$ErrorActionPreference = 'Stop'
$name = $env:ORINS_TASK_NAME
$command = $env:ORINS_TASK_COMMAND
if ($command -eq 'Firewall') {
    $ruleName = 'Orins-IT-VLAN-' + $name.Substring('Orins IT '.Length)
    $subnets = $env:ORINS_TASK_SUBNETS.Split(',')
    $rule = Get-NetFirewallRule -Name $ruleName -ErrorAction SilentlyContinue
    if ($rule) {
        $address = $rule | Get-NetFirewallAddressFilter
        $port = $rule | Get-NetFirewallPortFilter
        if ($rule.Enabled -eq 'True' -and $rule.Direction -eq 'Inbound' -and $rule.Action -eq 'Allow' -and
            $port.Protocol -eq 'TCP' -and $port.LocalPort -eq $env:ORINS_TASK_PORT -and
            $address.LocalAddress -eq $env:ORINS_TASK_HOST -and
            -not (Compare-Object @($address.RemoteAddress | Sort-Object) @($subnets | Sort-Object))) { return }
        Set-NetFirewallRule -Name $ruleName -Enabled True -Direction Inbound -Action Allow -Profile Any `
            -Protocol TCP -LocalPort $env:ORINS_TASK_PORT -LocalAddress $env:ORINS_TASK_HOST -RemoteAddress $subnets
    } else {
        New-NetFirewallRule -Name $ruleName -DisplayName 'Orins IT - VLAN internal' -Direction Inbound -Action Allow `
            -Profile Any -Protocol TCP -LocalPort $env:ORINS_TASK_PORT -LocalAddress $env:ORINS_TASK_HOST -RemoteAddress $subnets
    }
    return
}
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
