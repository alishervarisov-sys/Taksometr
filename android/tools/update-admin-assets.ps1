$ErrorActionPreference = 'Stop'

$repository = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$webProject = Join-Path $repository 'admin-panel'
$staging = Join-Path $repository '.verification/android-admin-web'
$embedded = Join-Path $repository 'android/app/src/main/assets/admin'

Push-Location $webProject
try {
    & npm.cmd run build -- --outDir $staging
    if ($LASTEXITCODE -ne 0) {
        throw 'Admin web build failed. Embedded assets were not updated.'
    }
} finally {
    Pop-Location
}

$html = Get-Content -LiteralPath (Join-Path $staging 'index.html') -Raw
$bundle = [regex]::Match($html, '/assets/index-[^" ]+\.js').Value
if (-not $bundle -or -not (Test-Path -LiteralPath (Join-Path $staging $bundle.TrimStart('/')))) {
    throw 'Admin web build is missing its entry bundle.'
}

# Keep the previous embedded copy until the complete web build has succeeded.
$prepared = Join-Path $repository ('.verification/android-admin-prepared-' + [guid]::NewGuid())
Copy-Item -LiteralPath $staging -Destination $prepared -Recurse
[System.IO.File]::WriteAllText(
    (Join-Path $prepared 'index.html'),
    $html.Replace("`r`n", "`n"),
    [System.Text.UTF8Encoding]::new($false)
)
$backup = Join-Path $repository ('.verification/android-admin-backup-' + [guid]::NewGuid())
if ((Test-Path -LiteralPath $embedded)) {
    $resolvedEmbedded = (Resolve-Path -LiteralPath $embedded).Path
    $assetsRoot = (Resolve-Path -LiteralPath (Join-Path $repository 'android/app/src/main/assets')).Path
    if ($resolvedEmbedded -ne (Join-Path $assetsRoot 'admin')) {
        throw 'Unexpected embedded admin directory.'
    }
    Move-Item -LiteralPath $resolvedEmbedded -Destination $backup
}
try {
    Move-Item -LiteralPath $prepared -Destination $embedded
} catch {
    if ((Test-Path -LiteralPath $backup) -and -not (Test-Path -LiteralPath $embedded)) {
        Move-Item -LiteralPath $backup -Destination $embedded
    }
    throw
}

Write-Output "Updated embedded admin panel with $bundle"
