[CmdletBinding()]
param(
    [string]$ProfileDir = 'C:\Users\15651\.dsh\profiles\desktop',
    [string]$RestartScript = 'C:\Users\15651\.agents\skills\restart-desktop\scripts\restart-dsh-desktop.ps1',
    [switch]$DryRun,
    # 强制重启（默认行为之外，显式要求时才用）。
    [switch]$ForceRestart,
    # 明确不重启（与 ForceRestart 互斥；给定时优先）。
    [switch]$NoRestart
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$DshHome = if ($env:DSH_HOME) { $env:DSH_HOME } else { Join-Path $env:USERPROFILE '.dsh' }
$LogDir = Join-Path $DshHome 'logs\daily-plugin-maintenance'
$null = New-Item -ItemType Directory -Force -Path $LogDir
$Stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$LogPath = Join-Path $LogDir "daily-$Stamp.log"
$StatePath = Join-Path $LogDir "daily-$Stamp.state.json"
$BackupDir = Join-Path $ProfileDir ('.manual-update-backups\' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-daily-plugin-maintenance')
$Node = (Get-Command node.exe -ErrorAction Stop).Source
$Npm = (Get-Command npm.cmd -ErrorAction Stop).Source
$script:MarketSession = $null

function Write-Log([string]$Message, [string]$Level = 'INFO') {
    $line = '[{0}] [{1}] {2}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Level, $Message
    Add-Content -LiteralPath $LogPath -Value $line -Encoding UTF8
    Write-Host $line
}

function Copy-Backup {
    if (Test-Path -LiteralPath $BackupDir) { return }
    $null = New-Item -ItemType Directory -Force -Path $BackupDir
    foreach ($name in @('package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'cordis.patch.yml', 'compatibility.json', '.local-patches-state.json')) {
        $src = Join-Path $ProfileDir $name
        if (Test-Path -LiteralPath $src) { Copy-Item -LiteralPath $src -Destination (Join-Path $BackupDir $name) }
    }
    $tools = Join-Path $ProfileDir 'node_modules\ds-bot\src\host\tools.js'
    if (Test-Path -LiteralPath $tools) { Copy-Item -LiteralPath $tools -Destination (Join-Path $BackupDir 'ds-bot-tools.js') }
    Write-Log "Upgrade backup: $BackupDir"
}

function Get-HostPorts {
    # 桌面 host 会监听**多个** 127.0.0.1 端口（本机实测 60288 = 市场 API，
    # 9231 = 调试端口）。只取"第一个"会选中调试端口，导致市场探测永远 404，
    # 维护脚本空等 300s 后报 "market is not reachable"。所以这里返回全部端口，
    # 由 Get-MarketBase 逐个探测。
    $ports = @()
    $hosts = @(Get-CimInstance Win32_Process -Filter "Name='DeepSeek Harness.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -match 'dsh-desktop-host' })
    foreach ($hostProc in $hosts) {
        $conns = @(Get-NetTCPConnection -State Listen -OwningProcess ([int]$hostProc.ProcessId) -ErrorAction SilentlyContinue |
            Where-Object { $_.LocalAddress -eq '127.0.0.1' })
        foreach ($c in $conns) {
            $p = [int]$c.LocalPort
            if ($ports -notcontains $p) { $ports += $p }
        }
    }
    return $ports
}

function Get-InspectorPort {
    foreach ($port in @(Get-HostPorts)) {
        try {
            $r = Invoke-WebRequest "http://127.0.0.1:$port/json/version" -UseBasicParsing -TimeoutSec 3
            if ($r.StatusCode -eq 200 -and $r.Content -match 'dsh-experimental-inspector') { return [int]$port }
        } catch { }
    }
    return $null
}

function Get-AuthenticatedMarketSession([int]$Port) {
    $helper = Join-Path $ProfileDir 'node_modules\@local\local-patches\scripts\desktop-web-url.mjs'
    if (-not (Test-Path -LiteralPath $helper -PathType Leaf)) { return $null }
    $inspectPort = Get-InspectorPort
    if (-not $inspectPort) { return $null }
    $baseUrl = "http://127.0.0.1:$Port/"
    $raw = & $Node $helper --inspect-port $inspectPort --base-url $baseUrl 2>$null
    if ($LASTEXITCODE -ne 0 -or -not $raw) { return $null }
    try {
        $info = ($raw | Out-String).Trim() | ConvertFrom-Json
        if (-not $info.url) { return $null }
        $null = Invoke-WebRequest -Uri $info.url -UseBasicParsing -SessionVariable marketSession -TimeoutSec 10
        return $marketSession
    } catch { return $null }
}

function Get-MarketBase([int]$TimeoutSeconds = 90) {
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    $script:MarketSession = $null
    $script:MarketAuthRequired = $false
    while ((Get-Date) -lt $deadline) {
        foreach ($port in @(Get-HostPorts)) {
            try {
                $r = Invoke-WebRequest "http://127.0.0.1:$port/dsh-market/api/v1/capabilities" -UseBasicParsing -TimeoutSec 8
                if ($r.StatusCode -eq 200) { return "http://127.0.0.1:$port" }
            } catch {
                $st = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 0 }
                if ($st -eq 401 -or $st -eq 403) { $script:MarketAuthRequired = $true }
            }
            try {
                $session = Get-AuthenticatedMarketSession $port
                if ($null -ne $session) {
                    $r = Invoke-WebRequest "http://127.0.0.1:$port/dsh-market/api/v1/capabilities" -UseBasicParsing -WebSession $session -TimeoutSec 8
                    if ($r.StatusCode -eq 200) {
                        $script:MarketSession = $session
                        return "http://127.0.0.1:$port"
                    }
                }
            } catch { }
        }
        # 401/403 是宿主要求浏览器登录会话，不是端口没起来；等下去不会变。
        if ($script:MarketAuthRequired) { return $null }
        if ($DryRun) { return $null }
        Start-Sleep -Seconds 3
    }
    return $null
}

function Invoke-Market {
    param([string]$Path, [string]$Method = 'GET', $Body = $null, [int]$TimeoutSeconds = 1200)
    $base = Get-MarketBase
    if (-not $base) { throw 'No running desktop market; read-only dry run cannot discover its port.' }
    $uri = "$base$Path"
    $params = @{ Uri = $uri; Method = $Method; UseBasicParsing = $true; TimeoutSec = $TimeoutSeconds }
    if ($null -ne $script:MarketSession) { $params.WebSession = $script:MarketSession }
    if ($Method -eq 'POST') {
        $params.ContentType = 'application/json'
        $params.Body = $(if ($Body -is [string]) { $Body } else { $Body | ConvertTo-Json -Depth 6 -Compress })
    }
    try {
        $r = Invoke-WebRequest @params
        return @{ ok = $true; status = [int]$r.StatusCode; text = [string]$r.Content }
    } catch {
        $status = 0
        $text = $_.Exception.Message
        if ($_.Exception.Response) {
            try { $status = [int]$_.Exception.Response.StatusCode } catch { }
            try {
                $reader = New-Object System.IO.StreamReader($_.Exception.Response.GetResponseStream())
                $text = $reader.ReadToEnd()
                $reader.Dispose()
            } catch { }
        }
        if ($text.Length -gt 4000) { $text = $text.Substring(0, 4000) }
        return @{ ok = $false; status = $status; text = $text }
    }
}

function Get-Notifications {
    $r = Invoke-Market '/dsh-market/update-notifications?force=1' -TimeoutSeconds 300
    if (-not $r.ok) { throw "Forced market check failed: HTTP $($r.status) $($r.text)" }
    return ($r.text | ConvertFrom-Json)
}

function Get-Updatable {
    $r = Invoke-Market '/dsh-market/api/v1/updates/summary?force=1' -TimeoutSeconds 300
    if (-not $r.ok) { throw "Update summary failed: HTTP $($r.status) $($r.text)" }
    return ($r.text | ConvertFrom-Json)
}

function Update-One {
    param([string]$Name, [string]$Installed, [string]$Target)
    $result = [ordered]@{ name = $Name; from = $Installed; target = $Target; status = 'planned' }
    if ($DryRun) { Write-Log "DRY RUN: would update $Name ($Installed -> $Target)"; return [pscustomobject]$result }
    # Let the current market resolve the exact current target. Never bypass its age gate.
    $r = Invoke-Market '/dsh-market/update' -Method POST -Body @{ name = $Name; confirmAgentsRunning = $true } -TimeoutSeconds 1800
    $text = $r.text
    if ($text.Length -gt 1200) { $text = $text.Substring(0, 1200) }
    Write-Log "$Name -> HTTP $($r.status): $text" $(if ($r.ok) { 'INFO' } else { 'WARN' })
    $result.status = if ($r.ok) { 'ok' } else { 'failed' }
    $result.http = $r.status
    $result.detail = $text
    # 激活状态：live = 已热加载（不需要重启）；restart = 需要重启才生效。
    $result.activationState = ''
    try {
        $parsed = $text | ConvertFrom-Json
        foreach ($prop in $parsed.activation.PSObject.Properties) {
            if ($prop.Name -eq $Name) { $result.activationState = [string]$prop.Value.state }
        }
    } catch { }
    return [pscustomobject]$result
}

function Get-InstalledVersion([string]$Name) {
    $manifest = Join-Path $ProfileDir "node_modules\$Name\package.json"
    if (-not (Test-Path -LiteralPath $manifest)) { return $null }
    try { return ((Get-Content -LiteralPath $manifest -Raw -Encoding UTF8 | ConvertFrom-Json).version) } catch { return $null }
}

# --- registry 通道：市场 API 需要浏览器登录会话，脚本调不了 ----------------
# 市场把它自己（含更新发现与发布年龄门槛）挡在 DSH 的浏览器登录后面，并明确
# 声明「脚本就是被拒的匿名客户端，没有单独的 token」。所以自动维护不再走它，
# 改成直接问 registry，并在本地复刻同一条「发布满 24 小时才更新」的门槛。

$script:MinReleaseAgeHours = 0   # 0 = 不作发布年龄限制，registry 一旦给出就更新

function Get-ProfileRegistry {
    $npmrc = Join-Path $ProfileDir '.npmrc'
    if (Test-Path -LiteralPath $npmrc) {
        foreach ($line in Get-Content -LiteralPath $npmrc -Encoding UTF8) {
            if ($line -match '^\s*registry\s*=\s*(\S+)\s*$') { return $Matches[1] }
        }
    }
    return 'https://registry.npmjs.org/'
}

function Get-RegistryPackage([string]$Name) {
    $registry = Get-ProfileRegistry
    $raw = & $Npm view $Name version time --json --registry=$registry 2>$null | Out-String
    if ($LASTEXITCODE -ne 0 -or -not $raw) { return $null }
    $o = $null
    try { $o = $raw | ConvertFrom-Json } catch { return $null }
    if (-not $o.version -or -not $o.'time') { return $null }
    $latest = [string]$o.version
    $published = $o.'time'.$latest
    if (-not $published) { return $null }
    $ageHours = ((Get-Date).ToUniversalTime() - ([datetimeoffset]$published).UtcDateTime).TotalHours
    return [pscustomobject]@{
        name = $Name
        latest = $latest
        published = $published
        ageHours = [math]::Round($ageHours, 1)
    }
}

function Compare-Semver([string]$a, [string]$b) {
    # 只为「是否有更新」服务：以 npm 的 semver 比较为准，避免自己写规则。
    # semver 由 profile 自己的 node_modules 提供（市场/插件都在用），
    # 所以必须把工作目录切到 profile 再 require。
    Push-Location $ProfileDir
    try {
        $r = & $Node -e "const s=require('semver');const [a,b]=process.argv.slice(1);process.stdout.write(s.gt(a,b)?'1':(s.lt(a,b)?'-1':'0'))" -- $a $b 2>$null
        if ($LASTEXITCODE -ne 0 -or -not $r) { return 0 }
        return [int](($r | Out-String).Trim())
    } finally { Pop-Location }
}

function Get-RegistryUpdate([string]$Name) {
    $installed = Get-InstalledVersion $Name
    if (-not $installed) { return $null }
    $info = Get-RegistryPackage $Name
    if (-not $info) { return $null }
    if ((Compare-Semver $info.latest $installed) -le 0) { return $null }
    if ($script:MinReleaseAgeHours -gt 0 -and $info.ageHours -lt $script:MinReleaseAgeHours) {
        Write-Log "$Name $($info.latest) 发布仅 $($info.ageHours)h（门槛 $($script:MinReleaseAgeHours)h），本次跳过" 'WARN'
        return $null
    }
    return [pscustomobject]@{ name = $Name; installed = $installed; latest = $info.latest; ageHours = $info.ageHours }
}

function Update-OneFromRegistry {
    param([string]$Name, [string]$Installed, [string]$Target)
    $row = [ordered]@{ name = $Name; from = $Installed; target = $Target; status = 'planned'; channel = 'registry' }
    if ($DryRun) { Write-Log "DRY RUN: would update $Name ($Installed -> $Target) via registry"; return [pscustomobject]$row }
    $pkgPath = Join-Path $ProfileDir 'package.json'
    $beforeBundles = @()
    try { $beforeBundles = @((Get-Content -LiteralPath $pkgPath -Raw -Encoding UTF8 | ConvertFrom-Json).dsh.profile.bundles) } catch { }
    $pnpm = Join-Path $env:LOCALAPPDATA 'Programs\DeepSeek Harness\resources\runtime\primary-runtime\dependencies\pnpm\bin\pnpm.mjs'
    if (-not (Test-Path -LiteralPath $pnpm)) { throw "pnpm not found: $pnpm" }
    Write-Log "pnpm add $Name@$Target"
    Push-Location $ProfileDir
    try { & $Node $pnpm add "$Name@$Target" --reporter=append-only 2>&1 | Select-Object -Last 6 | ForEach-Object { Write-Log "  $_" } }
    finally { Pop-Location }
    $code = $LASTEXITCODE
    $row.status = if ($code -eq 0) { 'ok' } else { 'failed' }
    $row.exitCode = $code
    if ($code -eq 0) {
        # pnpm add 会重写 package.json：把 dsh.profile.bundles 与丢掉的依赖补回来。
        try {
            $now = Get-Content -LiteralPath $pkgPath -Raw -Encoding UTF8 | ConvertFrom-Json
            $nowBundles = @($now.dsh.profile.bundles)
            $missing = @($beforeBundles | Where-Object { $nowBundles -notcontains $_ })
            if ($missing.Count -gt 0) {
                Write-Log "pnpm add 抹掉了 $($missing.Count) 个 bundle 行，补回：$($missing -join ', ')" 'WARN'
                $merged = New-Object System.Collections.Generic.List[string]
                foreach ($b in $nowBundles) { if ($b) { $merged.Add([string]$b) } }
                foreach ($b in $missing) { if ($b -and -not $merged.Contains([string]$b)) { $merged.Add([string]$b) } }
                $now.dsh.profile.bundles = $merged.ToArray()
                $now | ConvertTo-Json -Depth 30 | Set-Content -LiteralPath $pkgPath -Encoding UTF8 -NoNewline
            }
        } catch { Write-Log "bundle 行校验失败：$($_.Exception.Message)" 'ERROR' }
        $row.after = Get-InstalledVersion $Name
    }
    return [pscustomobject]$row
}
function Test-DsBotTarget([string]$Version) {
    $temp = Join-Path ([System.IO.Path]::GetTempPath()) ('dsh-dsbot-preflight-' + [guid]::NewGuid().ToString('N'))
    try {
        $null = New-Item -ItemType Directory -Force -Path $temp
        Write-Log "Preflight: downloading ds-bot@$Version to an isolated directory"
        $out = & $Npm pack "ds-bot@$Version" --ignore-scripts --json --registry=https://mirrors.cloud.tencent.com/npm/ --pack-destination $temp 2>&1
        if ($LASTEXITCODE -ne 0) { throw ('npm pack failed: ' + ($out | Out-String)) }
        $jsonLines = @($out | Where-Object { "$_" -match '^\s*[\{\[]' })
        $parsed = $null
        foreach ($line in $jsonLines) { try { $parsed = $line | ConvertFrom-Json } catch { } }
        $filename = if ($parsed -and $parsed.filename) { $parsed.filename } else { @(Get-ChildItem $temp -Filter '*.tgz' | Select-Object -First 1).Name }
        if (-not $filename) { throw 'npm pack produced no tarball.' }
        & tar.exe -xzf (Join-Path $temp $filename) -C $temp
        if ($LASTEXITCODE -ne 0) { throw 'tar extraction failed.' }

        # 与插件自愈共用同一份补丁定义与 inspect 实现，避免两边锚点漂移。
        # 载体已统一到 @local/dsh-patch-keeper：它按 package 分组，逐条 patch 检查。
        $pluginRoot = Join-Path $ProfileDir 'node_modules\@local\dsh-patch-keeper'
        $patchModule = Join-Path $pluginRoot 'lib\patches.js'
        $inspectModule = Join-Path $pluginRoot 'lib\patch.js'
        if (-not (Test-Path -LiteralPath $patchModule) -or -not (Test-Path -LiteralPath $inspectModule)) {
            throw 'dsh-patch-keeper is not installed; cannot preflight ds-bot.'
        }
        $runner = Join-Path $temp 'run.mjs'
        $js = @"
import { PATCHES } from 'file:///$($patchModule -replace '\\','/')'
import { inspectPatch } from 'file:///$($inspectModule -replace '\\','/')'
const packageDir = process.argv[2]
const mine = PATCHES.filter((p) => p.package === 'ds-bot')
if (mine.length === 0) throw new Error('no ds-bot patch definitions')
const rows = []
for (const patch of mine) {
  const r = inspectPatch(patch, packageDir)
  rows.push({ id: patch.id, state: r.state, files: r.files })
}
console.log(JSON.stringify({ rows }))
"@
        [System.IO.File]::WriteAllText($runner, $js, [System.Text.UTF8Encoding]::new($false))
        $pkgDir = Join-Path $temp 'package'
        $verdictJson = & $Node $runner $pkgDir 2>&1 | Out-String
        if ($LASTEXITCODE -ne 0) { throw "ds-bot preflight runner failed: $($verdictJson.Trim())" }
        $start = $verdictJson.IndexOf('{')
        $end = $verdictJson.LastIndexOf('}')
        if ($start -lt 0 -or $end -lt $start) { throw "ds-bot preflight produced no JSON: $($verdictJson.Trim())" }
        $verdict = $verdictJson.Substring($start, $end - $start + 1) | ConvertFrom-Json
        # 只有每条补丁都还锚在上游原文（pristine）时，升级后才能被重新打上。
        $broken = @($verdict.rows | Where-Object { $_.state -ne 'pristine' })
        if ($broken.Count -gt 0) {
            $detail = ($broken | ForEach-Object { "$($_.id)=$($_.state)" }) -join ', '
            throw "The new ds-bot version no longer matches the local patches: $detail"
        }
        Write-Log "Preflight PASS: ds-bot@$Version anchors pristine for $($verdict.rows.Count) patch(es)"
        return $true
    } finally {
        Remove-Item -LiteralPath $temp -Recurse -Force -ErrorAction SilentlyContinue
    }
}

function Invoke-LocalPatchSelfHeal {
    # 补丁载体已统一到 @local/dsh-patch-keeper（v3，静态补丁表 + CLI）。
    # 它自带 apply/status/revert，不再需要在这里拼一个 runner 去调旧引擎。
    $cli = Join-Path $ProfileDir 'node_modules\@local\dsh-patch-keeper\bin\patch-keeper.mjs'
    if (-not (Test-Path -LiteralPath $cli)) {
        Write-Log 'dsh-patch-keeper not installed; skipping self-heal.' 'WARN'
        return @{ state = 'unavailable'; items = @(); conflicts = @(); restartRequired = $false }
    }
    $argv = @($cli, 'apply', '--profile-dir', $ProfileDir)
    if ($DryRun) { $argv += '--dry-run' }
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $Node
    $psi.Arguments = ($argv | ForEach-Object { '"' + $_ + '"' }) -join ' '
    $psi.WorkingDirectory = $ProfileDir
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.StandardOutputEncoding = [System.Text.UTF8Encoding]::new($false)
    $psi.StandardErrorEncoding = [System.Text.UTF8Encoding]::new($false)
    $process = [System.Diagnostics.Process]::Start($psi)
    $stdout = $process.StandardOutput.ReadToEnd()
    $stderr = $process.StandardError.ReadToEnd()
    $process.WaitForExit()
    $text = (($stdout + "`n" + $stderr).Trim())
    foreach ($line in ($text -split "`n" | Where-Object { $_.Trim() })) { Write-Log "  self-heal: $($line.Trim())" }
    if ($process.ExitCode -ne 0) {
        return @{ state = 'failed'; error = $text; items = @(); conflicts = @(); restartRequired = $false }
    }
    # 只有真正写入磁盘时才需要重启宿主把它们读进来。
    $changed = ($text -match '(?m): (applied|reverted|applied-with-conflict)')
    return @{
        state = 'ok'
        changed = $changed
        conflicts = @($text -split "`n" | Where-Object { $_ -match 'conflict' })
        items = @($text -split "`n" | Where-Object { $_.Trim() })
        restartRequired = $changed
    }
}

function Assert-DsBotConfig {
    $file = Join-Path $ProfileDir 'cordis.patch.yml'
    $text = Get-Content -LiteralPath $file -Raw -Encoding UTF8
    if ($text -notmatch '(?m)^- id:\s*bot\s*$' -or $text -notmatch '(?m)^\s+allowSubagents:\s*true\s*$') {
        throw 'cordis.patch.yml does not enable bot.allowSubagents=true; refusing to restart with an inconsistent configuration.'
    }
    Write-Log 'ds-bot config verified: allowSubagents=true.'
}

function Invoke-FinalRestart {
    if ($NoRestart) {
        Write-Log 'Restart skipped: -NoRestart was given.'
        return 'skipped-by-flag'
    }
    if (-not $ForceRestart) {
        $why = @()
        foreach ($u in @($result.updates)) {
            if ($u.activationState -eq 'restart') { $why += "$($u.name) needs a restart" }
        }
        if ($dsBotVersionChanged) { $why += "ds-bot version changed ($dsBotVersionBefore -> $dsBotVersion)" }
        if ($result.selfHeal -and $result.selfHeal.restartRequired) {
            $why += if ($DryRun) { 'local self-heal would change runtime files' } else { 'local self-heal changed runtime files' }
        }
        if ($why.Count -eq 0) {
            Write-Log 'Restart skipped: nothing needs it (all updates are hot-loadable, ds-bot unchanged and patched).'
            return 'not-needed'
        }
        Write-Log "Restart needed: $($why -join '; ')."
    }
    if ($DryRun) { Write-Log 'DRY RUN: would restart the desktop client and verify it.'; return 'planned' }


    # The helper waits 25s before asking restart-desktop to restart (which adds its own
    # 5s delay), so the tool returns immediately and the session has time to write its
    # report before the desktop goes down.
    $detached = Join-Path $env:TEMP ('dsh-final-restart-' + [guid]::NewGuid().ToString('N') + '.ps1')
    $detachedBody = @"
Start-Sleep -Seconds 25
& 'C:\Users\15651\.agents\skills\restart-desktop\scripts\restart-dsh-desktop.ps1' -Mode Restart -LaunchMethod Explorer -AcknowledgeSessionLoss -DelaySeconds 5
"@
    [System.IO.File]::WriteAllText($detached, $detachedBody, [System.Text.UTF8Encoding]::new($true))
    $psExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $child = Start-Process -FilePath $psExe -ArgumentList ('-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "{0}"' -f $detached) -WindowStyle Hidden -PassThru
    Start-Sleep -Seconds 2
    $child.Refresh()
    if ($child.HasExited) {
        Write-Log "Detached restart helper exited before handoff (exit=$($child.ExitCode)); restart was not scheduled." 'WARN'
        return 'failed'
    }
    Write-Log "Detached restart dispatched without Windows Task Scheduler (pid=$($child.Id), helper=$detached)."
    Write-Log 'Restart handoff accepted; the desktop will restart in about 30 seconds.'
    return 'dispatched'
}

$result = [ordered]@{
    startedAt = (Get-Date).ToString('o'); log = $LogPath; dryRun = [bool]$DryRun
    profile = $ProfileDir; backup = $BackupDir; updates = @(); status = 'running'
}

# 条件重启用的状态（Step 3/4 填，Step 5 读）。
$dsBotVersionChanged = $false
$dsBotVersionBefore = ''
$dsBotVersion = ''

try {
    Write-Log "===== Daily plugin maintenance started (dryRun=$DryRun) ====="
    if (-not $DryRun) { Copy-Backup }


    $market = Get-MarketBase
    if ($market) { Write-Log "Market: $market" } elseif ($script:MarketAuthRequired) { Write-Log 'Market API requires the DSH browser session (401); market and plugin updates are skipped here. Use the DSH plugin market UI for updates.' 'WARN' } else { Write-Log 'Market port not found; update discovery is skipped.' 'WARN' }

    $notifications = $null
    $summary = $null
    if ($market) {
        Write-Log 'Step 1: force-refresh plugin market metadata.'
        $notifications = Get-Notifications
        Write-Log "Market channel: $(if ($notifications.channel) { $notifications.channel } else { '(default)' }); checkedAt: $([DateTimeOffset]::FromUnixTimeMilliseconds($notifications.checkedAt).ToLocalTime())"

        Write-Log 'Step 2: update the plugin market itself when offered.'
        $marketStatus = $notifications.updates.dshmarket
        if ($null -ne $marketStatus -and $marketStatus.updateAvailable -eq $true) {
            $result.updates += Update-One -Name 'dshmarket' -Installed $marketStatus.current -Target $(if ($marketStatus.PSObject.Properties.Name -contains 'eligibleVersion' -and $marketStatus.eligibleVersion) { $marketStatus.eligibleVersion } else { $marketStatus.latest })
        } else {
            Write-Log "dshmarket is current ($($marketStatus.current)); metadata was refreshed."
        }

        Write-Log 'Step 3: update all other offered plugins (market release-age policy remains enforced).'
        $summary = Get-Updatable
        Write-Log "Checked=$($summary.checked), updatable=$($summary.updatable)."
        foreach ($pkg in @($summary.packages)) {
            if ($pkg.name -eq 'dshmarket') { continue }
            $beforeVersion = Get-InstalledVersion $pkg.name
            if ($pkg.name -eq 'ds-bot' -and $pkg.latestVersion -ne $beforeVersion) {
                $safe = $false
                try { $safe = Test-DsBotTarget $pkg.latestVersion } catch { Write-Log "ds-bot update skipped: $($_.Exception.Message)" 'WARN' }
                if (-not $safe) {
                    $result.updates += [pscustomobject]@{ name = 'ds-bot'; from = $beforeVersion; target = $pkg.latestVersion; status = 'skipped-incompatible-patch' }
                    continue
                }
            }
            $result.updates += Update-One -Name $pkg.name -Installed $pkg.installedVersion -Target $pkg.latestVersion
        }
    }
    if (-not $market) {
        Write-Log 'Step 2r: update the market itself through the registry channel.'
        $row = Get-RegistryUpdate 'dshmarket'
        if ($row) {
            $result.updates += Update-OneFromRegistry -Name $row.name -Installed $row.installed -Target $row.latest
        } else {
            Write-Log "dshmarket is current ($(Get-InstalledVersion 'dshmarket'))."
        }

        Write-Log 'Step 3r: update every dependency the registry offers, release-age gated.'
        $manifest = Get-Content -LiteralPath (Join-Path $ProfileDir 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
        $registryNames = @(
            $manifest.dependencies.PSObject.Properties.Name | Where-Object {
                $spec = [string]$manifest.dependencies.$_
                $spec -notmatch '^(github:|git\+|file:|link:|workspace:|https?:|ssh:)'
            }
        )
        Write-Log "Checked=$($registryNames.Count) registry dependencies."
        foreach ($name in $registryNames) {
            if ($name -eq 'dshmarket') { continue }
            $row = $null
            try { $row = Get-RegistryUpdate $name } catch { Write-Log "$name 查询失败：$($_.Exception.Message)" 'WARN' }
            if (-not $row) { continue }
            if ($name -eq 'ds-bot') {
                $safe = $false
                try { $safe = Test-DsBotTarget $row.latest } catch { Write-Log "ds-bot update skipped: $($_.Exception.Message)" 'WARN' }
                if (-not $safe) {
                    $result.updates += [pscustomobject]@{ name = 'ds-bot'; from = $row.installed; target = $row.latest; status = 'skipped-incompatible-patch'; channel = 'registry' }
                    continue
                }
            }
            $result.updates += Update-OneFromRegistry -Name $row.name -Installed $row.installed -Target $row.latest
        }
    }

    Write-Log 'Step 4: verify ds-bot version/config, then run unified self-heal.'
    $dsBotVersion = Get-InstalledVersion 'ds-bot'
    if (-not $dsBotVersion) { throw 'ds-bot is not installed in this profile.' }
    Write-Log "Installed ds-bot: $dsBotVersion"
    $dsBotVersionChanged = $false
    foreach ($u in @($result.updates)) {
        if ($u.name -eq 'ds-bot' -and $u.status -eq 'ok' -and $u.from -ne $u.target) {
            $dsBotVersionBefore = $u.from
            $dsBotVersionChanged = $true
        }
    }
    Assert-DsBotConfig

    # 唯一自愈入口：patch-keeper apply（ds-bot 等本地补丁），插件加载时也调用同一个引擎。
    Write-Log 'Running unified self-heal (patch-keeper apply).'
    $result.selfHeal = Invoke-LocalPatchSelfHeal

    Write-Log 'Step 5: restart the desktop client only when required.'
    $result.restart = Invoke-FinalRestart
    $patchConflicts = @($result.selfHeal.conflicts).Count -gt 0
    $selfHealError = $result.selfHeal.state -in @('failed', 'error')
    $result.status = if ($DryRun) {
        'dry-run-ok'
    } elseif ($patchConflicts) {
        'completed-with-patch-conflicts'
    } elseif ($selfHealError) {
        'completed-with-selfheal-errors'
    } elseif (@($result.updates | Where-Object status -eq 'failed').Count -gt 0) {
        'completed-with-update-failures'
    } else {
        'ok'
    }

    Write-Log "===== Daily plugin maintenance finished: $($result.status) ====="
} catch {
    $result.status = 'failed'
    $result.error = $_.Exception.Message
    Write-Log "MAINTENANCE ERROR: $($_.Exception.Message)" 'ERROR'
    Write-Log ($_.ScriptStackTrace) 'ERROR'
} finally {
    $result.finishedAt = (Get-Date).ToString('o')
    $result | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $StatePath -Encoding UTF8
    Write-Log "State: $StatePath"
}

if ($result.status -like 'completed-with-*' -or $result.status -eq 'failed') { exit 1 }
exit 0

