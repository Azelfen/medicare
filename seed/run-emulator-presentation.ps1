$ErrorActionPreference = 'Stop'

$projectId = 'demo-medicare'
$repoRoot = Split-Path -Parent $PSScriptRoot
$tempRoot = [System.IO.Path]::GetFullPath([System.IO.Path]::GetTempPath())
$configHome = Join-Path $tempRoot "medicare-presentation-cli-$([guid]::NewGuid().ToString('N'))"
$previousXdgConfigHome = $env:XDG_CONFIG_HOME

if (Test-Path -LiteralPath $configHome) {
  throw 'The unique temporary Firebase CLI configuration path already exists; refusing to reuse it.'
}
New-Item -ItemType Directory -Path $configHome | Out-Null
$firebaseConfigPath = Join-Path $configHome 'firebase.json'
$firebaseConfig = @{
  firestore = @{ rules = (Join-Path $repoRoot 'firestore.rules') }
  emulators = @{
    auth = @{ host = '127.0.0.1'; port = 9199 }
    firestore = @{ host = '127.0.0.1'; port = 8085 }
    hub = @{ host = '127.0.0.1'; port = 4597 }
    logging = @{ host = '127.0.0.1'; port = 4598 }
    ui = @{ enabled = $false }
  }
}
$firebaseConfig | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $firebaseConfigPath -Encoding utf8

$env:VITE_FIREBASE_EMULATOR_MODE = 'true'
$env:VITE_FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9199'
$env:VITE_FIREBASE_FIRESTORE_EMULATOR_HOST = '127.0.0.1:8085'
$env:XDG_CONFIG_HOME = $configHome

try {
  Push-Location $repoRoot
  try {
    $command = 'powershell -NoProfile -ExecutionPolicy Bypass -File seed/seed-presentation-emulator.ps1 && npm.cmd run dev:emulator'
    & firebase emulators:exec --config $firebaseConfigPath --project $projectId --only auth,firestore $command
    if ($LASTEXITCODE -ne 0) { throw "Local Emulator presentation exited with code $LASTEXITCODE." }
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
