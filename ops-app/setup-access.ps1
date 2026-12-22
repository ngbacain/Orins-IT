$ErrorActionPreference = 'Stop'
$username = Read-Host 'Username admin portal'
$secure = Read-Host 'Password admin (minimal 12 karakter)' -AsSecureString
$pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
Push-Location -LiteralPath $PSScriptRoot
try {
    $OutputEncoding = [Text.UTF8Encoding]::new($false)
    $payload = @{
        username = $username
        password = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
    } | ConvertTo-Json -Compress
    $payload | node.exe --env-file-if-exists=.env setup-access.ts
    $result = $LASTEXITCODE
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
    $payload = $null
    Pop-Location
}
exit $result
