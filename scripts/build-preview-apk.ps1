# Build a local Android release APK for internal preview (Steve / sideload).
#
# Why C:\Users\Easte\kx?
# npm install on D:\kirox has been corrupting packages (Defender / path issues).
# A clean tree under the user profile installs fully and builds reliably.
#
# Usage (from anywhere):
#   powershell -ExecutionPolicy Bypass -File D:\kirox\scripts\build-preview-apk.ps1
#
# Output:
#   D:\kirox\builds\kirox-preview-latest.apk

$ErrorActionPreference = "Stop"

$SourceRoot = "D:\kirox"
$BuildRoot  = "C:\Users\Easte\kx"
$OutDir     = Join-Path $SourceRoot "builds"
$NodePath   = "C:\Program Files\nodejs"
$JavaHome   = "C:\Program Files\Microsoft\jdk-17.0.19.10-hotspot"
$AndroidHome = Join-Path $env:LOCALAPPDATA "Android\Sdk"
$GradleHome  = "C:\g"

function Require-Path($path, $label) {
  if (-not (Test-Path $path)) { throw "Missing $label : $path" }
}

Require-Path "$NodePath\node.exe" "Node.js"
Require-Path $JavaHome "JDK"
Require-Path $AndroidHome "Android SDK"
Require-Path (Join-Path $SourceRoot "package.json") "Kirox source"

$env:Path = "$NodePath;$JavaHome\bin;" + $env:Path
$env:JAVA_HOME = $JavaHome
$env:ANDROID_HOME = $AndroidHome
$env:ANDROID_SDK_ROOT = $AndroidHome
$env:GRADLE_USER_HOME = $GradleHome
$env:NODE_ENV = "production"
$env:NODE_BINARY = "$NodePath\node.exe"

if (-not (Test-Path $GradleHome)) { New-Item -ItemType Directory $GradleHome | Out-Null }
if (-not (Test-Path $BuildRoot)) { New-Item -ItemType Directory $BuildRoot | Out-Null }
if (-not (Test-Path $OutDir)) { New-Item -ItemType Directory $OutDir | Out-Null }

Write-Host "==> Syncing source $SourceRoot -> $BuildRoot (excluding node_modules / build caches)..."
& robocopy $SourceRoot $BuildRoot /E `
  /XD node_modules .git dist .expo android\.gradle android\app\build android\build builds _reanim _tmp* `
  /XF *.log *.tgz `
  /NFL /NDL /NJH /NJS /nc /ns /np | Out-Null
# robocopy exit codes 0-7 are success
if ($LASTEXITCODE -ge 8) { throw "robocopy failed with code $LASTEXITCODE" }

Set-Location $BuildRoot

if (-not (Test-Path "node_modules\react-native\package.json")) {
  Write-Host "==> npm install (first time or missing deps)..."
  & npm.cmd install --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { throw "npm install failed" }
}

# Sanity: incomplete installs produce broken codegen
$rnCount = (Get-ChildItem "node_modules\react-native" -Recurse -File -ErrorAction SilentlyContinue | Measure-Object).Count
if ($rnCount -lt 1000) {
  Write-Host "react-native looks incomplete ($rnCount files). Reinstalling deps..."
  & npm.cmd install --no-audit --no-fund
}

if (-not (Test-Path "android\gradlew.bat")) {
  Write-Host "==> expo prebuild android..."
  & node "node_modules\expo\bin\cli" prebuild --platform android
  if ($LASTEXITCODE -ne 0) { throw "expo prebuild failed" }
}

$gp = "android\gradle.properties"
if (Test-Path $gp) {
  $gpText = Get-Content $gp -Raw
  if ($gpText -notmatch "ReactNativeWebView_webkitVersion") {
    Add-Content $gp "`nReactNativeWebView_webkitVersion=1.12.1`nReactNativeWebView_kotlinVersion=2.0.21`n"
  }
}

# Minimal POMs for Expo local-maven AAR packages when missing (Gradle needs them)
Get-ChildItem "node_modules" -Directory -Force | ForEach-Object {
  $repo = Join-Path $_.FullName "local-maven-repo"
  if (-not (Test-Path $repo)) { return }
  Get-ChildItem $repo -Recurse -Filter "*.aar" | ForEach-Object {
    $aar = $_.FullName
    $pom = $aar -replace "\.aar$", ".pom"
    if (Test-Path $pom) { return }
    $file = [IO.Path]::GetFileNameWithoutExtension($aar)
    if ($file -notmatch "^(.*)-(\d+\.\d+\.\d+.*)$") { return }
    $artifactId = $Matches[1]
    $version = $Matches[2]
    $parts = $aar -split "[\\/]"
    $idx = [array]::IndexOf($parts, "local-maven-repo")
    if ($idx -lt 0) { return }
    $groupId = ($parts[($idx + 1)..($parts.Length - 4)] -join ".")
    @"
<?xml version="1.0" encoding="UTF-8"?>
<project xmlns="http://maven.apache.org/POM/4.0.0"><modelVersion>4.0.0</modelVersion>
<groupId>$groupId</groupId><artifactId>$artifactId</artifactId><version>$version</version><packaging>aar</packaging>
</project>
"@ | Set-Content $pom -Encoding UTF8
  }
}

Write-Host "==> Gradle assembleRelease..."
Set-Location (Join-Path $BuildRoot "android")
& .\gradlew.bat assembleRelease --no-daemon
if ($LASTEXITCODE -ne 0) { throw "Gradle build failed ($LASTEXITCODE). See android build output." }

$apk = Join-Path $BuildRoot "android\app\build\outputs\apk\release\app-release.apk"
if (-not (Test-Path $apk)) { throw "APK not found at $apk" }

$stamp = Get-Date -Format "yyyyMMdd-HHmm"
$latest = Join-Path $OutDir "kirox-preview-latest.apk"
$named  = Join-Path $OutDir "kirox-preview-$stamp.apk"
Copy-Item $apk $latest -Force
Copy-Item $apk $named -Force

$sizeMb = [math]::Round((Get-Item $latest).Length / 1MB, 2)
Write-Host ""
Write-Host "BUILD OK"
Write-Host "  $latest  ($sizeMb MB)"
Write-Host "  $named"
Write-Host ""
Write-Host "Sideload to Steve: copy the APK and allow install from unknown sources."
