# Uploads public/data to Cloudflare R2, where the live site loads it from.
#
# Each file is gzipped and stored with Content-Encoding: gzip, so browsers download the
# small copy and unzip it themselves. (The line chunks barely shrink, as their block
# indexes are shuffled, but the points and meta do.) Files keep their state folders
# (ca/meta.json) under a folder named by -Version and are cached for a year, so after
# changing the data, upload to a new folder and point VITE_DATA_URL in
# .github/workflows/deploy-pages.yml at it. -State uploads one state's folder only.
#
# links.bin is the exception: the app reads slices of it with Range requests, which need
# the file as it is, so it goes up uncompressed.
#
# Needs a one-time `npx wrangler login`. Run from the repo root:
#   .\scripts\upload_data.ps1 -Bucket lodes-explorer-data -Version 2026-12-14

param(
  [Parameter(Mandatory = $true)][string]$Bucket,
  [Parameter(Mandatory = $true)][string]$Version,
  [string]$State = ""
)

$ErrorActionPreference = "Stop"
$env:WRANGLER_HIDE_BANNER = "true"  # it prints as an error, which would stop the script

$ranged = @("links.bin", "fips.bin")
$types = @{ ".bin" = "application/octet-stream"; ".json" = "application/json" }
$source = (Resolve-Path (Join-Path $PSScriptRoot "..\public\data")).Path
$staging = Join-Path ([System.IO.Path]::GetTempPath()) "lodes-explorer-upload"
New-Item -ItemType Directory -Force $staging | Out-Null

$root = if ($State) { Join-Path $source $State } else { $source }
$files = @(Get-ChildItem $root -File -Recurse)
$n = 0
foreach ($file in $files) {
  $n++
  $type = $types[$file.Extension]
  if (-not $type) { throw "No content type for $($file.Name)" }
  $key = $file.FullName.Substring($source.Length + 1).Replace("\", "/")

  if ($ranged -contains $file.Name) {
    $size = [math]::Round($file.Length / 1MB, 1)
    Write-Host "[$n/$($files.Count)] Uploading $key ($size MB, uncompressed for Range requests) to $Bucket/$Version/"
    npx wrangler r2 object put "$Bucket/$Version/$key" --file $file.FullName --remote `
      --content-type $type --cache-control "public, max-age=31536000, immutable"
    if ($LASTEXITCODE -ne 0) { throw "Upload of $key failed" }
    continue
  }

  $zipped = Join-Path $staging "upload.gz"
  $reader = [System.IO.File]::OpenRead($file.FullName)
  $output = [System.IO.File]::Create($zipped)
  $gzip = New-Object System.IO.Compression.GZipStream($output, [System.IO.Compression.CompressionLevel]::Optimal)
  try { $reader.CopyTo($gzip) } finally { $gzip.Dispose(); $output.Dispose(); $reader.Dispose() }

  $size = [math]::Round((Get-Item $zipped).Length / 1MB, 1)
  Write-Host "[$n/$($files.Count)] Uploading $key ($size MB gzipped) to $Bucket/$Version/"
  npx wrangler r2 object put "$Bucket/$Version/$key" --file $zipped --remote `
    --content-type $type --content-encoding gzip --cache-control "public, max-age=31536000, immutable"
  if ($LASTEXITCODE -ne 0) { throw "Upload of $key failed" }
}

Remove-Item -Recurse -Force $staging
Write-Host "Done. Point VITE_DATA_URL at https://$Bucket.peteratwoodmaps.com/$Version/"
