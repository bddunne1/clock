# common.ps1 - shared settings and helpers for the PunchClock Windows scripts.
# Do not run this file directly; the other scripts dot-source it.
# Must stay compatible with Windows PowerShell 5.1 and contain ASCII characters only.

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'   # makes Invoke-WebRequest much faster on PS 5.1

# ---------------------------------------------------------------------------
# Fixed names and defaults
# ---------------------------------------------------------------------------
$ServiceName       = 'PunchClock'
$DefaultInstallDir = Join-Path $env:ProgramFiles 'PunchClock'
$DefaultDataDir    = Join-Path $env:ProgramData 'PunchClock'
$DefaultPort       = 8080
$DbFileName        = 'punchclock.db'
$FirewallRuleName  = 'PunchClock-HTTP-In'
$ShortcutName      = 'PunchClock Kiosk.lnk'
$MinNodeText       = '22.13'   # node:sqlite without a flag: 22.13+, 23.4+, 24+

# ---------------------------------------------------------------------------
# WinSW (Windows Service Wrapper) - pinned release, verified by SHA256.
# The .NET 4.6.1 build is used because .NET Framework 4.8 ships with Windows 10/11.
#
# >>> PINNED HASH <<<  SHA256 of WinSW.NET461.exe from the v2.12.0 GitHub release.
# It was computed from two downloads of the URL below (WinSW does not publish
# checksums). If you change the version/URL, set $WinSWSha256 = 'FILL-ME-IN',
# run install.ps1 once: it stops and prints the SHA256 of the downloaded file.
# Check that value, paste it here, and run install.ps1 again.
# Offline install: put the exe at deploy\windows\bin\WinSW.NET461.exe (same hash rule).
# ---------------------------------------------------------------------------
$WinSWUrl      = 'https://github.com/winsw/winsw/releases/download/v2.12.0/WinSW.NET461.exe'
$WinSWFileName = 'WinSW.NET461.exe'
$WinSWSha256   = 'B5066B7BBDFBA1293E5D15CDA3CAAEA88FBEAB35BD5B38C41C913D492AADFC4F'

# ---------------------------------------------------------------------------
# Console output
# ---------------------------------------------------------------------------
function Write-Step([string]$Message) { Write-Host ''; Write-Host "==> $Message" -ForegroundColor Cyan }
function Write-Ok([string]$Message)   { Write-Host "    OK: $Message" -ForegroundColor Green }
function Write-Info([string]$Message) { Write-Host "    $Message" }
function Write-Warn([string]$Message) { Write-Host "    WARNING: $Message" -ForegroundColor Yellow }
function Write-Fail([string]$Message) {
    Write-Host ''
    Write-Host "ERROR: $Message" -ForegroundColor Red
}

