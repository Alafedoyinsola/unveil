# Deploys Unveil to Arc Testnet.
# The private key is read from a hidden prompt: it is never echoed, saved to a file or kept in history,
# and it is removed from the environment when the script ends.
$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")

Write-Host ""
Write-Host "Unveil -> Arc Testnet deploy" -ForegroundColor Yellow
Write-Host "Use a testnet-only wallet, never one that holds real funds."
Write-Host ""
$secure = Read-Host "Paste the deployer wallet's private key (input is hidden)" -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
    $key = ([Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)).Trim()
    if ($key -notmatch '^(0x)?[0-9a-fA-F]{64}$') { throw "That doesn't look like a private key (64 hex characters)." }
    if (-not $key.StartsWith("0x")) { $key = "0x" + $key }
    $env:PRIVATE_KEY = $key
    npx hardhat run scripts/deploy.js --network arcTestnet
    if ($LASTEXITCODE -ne 0) { throw "Deploy failed (see above)." }
    Write-Host ""
    Write-Host "Done. Start the app with:  npm run serve   then open http://localhost:5173" -ForegroundColor Green
}
finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
    Remove-Item Env:PRIVATE_KEY -ErrorAction SilentlyContinue
    $key = $null
}
