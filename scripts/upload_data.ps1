# Uploads public/data to Cloudflare R2, where the live site loads it from.
#
# Each file is gzipped and stored with Content-Encoding: gzip, so browsers download the
# small copy and unzip it themselves. (The line chunks barely shrink, as their block
# indexes are shuffled, but the points and meta do.) Files keep their state folders
# (ca/meta.json) under a folder named by -Version and are cached for a year, so after
# changing the data, upload to a new folder and point VITE_DATA_URL in
# .github/workflows/deploy-pages.yml at it. -State uploads those folders only (or
# state-outlines.bin), separated by commas; copies of the script can run at once on different ones.
#
# Only the line chunks that CONFIG.lineBudget (src/config.js) opens go up: the first one per
# state at 1,000,000 lines. Raise -LineChunks along with the budget.
#
# links.bin is the exception: the app reads slices of it with Range requests, which need
# the file as it is, so it goes up uncompressed.
#
# Needs a one-time `npx wrangler login`. Run from the repo root:
#   .\scripts\upload_data.ps1 -Bucket lodes-explorer-data -Version 2026-12-15c

param(
  [Parameter(Mandatory = $true)][string]$Bucket,
  [Parameter(Mandatory = $true)][string]$Version,
  [string]$State = "",
  [int]$LineChunks = 1
)

$ErrorActionPreference = "Stop"
$env:WRANGLER_HIDE_BANNER = "true"  # it prints as an error, which would stop the script

$ranged = @("links.bin", "fips.bin", "border-tiles.bin", "water-tiles.bin")
$types = @{ ".bin" = "application/octet-stream"; ".json" = "application/json"; ".webp" = "image/webp" }
$source = (Resolve-Path (Join-Path $PSScriptRoot "..\public\data")).Path
$staging = Join-Path ([System.IO.Path]::GetTempPath()) "lodes-explorer-upload-$PID"
New-Item -ItemType Directory -Force $staging | Out-Null

$roots = if ($State) { $State -split "," | ForEach-Object { Join-Path $source $_.Trim() } } else { $source }
$files = @(Get-ChildItem $roots -File -Recurse | Where-Object {
  -not ($_.Name -match '^lines-(\d+)\.bin$' -and [int]$Matches[1] -ge $LineChunks)
})

# Uploads one file, trying three times, as a long run meets the odd network error.
function Send-File([string]$Key, [string]$Path, [string[]]$Options) {
  foreach ($try in 1..3) {
    npx wrangler r2 object put "$Bucket/$Version/$Key" --file $Path --remote `
      --cache-control "public, max-age=31536000, immutable" @Options
    if ($LASTEXITCODE -eq 0) { return }
    Write-Host "Try $try of $Key failed"
    Start-Sleep -Seconds (5 * $try)
  }
  throw "Upload of $Key failed"
}

$n = 0
foreach ($file in $files) {
  $n++
  $type = $types[$file.Extension]
  if (-not $type) { throw "No content type for $($file.Name)" }
  $key = $file.FullName.Substring($source.Length + 1).Replace("\", "/")

  if ($ranged -contains $file.Name) {
    $size = [math]::Round($file.Length / 1MB, 1)
    Write-Host "[$n/$($files.Count)] Uploading $key ($size MB, uncompressed for Range requests) to $Bucket/$Version/"
    Send-File $key $file.FullName @("--content-type", $type)
    continue
  }

  $zipped = Join-Path $staging "upload.gz"
  $reader = [System.IO.File]::OpenRead($file.FullName)
  $output = [System.IO.File]::Create($zipped)
  $gzip = New-Object System.IO.Compression.GZipStream($output, [System.IO.Compression.CompressionLevel]::Optimal)
  try { $reader.CopyTo($gzip) } finally { $gzip.Dispose(); $output.Dispose(); $reader.Dispose() }

  $size = [math]::Round((Get-Item $zipped).Length / 1MB, 1)
  Write-Host "[$n/$($files.Count)] Uploading $key ($size MB gzipped) to $Bucket/$Version/"
  Send-File $key $zipped @("--content-type", $type, "--content-encoding", "gzip")
}

Remove-Item -Recurse -Force $staging
Write-Host "Done. Point VITE_DATA_URL at https://$Bucket.peteratwoodmaps.com/$Version/"
