@echo off
REM Launches the Tricity Labs Publishing Dashboard (blg-clone). Logic lives
REM in Start-Dashboard.ps1 (token prompt/persistence for the dashboard's
REM in-app Deploy button, then starts the server and opens the browser) --
REM this file just exists so the Desktop shortcut has something to point at.
powershell -NoProfile -ExecutionPolicy Bypass -File "C:\Projects\seogeo\blg-clone\Start-Dashboard.ps1"
