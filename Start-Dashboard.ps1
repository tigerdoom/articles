# Tricity Labs Publishing Dashboard launcher.
#
# Vercel token: the dashboard's own in-browser "Deploy" button (src/ui/deploy.ts)
# runs `vercel --prod` from a spawned child process. That child process can't
# see an interactive `vercel login` session even on this same machine -- it
# needs VERCEL_TOKEN set in the environment `blg ui` itself runs in. That's a
# different auth path from deploy.ps1's rebuild+redeploy, which uses the
# browser-login session directly and needs no token at all.
#
# Known issue (2026-09-12): this Vercel account's personal access tokens were
# being rejected server-side -- a freshly-created token failed both
# `vercel whoami --token ...` and a raw hit to https://api.vercel.com/v2/user
# with "User not found", while `vercel login` (browser) worked fine on the
# same account. If the dashboard's Deploy button still fails with
# "Not authorized" / "User not found" after entering a token here, that's
# this same Vercel-side account issue, not this script -- use deploy.ps1
# instead for the actual deploy, and treat the dashboard's Deploy button as
# build/preview only until Vercel resolves it on their end.

$ProjectRoot = "C:\Projects\seogeo\blg-clone"

# --- Get a working token: prefer one already saved for this Windows user ---
$savedToken = [System.Environment]::GetEnvironmentVariable("VERCEL_TOKEN", "User")
if ($savedToken) {
    $env:VERCEL_TOKEN = $savedToken
    Write-Host "Using saved Vercel token for the dashboard's Deploy button."
} else {
    Write-Host "No saved Vercel token yet -- needed once for the dashboard's in-app Deploy button (Ctrl+C now to skip and just use deploy.ps1 instead)."
    $secureToken = Read-Host "Enter your Vercel token (create one at vercel.com/account/tokens)" -AsSecureString
    $env:VERCEL_TOKEN = [System.Runtime.InteropServices.Marshal]::PtrToStringAuto(
        [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureToken)
    )
    [System.Environment]::SetEnvironmentVariable("VERCEL_TOKEN", $env:VERCEL_TOKEN, "User")
    Write-Host "Saved -- future dashboard launches won't ask again."
}

Set-Location $ProjectRoot

# --- Skip starting a second server if one's already listening on 4000 ---
# Double-clicking the Desktop icon while an earlier dashboard window is
# still open (or wasn't closed properly) used to crash with
# "EADDRINUSE: address already in use :::4000" -- confusing, since the
# real fix is just "it's already running, go use it." Checked here instead
# so a repeat launch just reopens the browser tab instead of erroring.
$alreadyRunning = Get-NetTCPConnection -LocalPort 4000 -State Listen -ErrorAction SilentlyContinue
if ($alreadyRunning) {
    Write-Host "Dashboard's already running on port 4000 -- opening it instead of starting a second one."
} else {
    # Runs the dashboard in its own window (kept open with /k) so it keeps
    # running after this launcher script exits, and inherits
    # $env:VERCEL_TOKEN set above.
    Start-Process cmd -ArgumentList '/k', 'npx tsx src/cli.ts ui --port 4000'
    Start-Sleep -Seconds 3
}

Start-Process "http://localhost:4000"
