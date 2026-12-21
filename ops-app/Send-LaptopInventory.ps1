$ErrorActionPreference = 'Stop'
$config = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'agent.json') -Raw | ConvertFrom-Json
if ($config.hostname -ne $env:COMPUTERNAME) { throw 'Agent package is for a different PC.' }

$payload = & (Join-Path $PSScriptRoot 'Collect-LaptopInventory.ps1')
$timestamp = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds().ToString([Globalization.CultureInfo]::InvariantCulture)
$key = [byte[]] (0..31 | ForEach-Object { [Convert]::ToByte($config.secret.Substring($_ * 2, 2), 16) })
$utf8 = [System.Text.Encoding]::UTF8
$hmac = [System.Security.Cryptography.HMACSHA256]::new($key)
try {
    $inputBytes = $utf8.GetBytes($config.id + "`n" + $timestamp + "`n" + $payload)
    $signature = [BitConverter]::ToString($hmac.ComputeHash($inputBytes)).Replace('-', '').ToLowerInvariant()
} finally {
    $hmac.Dispose()
}
$body = @{ id = $config.id; stamp = $timestamp; signature = $signature; payload = $payload } | ConvertTo-Json -Compress
$response = Invoke-RestMethod -Uri ($config.portal + '/api/laptop-agent/report') -Method Post `
    -ContentType 'application/json; charset=utf-8' -Body ($utf8.GetBytes($body)) -TimeoutSec 30 -MaximumRedirection 0
if (-not $response.ok) { throw 'Portal did not accept this inventory report.' }
