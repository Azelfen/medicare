$ErrorActionPreference = 'Stop'

$projectId = 'demo-medicare'
$repoRoot = Split-Path -Parent $PSScriptRoot
$tempRoot = [System.IO.Path]::GetFullPath([System.IO.Path]::GetTempPath())
$configHome = Join-Path $tempRoot "medicare-firebase-cli-$([guid]::NewGuid().ToString('N'))"
$previousXdgConfigHome = $env:XDG_CONFIG_HOME

if (Test-Path -LiteralPath $configHome) {
  throw 'The unique temporary Firebase CLI configuration path already exists; refusing to reuse it.'
}

New-Item -ItemType Directory -Path $configHome | Out-Null
try {
  $env:XDG_CONFIG_HOME = $configHome
  Push-Location $repoRoot
  try {
    $testCommand = 'node seed/firestore-rules-emulator.test.mjs && node seed/staff-auth-emulator.test.mjs'
    & firebase emulators:exec --project $projectId --only auth,firestore $testCommand
    if ($LASTEXITCODE -ne 0) {
      throw "Firebase Emulator test runner exited with code $LASTEXITCODE."
    }
  } finally {
    Pop-Location
  }
} finally {
  if ($null -eq $previousXdgConfigHome) {
    Remove-Item Env:XDG_CONFIG_HOME -ErrorAction SilentlyContinue
  } else {
    $env:XDG_CONFIG_HOME = $previousXdgConfigHome
  }

  $resolvedConfigHome = [System.IO.Path]::GetFullPath($configHome)
  $tempRootPrefix = $tempRoot.TrimEnd([System.IO.Path]::DirectorySeparatorChar, [System.IO.Path]::AltDirectorySeparatorChar) + [System.IO.Path]::DirectorySeparatorChar
  if (!$resolvedConfigHome.StartsWith($tempRootPrefix, [System.StringComparison]::OrdinalIgnoreCase)) {
    throw 'Refusing to clean the Firebase CLI config path because it is outside the temporary directory.'
  }
  if (Test-Path -LiteralPath $resolvedConfigHome) {
    Remove-Item -LiteralPath $resolvedConfigHome -Recurse -Force
  }
}
