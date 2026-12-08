<#
    dsh-memory · Windows 开发入口。

    用法（在仓库根目录，或任意目录调用全路径）：
        scripts\win.cmd test      跑 JS 单元测试
        scripts\win.cmd doctor    检查 profile manifest 的 BOM（--fix 自动去掉）
        scripts\win.cmd pack      只打包，产物在 dist\
        scripts\win.cmd install   测试 + 打包 + 装进 desktop profile

    为什么用 .cmd 包一层：Windows 默认执行策略是 Restricted，直接跑 .ps1 会被拒绝。
#>

param(
    [Parameter(Position = 0)]
    [ValidateSet('test', 'doctor', 'pack', 'install')]
    [string]$Task = 'test'
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
Push-Location $repo
try {
    # ---- 定位 DSH 自带的 node / pnpm / dsh ----
    $appCandidates = @(
        $env:DSH_APP,
        '<DSH_APP>',
        (Join-Path $env:LOCALAPPDATA 'Programs\DeepSeek Harness')
    ) | Where-Object { $_ -and (Test-Path (Join-Path $_ 'DeepSeek Harness.exe')) }
    $app = $appCandidates | Select-Object -First 1

    if ($app) {
        $runtime = Join-Path $app 'resources\runtime'
        $node = Join-Path $runtime 'primary-runtime\dependencies\node\bin\node.exe'
        $pnpm = Join-Path $runtime 'primary-runtime\dependencies\pnpm\bin\pnpm.cjs'
        $dsh = Join-Path $runtime 'cli\bin\dsh.cmd'
    }

    if (-not (Test-Path $node)) { $node = (Get-Command node -ErrorAction SilentlyContinue).Source }
    if (-not $node) { throw '找不到 Node：设 $env:DSH_APP 指向 DSH 安装目录。' }
    $env:PATH = (Split-Path $node) + ';' + $env:PATH
    if (-not (Test-Path $pnpm)) { $pnpm = $null }
    if (-not (Test-Path $dsh)) { $dsh = (Get-Command dsh -ErrorAction SilentlyContinue).Source }

    Write-Host "repo : $repo"
    Write-Host "node : $node ($(& $node -v))"
    Write-Host ''

    function Invoke-Tests {
        Write-Host '== 测试 ==' -ForegroundColor Cyan
        # --test-isolation=none 只有 Node 24+ 支持；Node 22 用默认进程隔离。
        $major = [int](((& $node --version) -replace '^v', '').Split('.')[0])
        if ($major -ge 24) {
            & $node '--test' '--test-isolation=none' 'test/*.test.js'
        } else {
            & $node '--test' 'test/*.test.js'
        }
        if ($LASTEXITCODE -ne 0) { throw "测试失败（exit $LASTEXITCODE）" }
    }

    function Invoke-Doctor {
        Write-Host '== profile manifest 检查（BOM）==' -ForegroundColor Cyan
        # profile 的 package.json 带 BOM 会让 dsh 启动即崩。
        & $node 'scripts/check-profile-json.mjs' '--fix'
        if ($LASTEXITCODE -ne 0) { throw "profile 检查失败（exit $LASTEXITCODE）" }
    }

    function Invoke-Pack {
        if (-not $pnpm) { throw '找不到 pnpm.cjs。' }
        New-Item -ItemType Directory -Force -Path (Join-Path $repo 'dist') | Out-Null
        & $node $pnpm pack --pack-destination dist 2>&1 | Out-Host
        if ($LASTEXITCODE -ne 0) { throw "打包失败（exit $LASTEXITCODE）" }
        $tgz = Get-ChildItem (Join-Path $repo 'dist') -Filter '*.tgz' |
            Sort-Object LastWriteTime -Descending | Select-Object -First 1
        if (-not $tgz) { throw '打包没有产出 tgz' }
        return $tgz.FullName
    }

    switch ($Task) {
        'test' { Invoke-Tests }
        'doctor' { Invoke-Doctor }
        'pack' {
            $tgz = Invoke-Pack
            Write-Host "产物: $tgz"
        }
        'install' {
            Invoke-Tests
            $tgz = Invoke-Pack
            if (-not $dsh) { throw '找不到 dsh.cmd。' }
            Write-Host ''
            Write-Host '== 装进 profile desktop ==' -ForegroundColor Cyan
            & $dsh plugin --profile desktop add $tgz 2>&1 | Out-Host
            if ($LASTEXITCODE -ne 0) { throw "安装失败（exit $LASTEXITCODE）" }
            Write-Host ''
            Write-Host '装好了：彻底退出桌面端（含托盘）再开。' -ForegroundColor Yellow
        }
    }
}
finally {
    Pop-Location
}