function Test-IsAdmin {
    $id = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($id)
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Assert-Admin {
    if (-not (Test-IsAdmin)) {
        Write-Fail 'This script must be run as Administrator.'
        Write-Host 'Double-click the matching .cmd file (it asks for permission), or right-click'
        Write-Host 'Windows PowerShell > "Run as administrator" and run the script again.'
        exit 1
    }
}

# Asks a yes/no question. Returns $true for yes.
function Read-YesNo([string]$Question) {
    while ($true) {
        $a = Read-Host "$Question [Y/N]"
        if ($a -match '^(y|yes)$') { return $true }
        if ($a -match '^(n|no)$')  { return $false }
    }
}

# Starts a transcript (full log of this run) in <data>\logs. Returns the log path or $null.
function Start-PCLog([string]$DataDir, [string]$Name) {
    try {
        $logDir = Join-Path $DataDir 'logs'
        New-Item -ItemType Directory -Force -Path $logDir | Out-Null
        $path = Join-Path $logDir ("{0}-{1}.log" -f $Name, (Get-Date -Format 'yyyyMMdd-HHmmss'))
        Start-Transcript -Path $path | Out-Null
        return $path
    } catch {
        Write-Warn "Could not start the log file: $($_.Exception.Message)"
        return $null
    }
}

function Stop-PCLog {
    try { Stop-Transcript | Out-Null } catch { }
}

# ---------------------------------------------------------------------------
# Paths and install settings
# ---------------------------------------------------------------------------

# Returns the app folder (two levels above deploy\windows) after checking it looks right.
function Get-AppSourceRoot([string]$ScriptDir) {
    $root = (Resolve-Path (Join-Path $ScriptDir '..\..')).Path
    $entry = Join-Path $root 'server\src\index.js'
    $pkg = Join-Path $root 'package.json'
    if (-not (Test-Path -LiteralPath $entry) -or -not (Test-Path -LiteralPath $pkg)) {
        throw "The folder '$root' does not look like the PunchClock app (missing package.json or server\src\index.js). Run this script from inside the extracted PunchClock folder (deploy\windows)."
    }
    return $root
}

function Test-SamePath([string]$A, [string]$B) {
    $fa = [IO.Path]::GetFullPath($A).TrimEnd('\', '/')
    $fb = [IO.Path]::GetFullPath($B).TrimEnd('\', '/')
    return ($fa -ieq $fb)
}

function Get-SettingsPath([string]$InstallDir) { return (Join-Path $InstallDir 'service\install-settings.json') }

function Save-InstallSettings([string]$InstallDir, [string]$DataDir, [int]$Port, [string[]]$FirewallProfile, [bool]$Firewall) {
    $obj = [ordered]@{
        DataDir         = $DataDir
        Port            = $Port
        Firewall        = $Firewall
        FirewallProfile = @($FirewallProfile)
        InstalledAt     = (Get-Date).ToString('s')
    }
    $json = $obj | ConvertTo-Json
    [IO.File]::WriteAllText((Get-SettingsPath $InstallDir), $json, (New-Object Text.UTF8Encoding($false)))
}

# Returns the saved install settings, or $null if PunchClock is not installed in $InstallDir.
function Read-InstallSettings([string]$InstallDir) {
    $p = Get-SettingsPath $InstallDir
    if (-not (Test-Path -LiteralPath $p)) { return $null }
    $s = Get-Content -LiteralPath $p -Raw | ConvertFrom-Json
    $names = @($s.PSObject.Properties | ForEach-Object { $_.Name })
    if ($names -notcontains 'DataDir' -or $names -notcontains 'Port') { return $null }
    if ($names -notcontains 'Firewall') { $s | Add-Member -NotePropertyName Firewall -NotePropertyValue $true }
    if ($names -notcontains 'FirewallProfile') { $s | Add-Member -NotePropertyName FirewallProfile -NotePropertyValue @('Private') }
    return $s
}

# ---------------------------------------------------------------------------
# Node.js
# ---------------------------------------------------------------------------
function Update-SessionPath {
    $machine = [Environment]::GetEnvironmentVariable('Path', 'Machine')
    $user = [Environment]::GetEnvironmentVariable('Path', 'User')
    $env:Path = (@($machine, $user) | Where-Object { $_ }) -join ';'
}

function Find-NodeExe {
    Update-SessionPath
    $cmd = Get-Command node.exe -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($cmd) { return $cmd.Source }
    $candidates = @((Join-Path $env:ProgramFiles 'nodejs\node.exe'))
    if (${env:ProgramFiles(x86)}) { $candidates += (Join-Path ${env:ProgramFiles(x86)} 'nodejs\node.exe') }
    foreach ($c in $candidates) { if (Test-Path -LiteralPath $c) { return $c } }
    return $null
}

function Get-NodeVersion([string]$NodeExe) {
    try {
        $out = (& $NodeExe --version) | Select-Object -First 1
        if ($out -match '^v?(\d+)\.(\d+)\.(\d+)') {
            return New-Object Version([int]$Matches[1], [int]$Matches[2], [int]$Matches[3])
        }
    } catch { }
    return $null
}

function Test-NodeVersionOk($Version) {
    if ($null -eq $Version) { return $false }
    if ($Version.Major -eq 22) { return ($Version.Minor -ge 13) }
    if ($Version.Major -eq 23) { return ($Version.Minor -ge 4) }
    return ($Version.Major -ge 24)
}

# Makes sure a suitable Node.js is installed (installs/upgrades the LTS with winget if needed).
# Returns the full path of node.exe.
function Install-NodeIfNeeded {
    $manual = "Please install Node.js LTS yourself: open https://nodejs.org, download the Windows Installer (.msi, 64-bit) for the LTS version ($MinNodeText or newer), install it with the default options, then run this script again."
    $exe = Find-NodeExe
    if ($exe) {
        $v = Get-NodeVersion $exe
        if (Test-NodeVersionOk $v) { Write-Ok "Node.js $v found ($exe)"; return $exe }
        Write-Warn "Node.js $v at $exe is too old (PunchClock needs $MinNodeText or newer)."
    } else {
        Write-Info 'Node.js is not installed.'
    }

    $winget = Get-Command winget.exe -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $winget) { throw "winget (App Installer) is not available on this PC, so Node.js cannot be installed automatically. $manual" }

    Write-Info 'Installing Node.js LTS with winget. This can take a few minutes...'
    & $winget.Source install --id OpenJS.NodeJS.LTS --exact --silent --accept-package-agreements --accept-source-agreements
    $exe = Find-NodeExe
    if (-not ($exe -and (Test-NodeVersionOk (Get-NodeVersion $exe)))) {
        Write-Info 'Trying winget upgrade...'
        & $winget.Source upgrade --id OpenJS.NodeJS.LTS --exact --silent --accept-package-agreements --accept-source-agreements
        $exe = Find-NodeExe
    }
    if (-not $exe) { throw "Node.js installation did not succeed. $manual" }
    $v = Get-NodeVersion $exe
    if (-not (Test-NodeVersionOk $v)) { throw "Node.js $v is still too old after trying to update it. $manual" }
    Write-Ok "Node.js $v installed ($exe)"
    return $exe
}

# ---------------------------------------------------------------------------
# App files and dependencies
# ---------------------------------------------------------------------------
function Invoke-Robocopy([string]$Source, [string]$Destination, [string[]]$Extra = @()) {
    $roboArgs = @($Source, $Destination, '/MIR', '/R:2', '/W:2', '/NFL', '/NDL', '/NJH', '/NJS', '/NP') + $Extra
    & robocopy.exe @roboArgs | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "Copying '$Source' to '$Destination' failed (robocopy exit code $LASTEXITCODE)." }
}

# Runtime manifest: only these folders/files go to the program folder. Development files
# (tests, screenshots, docs, agent notes) must not be there: the web server serves the kiosk,
# admin and shared folders, and Windows path aliases could expose extra files inside them.
# deploy\windows is kept because the maintenance scripts (restore, reset-admin, uninstall,
# kiosk-autostart, kiosk-launch) run from the installed copy.
$AppCopyDirs    = @('server\src', 'kiosk', 'admin', 'shared', 'deploy\windows')
$AppCopyFiles   = @('package.json', 'package-lock.json')
# Never copied, and deleted from the program folder if an older install left them behind.
$DevDirNames    = @('test', 'tests', 'screenshots', 'node_modules', '.git', '.claude', 'docs', 'memory', 'e2e')
$DevFileNames   = @('CLAUDE.md', '.gitignore', '.gitattributes')
# Top-level items of the program folder that are development-only.
$DevTopLevel    = @('docs', 'memory', 'e2e', '.claude', '.git', '.github', 'test', 'tests', 'screenshots',
                    'CLAUDE.md', 'README.md', '.gitignore', '.gitattributes')
# Inside these folders only the listed children belong to the app; anything else is removed.
$AppKeepChildren = @{ 'server' = @('src'); 'deploy' = @('windows') }

# Deletes development files from a program folder (also cleans up older installs that copied them).
# Never touches node_modules at the top level, the service folder, or files outside the app folders.
function Remove-DevFiles([string]$InstallDir) {
    if (-not (Test-Path -LiteralPath $InstallDir)) { return }
    foreach ($n in $DevTopLevel) {
        $p = Join-Path $InstallDir $n
        if (Test-Path -LiteralPath $p) { Remove-Item -LiteralPath $p -Recurse -Force }
    }
    foreach ($parent in $AppKeepChildren.Keys) {
        $pdir = Join-Path $InstallDir $parent
        if (-not (Test-Path -LiteralPath $pdir)) { continue }
        $keep = $AppKeepChildren[$parent]
        foreach ($item in @(Get-ChildItem -LiteralPath $pdir -Force)) {
            if ($keep -notcontains $item.Name) { Remove-Item -LiteralPath $item.FullName -Recurse -Force }
        }
    }
    foreach ($d in $AppCopyDirs) {
        $root = Join-Path $InstallDir $d
        if (-not (Test-Path -LiteralPath $root)) { continue }
        foreach ($dir in @(Get-ChildItem -LiteralPath $root -Recurse -Force -Directory | Where-Object { $DevDirNames -contains $_.Name })) {
            if (Test-Path -LiteralPath $dir.FullName) { Remove-Item -LiteralPath $dir.FullName -Recurse -Force }
        }
        foreach ($file in @(Get-ChildItem -LiteralPath $root -Recurse -Force -File | Where-Object { $DevFileNames -contains $_.Name })) {
            Remove-Item -LiteralPath $file.FullName -Force
        }
    }
}

# Copies only the runtime files (see $AppCopyDirs / $AppCopyFiles) from $SourceRoot to $InstallDir,
# then removes development files that an older install may have left. node_modules (npm ci) and
# service\ (WinSW + settings) in $InstallDir are left alone.
function Copy-AppFiles([string]$SourceRoot, [string]$InstallDir) {
    New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
    $exclude = @('/XD') + $DevDirNames + @('/XF') + $DevFileNames
    foreach ($d in $AppCopyDirs) {
        $src = Join-Path $SourceRoot $d
        $dst = Join-Path $InstallDir $d
        if (Test-Path -LiteralPath $src) {
            Invoke-Robocopy $src $dst $exclude
        } elseif (Test-Path -LiteralPath $dst) {
            Remove-Item -LiteralPath $dst -Recurse -Force
        }
    }
    foreach ($f in $AppCopyFiles) {
        $src = Join-Path $SourceRoot $f
        $dst = Join-Path $InstallDir $f
        if (Test-Path -LiteralPath $src) { Copy-Item -LiteralPath $src -Destination $dst -Force }
        elseif (Test-Path -LiteralPath $dst) { Remove-Item -LiteralPath $dst -Force }
    }
    Remove-DevFiles $InstallDir
}

# Runs "npm ci --omit=dev" (or "npm install" when there is no package-lock.json) in $InstallDir.
function Install-AppDependencies([string]$InstallDir, [string]$NodeExe) {
    $npm = Join-Path (Split-Path -Parent $NodeExe) 'npm.cmd'
    if (-not (Test-Path -LiteralPath $npm)) {
        $c = Get-Command npm.cmd -ErrorAction SilentlyContinue | Select-Object -First 1
        if (-not $c) { throw 'npm was not found next to node.exe. Reinstall Node.js LTS from https://nodejs.org and try again.' }
        $npm = $c.Source
    }
    $hasLock = Test-Path -LiteralPath (Join-Path $InstallDir 'package-lock.json')
    Push-Location -LiteralPath $InstallDir
    try {
        if ($hasLock) {
            & $npm ci --omit=dev --no-audit --no-fund
        } else {
            Write-Warn 'package-lock.json not found; using "npm install" instead of "npm ci".'
            & $npm install --omit=dev --no-audit --no-fund
        }
        if ($LASTEXITCODE -ne 0) { throw "npm failed (exit code $LASTEXITCODE). Check the internet connection and the messages above." }
    } finally {
        Pop-Location
    }
}

# ---------------------------------------------------------------------------
# Data folder and database files
# ---------------------------------------------------------------------------

# Creates the data folder and restricts it to SYSTEM + Administrators (it holds the DB and secret.key).
function Initialize-DataDir([string]$DataDir) {
    New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
    New-Item -ItemType Directory -Force -Path (Join-Path $DataDir 'logs') | Out-Null
    # *S-1-5-18 = SYSTEM, *S-1-5-32-544 = Administrators (SIDs work on every Windows language).
    & icacls.exe $DataDir /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' /Q | Out-Null
    if ($LASTEXITCODE -ne 0) { Write-Warn "Could not restrict permissions on $DataDir (icacls exit code $LASTEXITCODE)." }
}

# Waits until no process holds the file open (the service has really let go of the DB).
function Wait-FileUnlocked([string]$Path, [int]$TimeoutSec = 30) {
    if (-not (Test-Path -LiteralPath $Path)) { return }
    $deadline = (Get-Date).AddSeconds($TimeoutSec)
    while ($true) {
        try {
            $fs = [IO.File]::Open($Path, [IO.FileMode]::Open, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
            $fs.Close()
            return
        } catch {
            if ((Get-Date) -gt $deadline) { throw "The file '$Path' is still in use by another program. Restart the PC and try again." }
            Start-Sleep -Seconds 1
        }
    }
}

# True if the file starts with the SQLite header.
function Test-SqliteFile([string]$Path) {
    try {
        $fs = [IO.File]::Open($Path, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::ReadWrite)
        try {
            $buf = New-Object byte[] 16
            $n = $fs.Read($buf, 0, 16)
        } finally { $fs.Close() }
        if ($n -lt 16) { return $false }
        return ([Text.Encoding]::ASCII.GetString($buf, 0, 15) -eq 'SQLite format 3' -and $buf[15] -eq 0)
    } catch { return $false }
}

# Copies punchclock.db (and -wal/-shm if present) to <data>\safety-backups\<Reason>-<time>.db.
# Call only while the service is stopped. Returns the backup path, or $null if there is no DB yet.
function Backup-Database([string]$DataDir, [string]$Reason) {
    $db = Join-Path $DataDir $DbFileName
    if (-not (Test-Path -LiteralPath $db)) { Write-Info 'No database yet, nothing to back up.'; return $null }
    $dir = Join-Path $DataDir 'safety-backups'
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    $dest = Join-Path $dir ("{0}-{1}.db" -f $Reason, (Get-Date -Format 'yyyyMMdd-HHmmss'))
    Copy-Item -LiteralPath $db -Destination $dest -Force
    foreach ($ext in @('-wal', '-shm')) {
        if (Test-Path -LiteralPath ($db + $ext)) { Copy-Item -LiteralPath ($db + $ext) -Destination ($dest + $ext) -Force }
    }
    Write-Ok "Database saved to $dest"
    return $dest
}

# Replaces the live DB with $SourceDb (plus its -wal file if it has one). Service must be stopped.
function Restore-DatabaseFile([string]$SourceDb, [string]$DataDir) {
    $db = Join-Path $DataDir $DbFileName
    foreach ($ext in @('-wal', '-shm')) {
        if (Test-Path -LiteralPath ($db + $ext)) { Remove-Item -LiteralPath ($db + $ext) -Force }
    }
    Copy-Item -LiteralPath $SourceDb -Destination $db -Force
    if (Test-Path -LiteralPath ($SourceDb + '-wal')) { Copy-Item -LiteralPath ($SourceDb + '-wal') -Destination ($db + '-wal') -Force }
}

# Runs a short read-only JavaScript snippet with node:sqlite against a DB file.
# Returns the script output (string) or $null on any error.
function Invoke-NodeSqlite([string]$NodeExe, [string]$DbPath, [string]$Js) {
    if (-not $NodeExe -or -not (Test-Path -LiteralPath $DbPath)) { return $null }
    try {
        $prev = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        $out = & $NodeExe --disable-warning=ExperimentalWarning -e $Js $DbPath 2>$null
        $code = $LASTEXITCODE
        $ErrorActionPreference = $prev
        if ($code -ne 0) { return $null }
        return (@($out) -join "`n").Trim()
    } catch {
        $ErrorActionPreference = 'Stop'
        return $null
    }
}

# The JS snippets avoid double quotes because PS 5.1 mangles them when calling native programs.
$JsQuickCheck = @'
const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.argv[1],{readOnly:true});
const ok=db.prepare('PRAGMA quick_check').get();const t=db.prepare(`SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name IN ('employees','time_entries','settings')`).get();
process.stdout.write(Object.values(ok)[0]+'|'+t.n);
'@

$JsBackupDir = @'
const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.argv[1],{readOnly:true});
const r=db.prepare(`SELECT value FROM settings WHERE key='backup_dir'`).get();if(r){const v=JSON.parse(r.value);if(v)process.stdout.write(String(v));}
'@

