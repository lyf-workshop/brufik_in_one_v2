$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
& npm.cmd run build
if ($LASTEXITCODE -ne 0) { throw 'Build failed' }
if ((Get-FileHash -LiteralPath 'dist/vision/face_landmarker.task').Hash -ne '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff') {
    throw 'Missing or invalid local vision model'
}
$dir = Join-Path $PWD 'output/portable'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$web = Join-Path $dir 'www'
if (Test-Path -LiteralPath $web) {
    $dir = Join-Path $PWD ('output/portable-' + [System.Guid]::NewGuid().ToString('N').Substring(0,8))
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    $web = Join-Path $dir 'www'
}
Copy-Item -LiteralPath 'dist' -Destination $web -Recurse
Copy-Item -LiteralPath 'scripts/portable.mjs','scripts/start.cmd','README.md' -Destination $dir
$licenses = New-Item -ItemType Directory -Force -Path (Join-Path $dir 'licenses')
Copy-Item -LiteralPath 'licenses/mediapipe.txt' -Destination $licenses.FullName
foreach ($name in @('three','lucide')) {
    Copy-Item -LiteralPath "node_modules/$name/LICENSE" -Destination (Join-Path $licenses.FullName "$name.txt")
}
Copy-Item -LiteralPath '../service/LICENSE' -Destination (Join-Path $licenses.FullName 'service.txt')
Copy-Item -LiteralPath '../hardware/firmware/LICENSE' -Destination (Join-Path $licenses.FullName 'firmware.txt')
Copy-Item -LiteralPath '../hardware/mechanical/LICENSE' -Destination (Join-Path $licenses.FullName 'mechanical.txt')
$archive = Join-Path $PWD 'output/Brufik-V2-Windows.zip'
& tar.exe -a -cf $archive -C $dir www licenses start.cmd portable.mjs README.md
if ($LASTEXITCODE -ne 0) { throw 'Archive failed' }
Write-Output $archive
