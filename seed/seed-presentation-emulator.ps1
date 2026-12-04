$ErrorActionPreference = 'Stop'

$env:GCLOUD_PROJECT = 'demo-medicare'
$env:FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9199'
$env:FIRESTORE_EMULATOR_HOST = '127.0.0.1:8085'

foreach ($port in @(9199, 8085)) {
  $client = [System.Net.Sockets.TcpClient]::new()
  try {
    $client.Connect('127.0.0.1', $port)
  } catch {
    throw "Cannot seed: expected the local demo Emulator on 127.0.0.1:$port. No Firebase connection was made."
  } finally {
    $client.Dispose()
  }
}

node (Join-Path $PSScriptRoot 'presentation-emulator-seed.mjs')
if ($LASTEXITCODE -ne 0) { throw "Presentation fixture seed failed with exit code $LASTEXITCODE." }
