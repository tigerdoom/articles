# Tricity Labs articles site -- rebuild + redeploy, one prompt.
# Run from any PowerShell prompt: C:\Projects\seogeo\blg-clone\deploy.ps1
#
# Auth approach: this used to authenticate via a VERCEL_TOKEN env var
# (a static personal access token) on every call. Switched 2026-09-12
# after discovering this Vercel account's tokens are rejected server-side
# -- `vercel whoami --token ...` AND a raw `Invoke-RestMethod` hit to
# https://api.vercel.com/v2/user both came back "User not found" for a
# token the Vercel dashboard itself showed as freshly created, which is a
# Vercel-side account/token bug, not anything wrong with this script or
# the token value. `npx vercel login` (the browser device-auth flow)
# authenticated fine on the same account immediately after, so this now
# relies on that persisted CLI login session instead of a token. If
# tokens start working again on this account someday, the old
# --token-based version is still in git history if it's ever worth
# reverting to (e.g. for running this non-interactively/unattended,
# which a browser login can't do).

$ErrorActionPreference = "Stop"
$ProjectRoot = "C:\Projects\seogeo\blg-clone"
$SiteDir     = Join-Path $ProjectRoot "site"

# --- 1. Clear any stray VERCEL_TOKEN from *this session* first ---
# The CLI always prefers this env var over a browser-login session, even
# an expired/invalid one -- and it's easy for a leftover value to linger
# in this window (e.g. a manual `$env:VERCEL_TOKEN = ...` from earlier
# debugging). Left in place, it silently overrides a perfectly good
# `vercel login` session with a dead token on every command, which reads
# exactly like a fresh auth failure and sends you back through the
# browser login for nothing.
#
# This only clears the current session's copy, NOT the one saved for this
# Windows user (System.Environment ...,"User") -- that persisted value is
# deliberately left alone as of 2026-09-13, since Start-Dashboard.ps1 now
# saves one there on purpose for the dashboard's own in-app Deploy button
# (a separate code path -- see src/ui/deploy.ts -- that needs a real
# token because it can't see this CLI login session at all). Wiping it
# here every time this script ran was undoing that setup on every deploy.
if ($env:VERCEL_TOKEN) {
    Write-Host "Clearing stray VERCEL_TOKEN from this session so the CLI uses your login session instead..."
    Remove-Item Env:VERCEL_TOKEN -ErrorAction SilentlyContinue
}

# --- 2. Confirm there's a logged-in CLI session; prompt to log in if not ---
Write-Host "Checking Vercel login session..."
npx vercel whoami
if ($LASTEXITCODE -ne 0) {
    Write-Host "`nNot logged in (or session expired). Opening browser login..." -ForegroundColor Yellow
    npx vercel login
    if ($LASTEXITCODE -ne 0) {
        Write-Host "`nLogin failed -- see the error above." -ForegroundColor Red
        exit 1
    }
}

# --- 4. Confirm the site/ folder is actually linked to a Vercel project ---
if (-not (Test-Path (Join-Path $SiteDir ".vercel\project.json"))) {
    Write-Host "`n$SiteDir isn't linked to a Vercel project yet. Run 'npx vercel link' from that folder once, then re-run this script." -ForegroundColor Red
    exit 1
}

# --- 5. Rebuild the static site from approved articles ---
Write-Host "`nRebuilding site..."
Set-Location $ProjectRoot
npx tsx src/cli.ts site build --base-url https://articles.tricitylabs.com
if ($LASTEXITCODE -ne 0) {
    Write-Host "`nSite build failed -- see the error above." -ForegroundColor Red
    exit 1
}

# --- 6. Deploy the freshly built site/ folder ---
Write-Host "`nDeploying to Vercel..."
Set-Location $SiteDir
npx vercel --prod
if ($LASTEXITCODE -ne 0) {
    Write-Host "`nDeploy failed -- see the error above." -ForegroundColor Red
    exit 1
}

Write-Host "`nDone. Live at https://articles.tricitylabs.com" -ForegroundColor Green
