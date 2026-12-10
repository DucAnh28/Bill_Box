# Installs graphify's git hooks (auto-rebuild of graphify-out/ after commits, checkouts, merges).
# Hooks live in .git/hooks and are NOT committed, so run this once on EACH machine
# that should keep the graph fresh (Laptop Windows; HomeServer uses scripts/install-graphify-hook.sh).
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)

$py = $null
foreach ($c in @('python', 'py')) {
  $cmd = Get-Command $c -ErrorAction SilentlyContinue
  if ($cmd) { & $cmd.Source -c "import graphify" 2>$null; if ($LASTEXITCODE -eq 0) { $py = $cmd.Source; break } }
}
if (-not $py) { throw "graphify not found. Install it first:  python -m pip install graphifyy   (Python 3.11.5 - 3.14)" }

& $py -m graphify hook install
& $py -m graphify hook status
