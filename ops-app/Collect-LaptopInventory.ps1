[CmdletBinding()]
param([string]$OutputPath)

$ErrorActionPreference = 'Stop'
$computer = Get-CimInstance -ClassName Win32_ComputerSystem
$bios = Get-CimInstance -ClassName Win32_BIOS
$os = Get-CimInstance -ClassName Win32_OperatingSystem
$processors = @(Get-CimInstance -ClassName Win32_Processor)
$storage = @(Get-CimInstance -ClassName Win32_DiskDrive | Where-Object Size | ForEach-Object {
    [ordered]@{ model = $_.Model; sizeBytes = [long]$_.Size }
})
$inventory = [ordered]@{
    schemaVersion = 1
    collectedAtUtc = [DateTimeOffset]::UtcNow.ToString('o')
    hostname = $computer.Name
    manufacturer = $computer.Manufacturer
    model = $computer.Model
    macAddresses = @(Get-NetAdapter -Physical -ErrorAction SilentlyContinue | Where-Object { $_.MacAddress -and $_.Status -eq 'Up' } | Select-Object -ExpandProperty MacAddress -Unique)
    serialNumber = ([string]$bios.SerialNumber).Trim()
    os = [ordered]@{ name = $os.Caption; version = $os.Version; build = $os.BuildNumber }
    processors = @($processors | ForEach-Object { $_.Name.Trim() })
    memoryBytes = [long]$computer.TotalPhysicalMemory
    storage = $storage
}
$json = $inventory | ConvertTo-Json -Depth 5
if ($OutputPath) {
    $json | Out-File -LiteralPath $OutputPath -Encoding utf8 -NoClobber
} else {
    $json
}
