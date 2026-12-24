$ErrorActionPreference = 'Stop'
$url = 'http://127.0.0.1:5178/'

function Test-BrufikServer {
    $request = [System.Net.WebRequest]::Create($url)
    $request.Proxy = $null
    $request.AllowAutoRedirect = $false
    $request.Timeout = 3000
    $request.ReadWriteTimeout = 3000
    $occupied = '端口 5178 已被其他程序占用或没有响应。请检查占用程序后重试。'
    try {
        $response = $request.GetResponse()
    } catch [System.Net.WebException] {
        if ($_.Exception.Status -eq [System.Net.WebExceptionStatus]::ConnectFailure) {
            return $false
        }
        throw $occupied
    }

    try {
        $reader = [System.IO.StreamReader]::new($response.GetResponseStream())
        $html = $reader.ReadToEnd()
        if ($response.StatusCode -eq 200 -and $html -match '(?is)<meta\b[^>]*\bbrufik-simulator\b[^>]*>') {
            return $true
        }
        throw $occupied
    } finally {
        if ($reader) { $reader.Dispose() }
        $response.Dispose()
    }
}

try {
    Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
    # npm 安装和生成模型期间端口尚未监听，用命名互斥量挡住重复双击。
    $first = $false
    $launcher = [System.Threading.Mutex]::new($false, 'Local\BrufikSimulator_5178', [ref]$first)
    if (Test-BrufikServer) {
        Write-Host "小歪模拟器已在运行，正在打开 $url"
        Start-Process -FilePath $url
        exit 0
    }
    if (-not $first) {
        Write-Host '小歪模拟器正在启动，准备好后会自动打开浏览器。'
        exit 0
    }

    if (-not (Get-Command npm.cmd -ErrorAction SilentlyContinue)) {
        throw '找不到 npm。请安装 Node.js 和 npm 后重试。'
    }
    if (-not (Test-Path -LiteralPath '.\node_modules' -PathType Container)) {
        Write-Host '首次启动，正在安装依赖，请稍候。'
        & npm.cmd ci
        if ($LASTEXITCODE -ne 0) { throw '依赖安装失败，请查看上方 npm 输出。' }
    }
    Write-Host "正在准备小歪模型，稍后会自动打开 $url"
    Write-Host '请保持此窗口打开。要停止模拟器，请在这里按 Ctrl+C。'
    & npm.cmd run dev -- --open
    if ($LASTEXITCODE -ne 0) { throw '模拟器启动失败或已停止，请查看上方输出。' }
} catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
} finally {
    if ($launcher) { $launcher.Dispose() }
}
