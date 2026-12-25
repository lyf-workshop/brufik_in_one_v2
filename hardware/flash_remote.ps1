#requires -Version 5.1
<#
.SYNOPSIS
Build on Windows and update a USB-connected Deskbot v2 through a Raspberry Pi.
.DESCRIPTION
Writes the application at 0x10000 on a board with the Deskbot v2 partition table.
Use -Check to build, transfer and verify without opening the serial port.
#>
[CmdletBinding()]
param(
    [ValidatePattern('^[A-Za-z0-9_][A-Za-z0-9_.@-]*$')]
    [string]$PiHost = 'raspberrypi-via-aliyun',

    [ValidatePattern('^/dev/[A-Za-z0-9_./:+-]+$')]
    [string]$Port,

    [ValidatePattern('^[/A-Za-z0-9_.-]+$')]
    [string]$PiPython = '.venvs/deskbot-s3/bin/python',

    [ValidatePattern('^[A-Za-z0-9_-]+$')]
    [string]$Environment = 'seeed_xiao_esp32s3',

    [ValidateRange(115200, 921600)]
    [int]$Baud = 460800,

    [string]$Pio,
    [string]$CoreDir,
    [string]$Image,
    [switch]$Check,
    [switch]$NoReset
)

$ErrorActionPreference = 'Stop'
$ssh = (Get-Command ssh.exe -CommandType Application).Source
$scp = (Get-Command scp.exe -CommandType Application).Source
$sshOptions = @('-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'StrictHostKeyChecking=yes')

if (-not $Image) {
    if (-not $Pio) {
        $repoRoot = Split-Path -Parent $PSScriptRoot
        $candidates = @(
            (Join-Path $PSScriptRoot '.venv/Scripts/pio.exe')
            (Join-Path $repoRoot '.venv/Scripts/pio.exe')
            (Join-Path ([IO.Path]::GetTempPath()) 'deskbot-platformio/Scripts/platformio.exe')
        )
        $command = Get-Command pio.exe, platformio.exe -CommandType Application -ErrorAction SilentlyContinue |
            Select-Object -First 1
        if ($command) { $candidates = @($command.Source) + $candidates }
        $Pio = $candidates | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
        if (-not $Pio) { throw 'PlatformIO is missing. Install it or pass -Pio with its executable path.' }
    }

    $previousCoreDir = $env:PLATFORMIO_CORE_DIR
    try {
        if ($CoreDir) { $env:PLATFORMIO_CORE_DIR = $CoreDir }
        & $Pio run --project-dir $PSScriptRoot --environment $Environment
        if ($LASTEXITCODE -ne 0) { throw 'PlatformIO build failed.' }
    } finally {
        $env:PLATFORMIO_CORE_DIR = $previousCoreDir
    }
    $buildDir = $env:PLATFORMIO_BUILD_DIR
    if (-not $buildDir) { $buildDir = '.pio/build' }
    if (-not [IO.Path]::IsPathRooted($buildDir)) {
        $buildDir = Join-Path $PSScriptRoot $buildDir
    }
    $Image = Join-Path $buildDir "$Environment/firmware.bin"
}

$firmware = Get-Item -LiteralPath $Image
# The ESP32-S3 header identifies the chip. An app descriptor rules out a factory image.
$appDescriptorMagic = [Convert]::ToUInt32('ABCD5432', 16)
$header = New-Object byte[] 36
$stream = [IO.File]::OpenRead($firmware.FullName)
try {
    if ($stream.Length -gt 0x6f0000 -or $stream.Read($header, 0, $header.Length) -ne $header.Length -or
        $header[0] -ne 0xe9 -or [BitConverter]::ToUInt16($header, 12) -ne 9 -or
        [BitConverter]::ToUInt32($header, 32) -ne $appDescriptorMagic) {
        throw 'Expected a Deskbot ESP32-S3 application image that fits at 0x10000. Use firmware.bin.'
    }
} finally {
    $stream.Dispose()
}
$sha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $firmware.FullName).Hash.ToLowerInvariant()

$remoteScript = @'
set -eu
dir=$1
sha256=$2
port=$3
python=$4
baud=$5
after=$6
mode=$7

if [ "$port" = auto ]; then
    set -- /dev/serial/by-id/*Espressif*
    if [ "$#" -ne 1 ] || [ ! -c "$1" ]; then
        echo 'Connect one Espressif USB device or choose its serial device with -Port.' >&2
        exit 1
    fi
    port=$1
fi
if [ ! -c "$port" ] || [ ! -r "$port" ] || [ ! -w "$port" ]; then
    printf 'Serial port missing or inaccessible: %s\n' "$port" >&2
    exit 1
fi

case "$python" in
    /* | python3) ;;
    *) python="$HOME/$python" ;;
esac
"$python" -m esptool version
cd "$dir"
printf '%s  firmware.bin\n' "$sha256" | sha256sum -c -
printf 'Raspberry Pi serial port: %s\n' "$port"
if [ "$mode" = check ]; then
    echo 'Preflight passed. No serial connection or flash write was performed.'
    exit 0
fi

mkdir -p "$HOME/.cache"
exec 9>"$HOME/.cache/deskbot-remote-flash.lock"
if ! flock -n 9; then
    echo 'Another Deskbot flash is running on this Raspberry Pi.' >&2
    exit 1
fi
ESPTOOL_OPEN_PORT_ATTEMPTS=6 "$python" -m esptool --chip esp32s3 --port "$port" \
    --baud "$baud" --after "$after" write_flash 0x10000 firmware.bin
'@

$portArg = if ($Port) { $Port } else { 'auto' }
$after = if ($NoReset) { 'no_reset' } else { 'hard_reset' }
$mode = if ($Check) { 'check' } else { 'flash' }

$remoteDir = & $ssh @sshOptions $PiHost 'mktemp -d /tmp/deskbot-flash.XXXXXXXX'
if ($LASTEXITCODE -ne 0 -or $remoteDir -cnotmatch '^/tmp/deskbot-flash\.[A-Za-z0-9]{8}$') {
    throw 'Could not create a temporary directory on the Raspberry Pi.'
}

try {
    Write-Host "Uploading $($firmware.Name) to $PiHost"
    & $scp @sshOptions $firmware.FullName "$($PiHost):$remoteDir/firmware.bin"
    if ($LASTEXITCODE -ne 0) { throw 'Firmware transfer failed.' }

    # Strip CR from Windows PowerShell's native stdin so Bash sees a Unix script.
    $command = "tr -d '\r' | bash -s -- '$remoteDir' '$sha256' '$portArg' '$PiPython' '$Baud' '$after' '$mode'"
    $remoteScript | & $ssh -T @sshOptions $PiHost $command
    if ($LASTEXITCODE -ne 0) { throw 'Raspberry Pi firmware operation failed. See esptool or SSH output above.' }

    if (-not $Check -and $NoReset) {
        Write-Host 'Firmware verified. Power-cycle the robot when ready to start it.'
    }
} finally {
    & $ssh @sshOptions $PiHost "rm -f -- '$remoteDir/firmware.bin' && rmdir -- '$remoteDir'"
    if ($LASTEXITCODE -ne 0) { Write-Warning "Could not clean up $remoteDir on $PiHost." }
}
