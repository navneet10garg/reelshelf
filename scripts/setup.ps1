# One-time setup on Windows: system tools, the speech model and the Python environment.
# Safe to run again; it skips anything already present.
#   npm run setup                Claude mode (needs Claude Code, signed in)
#   npm run setup -- --free      free mode: open models in Ollama on this PC, no subscription
param([switch]$free)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'   # Invoke-WebRequest is many times slower with the progress bar
if ($args -contains '--free' -or $env:FREE -eq '1') { $free = $true }
Set-Location (Join-Path $PSScriptRoot '..')
$Root = (Get-Location).Path
$LocalModel = if ($env:LOCAL_MODEL) { $env:LOCAL_MODEL } else { 'qwen2.5:7b' }

function Say($t) { Write-Host "`n$t" -ForegroundColor Cyan }
function Have($c) { [bool](Get-Command $c -ErrorAction SilentlyContinue) }
function RefreshPath { $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User') }
function WingetInstall($id, $what) {
  if (-not (Have 'winget')) { throw "$what is missing and winget is not available. Install $what, then run this again." }
  Write-Host "Installing $what..."
  winget install --id $id -e --silent --accept-source-agreements --accept-package-agreements | Out-Null
  RefreshPath
}
# Large files: curl.exe ships with Windows 10 and 11 and is much faster than Invoke-WebRequest.
function Download($url, $out) {
  if (Test-Path $out) { return }
  $tmp = "$out.part"
  & curl.exe -L --fail --retry 3 -o $tmp $url
  if ($LASTEXITCODE -ne 0) { throw "Download failed: $url" }
  Move-Item $tmp $out -Force
}

Say '1/4  System tools (ffmpeg, Python, whisper.cpp)'
if (-not (Have 'ffmpeg')) { WingetInstall 'Gyan.FFmpeg' 'ffmpeg' }
# Find a Python 3.10+ and keep its full path (python.exe may be the Microsoft Store stub, so ask Python itself).
function FindPython {
  foreach ($c in @(@('python'), @('py', '-3.12'), @('py', '-3'), @('python3'))) {
    if (-not (Have $c[0])) { continue }
    $rest = if ($c.Count -gt 1) { @($c[1..($c.Count - 1)]) } else { @() }
    try { $out = & $c[0] @rest -c "import sys; print(sys.executable if sys.version_info >= (3, 10) else '')" 2>$null | Select-Object -Last 1 } catch { continue }
    if ($LASTEXITCODE -eq 0 -and $out -and (Test-Path "$out")) { return "$out" }
  }
  return $null
}
$py = FindPython
if (-not $py) { WingetInstall 'Python.Python.3.12' 'Python 3.12'; $py = FindPython }
if (-not $py) { throw 'Python 3.10 or newer is needed. Install it from python.org, then run this again.' }
Write-Host "Python: $py"

$whisperDir = Join-Path $Root 'tools\whisper'
if (-not (Test-Path (Join-Path $whisperDir 'whisper-cli.exe'))) {
  Write-Host 'Getting whisper.cpp (speech to text) from its official GitHub releases...'
  $arm = $env:PROCESSOR_ARCHITECTURE -eq 'ARM64'
  $want = if ($arm) { 'whisper-bin-win-cpu-arm64.zip' } else { 'whisper-bin-x64.zip' }
  $rels = Invoke-RestMethod 'https://api.github.com/repos/ggml-org/whisper.cpp/releases?per_page=10' -Headers @{ 'User-Agent' = 'unsavely-setup' }
  $asset = $rels | ForEach-Object { $_.assets } | Where-Object { $_.name -eq $want } | Select-Object -First 1
  if (-not $asset) { throw "Could not find $want in the whisper.cpp releases." }
  $zip = Join-Path $env:TEMP $want
  Download $asset.browser_download_url $zip
  $tmp = Join-Path $env:TEMP 'unsavely-whisper'
  if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
  New-Item -ItemType Directory -Force $tmp | Out-Null
  # tar.exe (built into Windows 10 and 11) unzips too, and avoids Expand-Archive breaking when Windows
  # PowerShell is started from PowerShell 7.
  & tar.exe -xf $zip -C $tmp
  if ($LASTEXITCODE -ne 0) { throw 'Could not unpack whisper.cpp.' }
  $cli = Get-ChildItem $tmp -Recurse -Filter 'whisper-cli.exe' | Select-Object -First 1
  if (-not $cli) { throw 'whisper-cli.exe was not in the download.' }
  New-Item -ItemType Directory -Force $whisperDir | Out-Null
  Copy-Item (Join-Path $cli.DirectoryName '*') $whisperDir -Recurse -Force
  Remove-Item $tmp -Recurse -Force; Remove-Item $zip -Force
}

Say '2/4  Claude Code'
$claude = (Have 'claude') -or (Test-Path (Join-Path $HOME '.local\bin\claude.exe'))
if ($free) { Write-Host 'Free mode: Claude Code not needed' }
elseif (-not $claude -and $env:CI -ne 'true') {
  Write-Host 'Claude Code is not installed. Install it and sign in (https://claude.com/claude-code), or run: npm run setup -- --free'
  exit 1
}

Say '3/4  Speech model (Whisper large-v3-turbo, about 1.6 GB) and voice detection'
New-Item -ItemType Directory -Force 'models' | Out-Null
if ($env:SKIP_MODELS -eq '1') { Write-Host 'Skipped (SKIP_MODELS=1)' } else {
Download 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin' 'models\ggml-large-v3-turbo.bin'
Download 'https://huggingface.co/ggml-org/whisper-vad/resolve/main/ggml-silero-v5.1.2.bin' 'models\ggml-silero-v5.1.2.bin'
}

Say '4/4  Python environment (with gallery-dl, yt-dlp and Windows OCR)'
# Full paths: PowerShell reads a command starting with ".venv\" as a module name, not a file.
$VenvPy = Join-Path $Root '.venv\Scripts\python.exe'
if (-not (Test-Path $VenvPy)) { & $py -m venv (Join-Path $Root '.venv') }
if (-not (Test-Path $VenvPy)) { throw "Could not create the Python environment with: $py" }
& $VenvPy -m pip install -q --upgrade pip
& $VenvPy -m pip install -q -r (Join-Path $Root 'worker\requirements.txt')
if ($LASTEXITCODE -ne 0) { throw 'Installing the Python packages failed.' }

if (-not (Test-Path '.env')) { Copy-Item '.env.example' '.env' }

if ($free) {
  Say "Free mode: Ollama and the local model ($LocalModel, about 4.7 GB)"
  if (-not (Have 'ollama')) { WingetInstall 'Ollama.Ollama' 'Ollama' }
  $i = 0; while ($true) { & ollama list 2>$null | Out-Null; if ($LASTEXITCODE -eq 0) { break }; $i++; if ($i -gt 30) { throw 'Ollama did not start. Open the Ollama app, then run this again.' }; Start-Sleep 1 }
  if (-not ((& ollama list) -match [regex]::Escape($LocalModel))) { & ollama pull $LocalModel }
  if (-not (Select-String -Path '.env' -Pattern '^LLM=' -Quiet)) { Add-Content '.env' "`n# Free mode (set by npm run setup -- --free)`nLLM=local" }
}
Write-Host "`nDone. Start with:  npm start   then open http://127.0.0.1:4747" -ForegroundColor Green
Write-Host 'On Windows, log in to Instagram, X or Reddit in Firefox: Chrome and Edge keep their logins locked to themselves.'