# ---------------------------------------------------------------------------
# Windows service (WinSW)
# ---------------------------------------------------------------------------
function Get-PCService { return (Get-Service -Name $ServiceName -ErrorAction SilentlyContinue) }

function Stop-PCService([string]$DataDir) {
    $s = Get-PCService
    if (-not $s) { return }
    if ($s.Status -ne 'Stopped') {
        Write-Info 'Stopping the PunchClock service...'
        Stop-Service -Name $ServiceName -Force
        $s.WaitForStatus('Stopped', [TimeSpan]::FromSeconds(60))
    }
    if ($DataDir) { Wait-FileUnlocked (Join-Path $DataDir $DbFileName) }
    Write-Ok 'Service stopped'
}

function Wait-Health([int]$Port, [int]$TimeoutSec = 60) {
    $deadline = (Get-Date).AddSeconds($TimeoutSec)
    do {
        try {
            $r = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/health" -TimeoutSec 5 -UseBasicParsing
            if ($r -and $r.ok) { return $r }
        } catch { }
        Start-Sleep -Seconds 2
    } while ((Get-Date) -lt $deadline)
    return $null
}

# Starts the service and waits for GET /api/health. Returns $true when healthy.
function Start-PCService([int]$Port, [int]$TimeoutSec = 60) {
    Write-Info 'Starting the PunchClock service...'
    Start-Service -Name $ServiceName
    $h = Wait-Health -Port $Port -TimeoutSec $TimeoutSec
    if ($h) {
        $ver = ''
        if ($h.PSObject.Properties.Name -contains 'version') { $ver = " (version $($h.version))" }
        Write-Ok "PunchClock is running$ver"
        return $true
    }
    Write-Warn "The service did not answer at http://127.0.0.1:$Port/api/health within $TimeoutSec seconds."
    return $false
}

