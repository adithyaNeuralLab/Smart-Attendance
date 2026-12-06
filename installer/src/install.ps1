param(
  [switch]$NoLaunch
)

$ErrorActionPreference = "Stop"

$InstallDir = Join-Path $env:LOCALAPPDATA "SmartAttendance"
$SourceDir = $PSScriptRoot
$PayloadZip = Join-Path $SourceDir "app-payload.zip"

Write-Host "=====================================================" -ForegroundColor Cyan
Write-Host " Installing Smart Attendance Monitoring System v3.0.0" -ForegroundColor Cyan
Write-Host "=====================================================" -ForegroundColor Cyan
Write-Host "Target directory: $InstallDir"

New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $InstallDir "data") | Out-Null

Write-Host "Extracting application files..."
$ProgressPreference = 'SilentlyContinue'
Expand-Archive -Path $PayloadZip -DestinationPath $InstallDir -Force

# Create .env if missing, generating a cryptographically random JWT_SECRET
$EnvPath = Join-Path $InstallDir ".env"
if (-not (Test-Path $EnvPath)) {
    $bytes = New-Object byte[] 32
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    $secret = ($bytes | ForEach-Object { $_.ToString("x2") }) -join ""
    $envContent = @"
PORT=5050
NODE_ENV=production
ALLOW_EPHEMERAL_JWT=true
MONGODB_URI=mongodb://127.0.0.1:27017/smart_attendance
MONGO_DATA_DIR=$InstallDir\data
JWT_SECRET=$secret
JWT_EXPIRE=7d
"@
    Set-Content -Path $EnvPath -Value $envContent -Encoding UTF8
}

# Create Uninstaller script
$UninstallScript = Join-Path $InstallDir "uninstall.ps1"
Set-Content -Path $UninstallScript -Value @"
`$InstallDir = "$InstallDir"
`$DesktopLink = Join-Path ([Environment]::GetFolderPath("Desktop")) "Smart Attendance System.lnk"
`$StartMenuDir = Join-Path ([Environment]::GetFolderPath("Programs")) "Smart Attendance System"
if (Test-Path `$DesktopLink) { Remove-Item `$DesktopLink -Force }
if (Test-Path `$StartMenuDir) { Remove-Item `$StartMenuDir -Recurse -Force }
Write-Host "Shortcuts removed. To delete all application files and data, remove: `$InstallDir"
"@ -Encoding UTF8

# Create Desktop & Start Menu shortcuts
$WshShell = New-Object -ComObject WScript.Shell
$ExePath = Join-Path $InstallDir "SmartAttendance.exe"

$DesktopPath = [Environment]::GetFolderPath("Desktop")
$DesktopShortcut = $WshShell.CreateShortcut((Join-Path $DesktopPath "Smart Attendance System.lnk"))
$DesktopShortcut.TargetPath = $ExePath
$DesktopShortcut.WorkingDirectory = $InstallDir
$DesktopShortcut.Description = "Launch Smart Attendance Monitoring System"
$DesktopShortcut.Save()

$StartMenuDir = Join-Path ([Environment]::GetFolderPath("Programs")) "Smart Attendance System"
New-Item -ItemType Directory -Force -Path $StartMenuDir | Out-Null
$MenuShortcut = $WshShell.CreateShortcut((Join-Path $StartMenuDir "Smart Attendance System.lnk"))
$MenuShortcut.TargetPath = $ExePath
$MenuShortcut.WorkingDirectory = $InstallDir
$MenuShortcut.Description = "Launch Smart Attendance Monitoring System"
$MenuShortcut.Save()

Write-Host ""
Write-Host "Installation completed successfully!" -ForegroundColor Green
Write-Host "Shortcuts added to Desktop and Start Menu."

if (-not $NoLaunch) {
  Write-Host "Launching Smart Attendance Monitoring System..."
  Start-Process -FilePath $ExePath -WorkingDirectory $InstallDir
}
