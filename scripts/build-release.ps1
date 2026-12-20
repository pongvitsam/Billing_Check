<#
 สร้างไฟล์ติดตั้ง/อัพเดทบนเครื่องนี้ (ใช้เมื่อไม่ต้องการรอ GitHub Actions)
   .\scripts\build-release.ps1 -Version 1.0.1            # build อย่างเดียว → โฟลเดอร์ dist\
   .\scripts\build-release.ps1 -Version 1.0.1 -Publish   # build + ติดแท็ก + สร้าง GitHub Release (ต้องมี gh ล็อกอินแล้ว)
 ชื่อไฟล์ที่ได้คงที่: billing-check_windows_amd64.zip + checksums.txt (ตัวอัพเดทในโปรแกรมต้องการชื่อนี้)
#>
param(
  [Parameter(Mandatory = $true)][string]$Version,
  [switch]$Publish,
  [string]$Repo = "pongvitsam/Billing_Check"
)
$ErrorActionPreference = "Stop"
$Version = $Version.TrimStart("v")
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$dist = Join-Path $root "dist"
if (Test-Path $dist) { Remove-Item $dist -Recurse -Force }
New-Item -ItemType Directory $dist | Out-Null

go vet ./...
if ($LASTEXITCODE) { throw "go vet ไม่ผ่าน" }
go test ./...
if ($LASTEXITCODE) { throw "go test ไม่ผ่าน" }

$stage = Join-Path $dist "stage"
New-Item -ItemType Directory $stage | Out-Null
$env:CGO_ENABLED = "0"; $env:GOOS = "windows"; $env:GOARCH = "amd64"
go build -trimpath -ldflags "-s -w -X main.version=$Version" -o (Join-Path $stage "billing-check.exe") ./cmd/billing-check
if ($LASTEXITCODE) { throw "build billing-check ไม่สำเร็จ" }
go build -trimpath -ldflags "-s -w" -o (Join-Path $stage "bc-migrate.exe") ./cmd/bc-migrate
if ($LASTEXITCODE) { throw "build bc-migrate ไม่สำเร็จ" }
Copy-Item (Join-Path $root "docs\INSTALL.txt") $stage
$zip = Join-Path $dist "billing-check_windows_amd64.zip"
Compress-Archive -Path (Join-Path $stage "*") -DestinationPath $zip -CompressionLevel Optimal
Remove-Item $stage -Recurse -Force
$hash = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLower()
"$hash  billing-check_windows_amd64.zip" | Out-File -Encoding ascii (Join-Path $dist "checksums.txt")
Write-Host "สร้างเสร็จ: $zip" -ForegroundColor Green
Get-Content (Join-Path $dist "checksums.txt")

if ($Publish) {
  $tag = "v$Version"
  git tag $tag
  if ($LASTEXITCODE) { throw "ติดแท็ก $tag ไม่ได้ (มีอยู่แล้ว?)" }
  git push origin $tag
  $pre = @(); if ($Version -match "-") { $pre = @("--prerelease") }
  gh release create $tag $zip (Join-Path $dist "checksums.txt") --repo $Repo --title "Billing Check $tag" --generate-notes @pre
  if ($LASTEXITCODE) { throw "สร้าง Release ไม่สำเร็จ" }
  Write-Host "เผยแพร่ $tag แล้ว: https://github.com/$Repo/releases/tag/$tag" -ForegroundColor Green
}