# Puts a verified WinSW exe at $Destination (downloads it unless a matching copy is already there).
function Get-WinSW([string]$Destination, [string]$ScriptDir) {
    if ((Test-Path -LiteralPath $Destination) -and ((Get-FileHash -LiteralPath $Destination -Algorithm SHA256).Hash -eq $WinSWSha256)) {
        Write-Ok 'Service wrapper (WinSW) already present'
        return
    }
    $tmp = Join-Path $env:TEMP ('winsw-' + [guid]::NewGuid().ToString() + '.exe')
    $local = Join-Path $ScriptDir ('bin\' + $WinSWFileName)
    if (Test-Path -LiteralPath $local) {
        Write-Info "Using local copy $local"
        Copy-Item -LiteralPath $local -Destination $tmp -Force
    } else {
        Write-Info "Downloading WinSW from $WinSWUrl"
        [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
        try {
            Invoke-WebRequest -Uri $WinSWUrl -OutFile $tmp -UseBasicParsing
        } catch {
            throw "Could not download WinSW ($($_.Exception.Message)). Check the internet connection, or copy $WinSWFileName into $(Join-Path $ScriptDir 'bin') and run again."
        }
    }
    $hash = (Get-FileHash -LiteralPath $tmp -Algorithm SHA256).Hash
    if ([string]::IsNullOrEmpty($WinSWSha256) -or $WinSWSha256 -like '*FILL*') {
        Remove-Item -LiteralPath $tmp -Force
        throw "No WinSW SHA256 is pinned yet. The downloaded file has SHA256 = $hash . Verify it, put it in `$WinSWSha256 in common.ps1, and run again."
    }
    if ($hash -ne $WinSWSha256) {
        Remove-Item -LiteralPath $tmp -Force
        throw "WinSW download failed the security check. Expected SHA256 $WinSWSha256 but got $hash. Nothing was installed."
    }
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $Destination) | Out-Null
    Move-Item -LiteralPath $tmp -Destination $Destination -Force
    Write-Ok 'Service wrapper (WinSW) downloaded and verified'
}

# Writes <install>\service\PunchClock.xml from the template next to this script.
function Write-ServiceConfig([string]$ScriptDir, [string]$InstallDir, [string]$DataDir, [int]$Port, [string]$NodeExe) {
    $template = Join-Path $ScriptDir 'PunchClock.xml'
    if (-not (Test-Path -LiteralPath $template)) { throw "Service template not found: $template" }
    $esc = { param($v) [Security.SecurityElement]::Escape([string]$v) }
    $xml = Get-Content -LiteralPath $template -Raw
    $xml = $xml.Replace('@NODE_EXE@', (& $esc $NodeExe)).Replace('@APP_DIR@', (& $esc $InstallDir)).Replace('@DATA_DIR@', (& $esc $DataDir)).Replace('@PORT@', (& $esc $Port))
    $out = Join-Path $InstallDir 'service\PunchClock.xml'
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $out) | Out-Null
    [IO.File]::WriteAllText($out, $xml, (New-Object Text.UTF8Encoding($false)))
}

