# Server statis sederhana (tanpa instalasi) untuk Orins Outlet Dashboard
$root = $PSScriptRoot
$port = 5757
$mime = @{ ".html"="text/html; charset=utf-8"; ".js"="text/javascript"; ".css"="text/css"; ".png"="image/png"; ".svg"="image/svg+xml"; ".ico"="image/x-icon"; ".json"="application/json" }

function New-Listener($prefix) {
  $l = New-Object System.Net.HttpListener
  $l.Prefixes.Add($prefix)
  $l.Start()
  return $l
}

$l = $null; $shared = $false
try { $l = New-Listener "http://+:$port/"; $shared = $true }          # semua hostname / IP (perlu Run as administrator)
catch {
  try { $l = New-Listener "http://localhost:$port/" }                 # hanya komputer ini
  catch { Write-Host "Gagal start di port $port (mungkin sudah dipakai). Ubah angka port di serve.ps1." -ForegroundColor Red; exit 1 }
}

if ($shared) {
  netsh advfirewall firewall add rule name="Orins Outlet $port" dir=in action=allow protocol=TCP localport=$port 2>$null | Out-Null
  Write-Host "Web berjalan. Buka dari komputer mana pun di jaringan:" -ForegroundColor Green
  Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike "127.*" -and $_.IPAddress -notlike "169.254.*" } | ForEach-Object { Write-Host ("   http://{0}:{1}/" -f $_.IPAddress, $port) }
  Write-Host ("   http://{0}:{1}/" -f $env:COMPUTERNAME, $port)
} else {
  Write-Host "Web berjalan di http://localhost:$port/ (hanya bisa dibuka dari komputer ini)" -ForegroundColor Yellow
  Write-Host "Agar bisa dibuka dari komputer lain: tutup jendela ini, klik kanan start.bat > Run as administrator." -ForegroundColor Yellow
}
Write-Host "Tutup jendela ini untuk berhenti."
Start-Process "http://localhost:$port/"

while ($l.IsListening) {
  $c = $l.GetContext()
  $p = [uri]::UnescapeDataString($c.Request.Url.AbsolutePath.TrimStart('/'))
  if ($p -eq "") { $p = if (Test-Path (Join-Path $root "index.html")) { "index.html" } else { (Get-ChildItem $root -Filter *.html | Select-Object -First 1).Name } }
  $f = Join-Path $root $p
  $materialAsset = $p -in @("ops-app/material-controls.css", "ops-app/material-controls.js")
  if ($materialAsset) { $f = Join-Path (Split-Path $root -Parent) $p }
  if ((Test-Path -LiteralPath $f -PathType Leaf) -and ($materialAsset -or ((Resolve-Path -LiteralPath $f).Path.StartsWith($root)))) {
    $b = [IO.File]::ReadAllBytes($f)
    $e = [IO.Path]::GetExtension($f).ToLower()
    $c.Response.ContentType = if ($mime[$e]) { $mime[$e] } else { "application/octet-stream" }
    $c.Response.OutputStream.Write($b, 0, $b.Length)
  } else { $c.Response.StatusCode = 404 }
  $c.Response.Close()
}
