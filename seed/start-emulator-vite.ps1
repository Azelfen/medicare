$ErrorActionPreference = 'Stop'

function Assert-LocalPort([int] $Port) {
  $client = [System.Net.Sockets.TcpClient]::new()
  try {
    $client.Connect('127.0.0.1', $Port)
  } catch {
    throw "The local Firebase Emulator is not listening on 127.0.0.1:$Port. Start both Auth (9199) and Firestore (8085) Emulators first. Vite was not started."
  } finally {
    $client.Dispose()
  }
}

Assert-LocalPort 9199
Assert-LocalPort 8085

$env:VITE_FIREBASE_EMULATOR_MODE = 'true'
$env:VITE_FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9199'
$env:VITE_FIREBASE_FIRESTORE_EMULATOR_HOST = '127.0.0.1:8085'

Write-Host 'Starting Vite in isolated demo-medicare Emulator mode at http://127.0.0.1:4599'
Write-Host 'Firebase Web App environment values will not be used by the browser client in this mode.'
npm.cmd run dev -- --host 127.0.0.1 --port 4599 --strictPort
exit $LASTEXITCODE
