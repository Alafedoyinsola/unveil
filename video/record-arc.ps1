# Records the Unveil demo on Arc Testnet with two of your testnet wallets, then builds the video.
# Keys are read from hidden prompts, held only in this process's environment, and removed at the end.
$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")

function Read-Key([string]$label) {
    $secure = Read-Host "$label private key (input is hidden)" -AsSecureString
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try { $k = ([Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)).Trim() }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
    if ($k -notmatch '^(0x)?[0-9a-fA-F]{64}$') { throw "$label key doesn't look like a private key (64 hex characters)." }
    if (-not $k.StartsWith("0x")) { $k = "0x" + $k }
    return $k
}

Write-Host ""
Write-Host "Unveil demo recording on Arc Testnet" -ForegroundColor Yellow
Write-Host "Use testnet-only wallets. Buyer = the wallet with USDC (e.g. ...6F89). Seller = a second wallet."
Write-Host ""
try {
    $env:CHAIN = "5042002"
    if (-not $env:AMOUNT) { $env:AMOUNT = "25" }
    $env:CLIENT_KEY = Read-Key "Buyer"
    $env:FREELANCER_KEY = Read-Key "Seller"

    try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 http://localhost:5173/ | Out-Null }
    catch { throw "The app isn't running. In another terminal run:  npm run serve" }

    Write-Host "`nChecking wallets on Arc..."
    node video/arc-preflight.mjs
    if ($LASTEXITCODE -ne 0) { throw "Wallet check failed (see above)." }

    Write-Host "`nRecording (about 4 minutes; an Edge window records in the background)..."
    node video/record.mjs
    if ($LASTEXITCODE -ne 0) { throw "Recording failed (see above)." }

    Write-Host "`nBuilding the video (about 5 minutes)..."
    python video/build.py
    if ($LASTEXITCODE -ne 0) { throw "Build failed (see above)." }
    Write-Host "`nDone: video/Unveil-demo-arc.mp4" -ForegroundColor Green
}
finally {
    Remove-Item Env:CLIENT_KEY, Env:FREELANCER_KEY -ErrorAction SilentlyContinue
}