# Removes the service if present (via WinSW, falling back to sc.exe) and waits until it is gone.
function Remove-PCService([string]$InstallDir) {
    if (-not (Get-PCService)) { return }
    Stop-PCService ''
    $exe = Join-Path $InstallDir 'service\PunchClock.exe'
    if (Test-Path -LiteralPath $exe) { & $exe uninstall | Out-Null }
    if (Get-PCService) { & sc.exe delete $ServiceName | Out-Null }
    for ($i = 0; $i -lt 30 -and (Get-PCService); $i++) { Start-Sleep -Seconds 1 }
    if (Get-PCService) {
        throw 'Windows has not finished removing the old PunchClock service. Close the Services window (and Task Manager) if open, or restart the PC, then run the script again.'
    }
}

# ---------------------------------------------------------------------------
# Firewall and kiosk shortcuts
# ---------------------------------------------------------------------------
function Set-PCFirewallRule([int]$Port, [string[]]$Profiles) {
    Get-NetFirewallRule -Name $FirewallRuleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    New-NetFirewallRule -Name $FirewallRuleName -DisplayName "PunchClock (TCP $Port)" -Group 'PunchClock' `
        -Description 'Lets office PCs on the local network open the PunchClock admin pages.' `
        -Direction Inbound -Protocol TCP -LocalPort $Port -Action Allow -Profile ($Profiles -join ',') | Out-Null
    Write-Ok ("Firewall allows TCP {0} on {1} networks" -f $Port, ($Profiles -join '/'))
    try {
        foreach ($c in @(Get-NetConnectionProfile -ErrorAction Stop)) {
            $cat = [string]$c.NetworkCategory
            if ($cat -eq 'DomainAuthenticated') { $cat = 'Domain' }
            if ($Profiles -notcontains $cat) {
                Write-Warn ("Network '{0}' is set to {1}. Other PCs cannot reach the admin pages until it is set to {2} (see README, Troubleshooting)." -f $c.Name, $c.NetworkCategory, ($Profiles -join ' or '))
            }
        }
    } catch { }
}

function Remove-PCFirewallRule {
    Get-NetFirewallRule -Name $FirewallRuleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule
}

function Assert-PortFree([int]$Port) {
    $l = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)
    if ($l.Count -gt 0) {
        $p = Get-Process -Id $l[0].OwningProcess -ErrorAction SilentlyContinue
        $name = 'unknown program'
        if ($p) { $name = "$($p.ProcessName) (process id $($p.Id))" }
        throw "Port $Port is already used by $name. Close that program, or install with another port: install.ps1 -Port 8081"
    }
}
