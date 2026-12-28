# Unsavely one-line installer for Windows 10 and 11. In PowerShell:
#   irm https://raw.githubusercontent.com/navneet10garg/unsavely/main/scripts/install.ps1 | iex
# Free mode (no AI subscription):
#   $env:FREE=1; irm https://raw.githubusercontent.com/navneet10garg/unsavely/main/scripts/install.ps1 | iex
# Safe to run again: it updates the copy in %USERPROFILE%\Unsavely and keeps your library.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$Repo = if ($env:UNSAVELY_REPO) { $env:UNSAVELY_REPO } else { 'https://github.com/navneet10garg/unsavely' }
$Dir = if ($env:UNSAVELY_DIR) { $env:UNSAVELY_DIR } else { Join-Path $HOME 'Unsavely' }
$Port = if ($env:PORT) { $env:PORT } else { '4747' }
$Free = $env:FREE -eq '1'

function Say($t) { Write-Host "`n$t" -ForegroundColor Cyan }
function Have($c) { [bool](Get-Command $c -ErrorAction SilentlyContinue) }
function RefreshPath { $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User') }

if (-not (Have 'winget')) {
  Write-Host 'This installer needs winget (App Installer), which comes with Windows 10 and 11.'
  Write-Host 'Install "App Installer" from the Microsoft Store, then run this line again.'
  return
}

Say 'Installing Node.js if needed'
$nodeOk = $false
if (Have 'node') { $v = (& node -p "process.versions.node").Split('.'); $nodeOk = ([int]$v[0] -gt 22) -or ([int]$v[0] -eq 22 -and [int]$v[1] -ge 13) }
if (-not $nodeOk) { winget install --id OpenJS.NodeJS.LTS -e --silent --accept-source-agreements --accept-package-agreements | Out-Null; RefreshPath }

Say "Getting Unsavely into $Dir"
# The latest release file (its downloads are counted on GitHub). Unpacking over an existing copy updates the
# code and keeps your library (data\, media\). tar.exe ships with Windows 10 and 11.
$tgz = Join-Path $env:TEMP 'unsavely.tar.gz'
& curl.exe -fsSL "$Repo/releases/latest/download/reelshelf.tar.gz" -o $tgz
if ($LASTEXITCODE -ne 0) { Write-Host "Could not reach $Repo. Check your internet connection."; return }
New-Item -ItemType Directory -Force $Dir | Out-Null
& tar.exe -xzf $tgz -C $Dir --strip-components=1
Remove-Item $tgz -Force
Set-Location $Dir

# Without Claude Code there is only one way to run: free mode.
$claude = (Have 'claude') -or (Test-Path (Join-Path $HOME '.local\bin\claude.exe'))
if (-not $Free -and -not $claude) { Write-Host 'Claude Code is not installed, so Unsavely will use free models on this PC.'; $Free = $true }

Say 'Installing the tools Unsavely uses (this takes a while the first time)'
if ($Free) { & powershell -NoProfile -ExecutionPolicy Bypass -File scripts\setup.ps1 -free } else { & powershell -NoProfile -ExecutionPolicy Bypass -File scripts\setup.ps1 }
if ($LASTEXITCODE -ne 0) { Write-Host 'Setup stopped. Fix the message above, then run the install line again.'; return }

Say 'Adding Unsavely to your Start menu and Desktop'
$launcher = Join-Path $Dir 'Unsavely.cmd'
Set-Content $launcher -Encoding ASCII -Value @"
@echo off
rem Double-click to start Unsavely. Close this window to stop it.
cd /d "$Dir"
set PORT=$Port
start "" /b cmd /c "timeout /t 3 >nul & start http://127.0.0.1:$Port"
npm start
"@
$shell = New-Object -ComObject WScript.Shell
foreach ($where in @([Environment]::GetFolderPath('Programs'), [Environment]::GetFolderPath('Desktop'))) {
  $lnk = $shell.CreateShortcut((Join-Path $where 'Unsavely.lnk'))
  $lnk.TargetPath = $launcher; $lnk.WorkingDirectory = $Dir; $lnk.Description = 'Unsavely: your saves, as notes with the links'
  $lnk.Save()
}

Say 'Done'
Write-Host 'Open Unsavely from the Start menu or your Desktop whenever you want to use it.'
Write-Host 'Use Firefox to log in to Instagram, X or Reddit: on Windows, Chrome and Edge keep their logins locked to themselves.'
Write-Host 'Starting it now...'
& $launcher
