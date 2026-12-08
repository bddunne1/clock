# common.ps1 - shared settings and helpers for the PunchClock Windows scripts.
# Do not run this file directly; the other scripts dot-source it.
# Must stay compatible with Windows PowerShell 5.1 and contain ASCII characters only.

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'   # makes Invoke-WebRequest much faster on PS 5.1

# ---------------------------------------------------------------------------
# Fixed names and defaults
# ---------------------------------------------------------------------------
# Installed layout (C:\Program Files\PunchClock):
#   PunchClockServer.exe        the server (Node SEA, no Node.js needed); run by the Windows service
#   app\PunchClock.exe          the PunchClock desktop app (Electron) staff and managers see
#   service\PunchClockService.exe + .xml + install-settings.json   WinSW service wrapper and settings
#   deploy\windows\             these maintenance scripts
#   SHA256SUMS.txt              fingerprints of the server and the app files
$ServiceName        = 'PunchClock'
$DefaultInstallDir  = Join-Path $env:ProgramFiles 'PunchClock'
$DefaultDataDir     = Join-Path $env:ProgramData 'PunchClock'
$DefaultPort        = 8080
$DbFileName         = 'punchclock.db'
$FirewallRuleName   = 'PunchClock-HTTP-In'
$ShortcutName       = 'PunchClock.lnk'          # Startup, desktop and Start menu shortcut to app\PunchClock.exe
$LegacyShortcutName = 'PunchClock Kiosk.lnk'    # old Edge kiosk shortcut (replaced by the app)
$ServerExeName      = 'PunchClockServer.exe'
$AppDirName         = 'app'
$AppExeName         = 'PunchClock.exe'          # inside app\
$SumsFileName       = 'SHA256SUMS.txt'
# Release build output folder of the desktop app in a source checkout (dist\desktop\...).
$DistAppDirRel      = 'dist\desktop\PunchClock-win32-x64'
# WinSW must be named like its config file; it also names its logs after itself
# (<data>\logs\PunchClockService.out.log / .err.log / .wrapper.log).
$WrapperRelPath     = 'service\PunchClockService.exe'
$ServiceXmlRelPath  = 'service\PunchClockService.xml'
$ServiceTemplate    = 'PunchClockService.xml'
# Wrapper of older versions (service\PunchClock.exe + service\PunchClock.xml; logs PunchClock.*.log).
$LegacyWrapperRelPaths = @('service\PunchClock.exe')
# Program files of older versions. install/update delete them once the new version runs
# (update keeps a copy in PunchClock-previous for rollback):
#   Node.js-based version: server kiosk admin shared node_modules package*.json
#   first single-exe version: PunchClock.exe in the program folder (= the old server)
#   both: the old wrapper service\PunchClock.exe + service\PunchClock.xml
$LegacyAppItems     = @('server', 'kiosk', 'admin', 'shared', 'node_modules', 'package.json', 'package-lock.json',
                        'PunchClock.exe', 'service\PunchClock.exe', 'service\PunchClock.xml')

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

function Test-SamePath([string]$A, [string]$B) {
    $fa = [IO.Path]::GetFullPath($A).TrimEnd('\', '/')
    $fb = [IO.Path]::GetFullPath($B).TrimEnd('\', '/')
    return ($fa -ieq $fb)
}

# Finds the PunchClockServer.exe to install. Order: -ExePath; the release folder layout
# (<release>\PunchClockServer.exe, scripts in <release>\deploy\windows); a source checkout (dist\PunchClockServer.exe).
function Find-SourceExe([string]$ScriptDir, [string]$ExePath) {
    if ($ExePath) {
        if (-not (Test-Path -LiteralPath $ExePath -PathType Leaf)) { throw "$ServerExeName not found: $ExePath" }
        return (Resolve-Path -LiteralPath $ExePath).Path
    }
    $root = [IO.Path]::GetFullPath((Join-Path $ScriptDir '..\..'))
    foreach ($c in @((Join-Path $root $ServerExeName), (Join-Path $root ('dist\' + $ServerExeName)))) {
        if (Test-Path -LiteralPath $c -PathType Leaf) { return $c }
    }
    throw "$ServerExeName was not found in '$root'. Use the extracted release folder ($ServerExeName and the 'app' folder sit next to the 'deploy' folder) and run the script from its deploy\windows folder, or give the path: -ExePath <path of $ServerExeName>."
}

# Finds the desktop app folder to install (the folder that contains PunchClock.exe and the
# Electron files). Order: -AppDir; <release>\app; the folder 'app' next to the server exe;
# a source checkout (dist\desktop\PunchClock-win32-x64).
function Find-SourceAppDir([string]$ScriptDir, [string]$AppDir, [string]$SourceExe) {
    if ($AppDir) {
        if (-not (Test-Path -LiteralPath (Join-Path $AppDir $AppExeName) -PathType Leaf)) { throw "$AppExeName not found in the app folder '$AppDir'." }
        return (Resolve-Path -LiteralPath $AppDir).Path
    }
    $root = [IO.Path]::GetFullPath((Join-Path $ScriptDir '..\..'))
    $candidates = @((Join-Path $root $AppDirName))
    if ($SourceExe) { $candidates += Join-Path (Split-Path -Parent $SourceExe) $AppDirName }
    $candidates += Join-Path $root $DistAppDirRel
    foreach ($c in $candidates) {
        if (Test-Path -LiteralPath (Join-Path $c $AppExeName) -PathType Leaf) { return [IO.Path]::GetFullPath($c) }
    }
    throw "The PunchClock app folder was not found (expected '$(Join-Path $root $AppDirName)\$AppExeName'). Copy or extract the WHOLE release folder again (the 'app' folder must sit next to $ServerExeName), or give the path: -AppDir <folder that contains $AppExeName>."
}

# Returns the server exe for maintenance commands: the installed one, else the one next to
# these scripts (release folder), else $null.
function Find-PCExe([string]$InstallDir, [string]$ScriptDir) {
    $c = Join-Path $InstallDir $ServerExeName
    if (Test-Path -LiteralPath $c -PathType Leaf) { return $c }
    try { return (Find-SourceExe $ScriptDir '') } catch { return $null }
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
# Running PunchClockServer.exe / PunchClock.exe
# ---------------------------------------------------------------------------

# Quotes one argument for the Windows command line (CommandLineToArgvW rules), so passwords
# and paths with spaces, quotes or backslashes reach the exe unchanged (PS 5.1 and 7).
function ConvertTo-CmdLineArg([string]$Value) {
    if ($Value.Length -gt 0 -and $Value -notmatch '[\s"]') { return $Value }
    $sb = New-Object Text.StringBuilder
    [void]$sb.Append('"')
    $slashes = 0
    foreach ($ch in $Value.ToCharArray()) {
        if ($ch -eq '\') { $slashes++; continue }
        if ($ch -eq '"') { [void]$sb.Append('\' * ($slashes * 2 + 1)); [void]$sb.Append('"') }
        else { [void]$sb.Append('\' * $slashes); [void]$sb.Append($ch) }
        $slashes = 0
    }
    [void]$sb.Append('\' * ($slashes * 2))
    [void]$sb.Append('"')
    return $sb.ToString()
}

# Runs an exe with the given arguments and waits for it (at most $TimeoutSec seconds when > 0;
# then it is stopped and an error is thrown). Output is read as UTF-8.
# Returns an object with ExitCode, Out (stdout, trimmed) and Err (stderr, trimmed).
# $DataDir (optional) is passed as PUNCHCLOCK_DATA_DIR.
function Invoke-PCExe([string]$Exe, [string[]]$Arguments, [string]$DataDir = '', [int]$TimeoutSec = 0) {
    $psi = New-Object Diagnostics.ProcessStartInfo
    $psi.FileName = $Exe
    $psi.Arguments = (@($Arguments | ForEach-Object { ConvertTo-CmdLineArg $_ }) -join ' ')
    $psi.WorkingDirectory = Split-Path -Parent $Exe
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $utf8 = New-Object Text.UTF8Encoding($false)
    $psi.StandardOutputEncoding = $utf8
    $psi.StandardErrorEncoding = $utf8
    if ($DataDir) { $psi.EnvironmentVariables['PUNCHCLOCK_DATA_DIR'] = $DataDir }
    try {
        $p = [Diagnostics.Process]::Start($psi)
    } catch {
        throw "Windows could not start $Exe ($($_.Exception.Message)). If Smart App Control or an antivirus program blocked it, see README, Troubleshooting."
    }
    $outTask = $p.StandardOutput.ReadToEndAsync()
    $errTask = $p.StandardError.ReadToEndAsync()
    if ($TimeoutSec -gt 0) {
        if (-not $p.WaitForExit($TimeoutSec * 1000)) {
            try { $p.Kill() } catch { }
            $p.Dispose()
            throw "$Exe did not finish within $TimeoutSec seconds."
        }
    }
    $p.WaitForExit()
    $result = New-Object PSObject -Property @{
        ExitCode = $p.ExitCode
        Out      = ([string]$outTask.Result).Trim()
        Err      = ([string]$errTask.Result).Trim()
    }
    $p.Dispose()
    return $result
}

# Runs "PunchClockServer.exe --version" (sanity check that the server works on this PC). Returns e.g. "0.1.0".
# Also accepts the old server exe (PunchClock.exe of the first single-exe version).
function Get-PCExeVersion([string]$Exe, [string]$DataDir = '') {
    $r = Invoke-PCExe $Exe @('--version') $DataDir 60
    $first = ''
    if ($r.Out) { $first = ($r.Out -split "`r?`n")[0].Trim() }
    if ($r.ExitCode -ne 0 -or $first -notmatch '^\d+\.\d+\.\d+') {
        throw "$Exe did not run correctly (exit code $($r.ExitCode)). $($r.Err) Make sure it is the Windows 64-bit $ServerExeName from the release folder."
    }
    return $first
}

# Runs "app\PunchClock.exe --version" (prints "PunchClock 0.1.0 (Electron ...)"). Returns "0.1.0".
# Throws if the app does not run (for example blocked by Smart App Control).
function Get-PCAppVersion([string]$AppExe) {
    $r = Invoke-PCExe $AppExe @('--version') '' 60
    if ($r.ExitCode -ne 0 -or $r.Out -notmatch '(\d+\.\d+\.\d+[^\s]*)') {
        throw "$AppExe did not run correctly (exit code $($r.ExitCode)). $($r.Err)"
    }
    return $Matches[1]
}

# Reads SHA256SUMS.txt. Returns an ordered dictionary: file name (with '/' separators, as written)
# -> SHA256 (upper case). Empty when the file does not exist.
function Read-SumsFile([string]$SumsPath) {
    $table = [ordered]@{}
    if (-not (Test-Path -LiteralPath $SumsPath -PathType Leaf)) { return $table }
    foreach ($line in @(Get-Content -LiteralPath $SumsPath)) {
        if ($line -match '^\s*([0-9A-Fa-f]{64})\s+\*?(.+?)\s*$') {
            $name = $Matches[2].Replace('\', '/')
            if (-not $table.Contains($name)) { $table[$name] = $Matches[1].ToUpper() }
        }
    }
    return $table
}

# Checks the server exe against SHA256SUMS.txt in its folder (when that file is there).
# Throws on a mismatch. Returns the SHA256 (upper case).
function Assert-ExeChecksum([string]$Exe) {
    $hash = (Get-FileHash -LiteralPath $Exe -Algorithm SHA256).Hash
    $leaf = Split-Path -Leaf $Exe
    $sums = Join-Path (Split-Path -Parent $Exe) $SumsFileName
    if (-not (Test-Path -LiteralPath $sums)) {
        Write-Warn "No $SumsFileName next to $leaf; skipping the checksum check."
        return $hash
    }
    $expected = $null
    foreach ($e in (Read-SumsFile $sums).GetEnumerator()) {
        if ($e.Key -ieq $leaf) { $expected = $e.Value; break }
    }
    if (-not $expected) {
        Write-Warn "$SumsFileName has no line for $leaf; skipping the checksum check."
        return $hash
    }
    if ($hash -ne $expected) {
        throw "$leaf is damaged or was changed: its SHA256 is $hash but $SumsFileName expects $expected. Copy the release folder again (or rebuild it) and retry."
    }
    Write-Ok "$leaf checksum matches $SumsFileName"
    return $hash
}

# Checks the files of an app folder against the "app/..." lines of SHA256SUMS.txt in its parent
# folder (the release folder). Throws if a listed file is missing or different.
# Returns the checked lines as "<sha256>  app/<file>" strings (empty if there were none to check).
function Assert-AppChecksums([string]$AppDir) {
    $base = Split-Path -Parent $AppDir
    $prefix = (Split-Path -Leaf $AppDir) + '/'
    $sums = Join-Path $base $SumsFileName
    $entries = @((Read-SumsFile $sums).GetEnumerator() | Where-Object { $_.Key.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase) })
    if ($entries.Count -eq 0) {
        Write-Warn "No fingerprints for the app folder in $sums; skipping the app checksum check."
        return @()
    }
    Write-Info "Checking $($entries.Count) app files against $SumsFileName ..."
    $lines = @()
    foreach ($e in $entries) {
        $file = Join-Path $base ($e.Key.Replace('/', '\'))
        if (-not (Test-Path -LiteralPath $file -PathType Leaf)) {
            throw "The app folder is incomplete: $file is missing. Copy or extract the WHOLE release folder again and retry."
        }
        $h = (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash
        if ($h -ne $e.Value) {
            throw "$file is damaged or was changed (SHA256 $h, $SumsFileName expects $($e.Value)). Copy or extract the release folder again and retry."
        }
        $lines += ('{0}  {1}{2}' -f $e.Value.ToLower(), ($AppDirName + '/'), $e.Key.Substring($prefix.Length))
    }
    Write-Ok "App files match $SumsFileName"
    return $lines
}

# Runs "PunchClockServer.exe db <Command> <file>" (opens the DB read-only). Returns the output,
# or $null on any error (the error text is shown).
function Invoke-PCDb([string]$Exe, [string]$Command, [string]$DbPath) {
    if (-not $Exe -or -not (Test-Path -LiteralPath $DbPath)) { return $null }
    try {
        $r = Invoke-PCExe $Exe @('db', $Command, $DbPath) '' 120
        if ($r.ExitCode -ne 0) {
            if ($r.Err) { Write-Info $r.Err }
            return $null
        }
        return $r.Out
    } catch {
        Write-Info $_.Exception.Message
        return $null
    }
}

# ---------------------------------------------------------------------------
# Program files
# ---------------------------------------------------------------------------
function Invoke-Robocopy([string]$Source, [string]$Destination, [string[]]$Extra = @()) {
    $roboArgs = @($Source, $Destination, '/MIR', '/R:2', '/W:2', '/NFL', '/NDL', '/NJH', '/NJS', '/NP') + $Extra
    & robocopy.exe @roboArgs | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "Copying '$Source' to '$Destination' failed (robocopy exit code $LASTEXITCODE). A file may be in use: close the PunchClock app (Ctrl+Shift+Q) or restart the PC, then try again." }
}

# Closes every running PunchClock desktop app started from <install>\app (any Windows user),
# so its files can be replaced or deleted. Returns the names of the users whose app was closed.
function Stop-PCApp([string]$InstallDir) {
    $appDir = [IO.Path]::GetFullPath((Join-Path $InstallDir $AppDirName)).TrimEnd('\') + '\'
    $procs = @()
    try {
        $procs = @(Get-CimInstance -ClassName Win32_Process -Filter "Name = '$AppExeName'" -ErrorAction Stop |
            Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($appDir, [StringComparison]::OrdinalIgnoreCase) })
    } catch {
        Write-Warn "Could not list running programs: $($_.Exception.Message)"
        return @()
    }
    if ($procs.Count -eq 0) { return @() }
    $users = @()
    foreach ($p in $procs) {
        try {
            $o = Invoke-CimMethod -InputObject $p -MethodName GetOwner -ErrorAction Stop
            if ($o.User -and $users -notcontains $o.User) { $users += $o.User }
        } catch { }
    }
    foreach ($p in $procs) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
    for ($i = 0; $i -lt 15; $i++) {
        $left = @($procs | Where-Object { Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue })
        if ($left.Count -eq 0) { break }
        Start-Sleep -Seconds 1
    }
    if ($users.Count -gt 0) { Write-Ok ("PunchClock app closed (it was open for: {0})" -f ($users -join ', ')) }
    else { Write-Ok 'PunchClock app closed' }
    return $users
}

# Puts the program files in $InstallDir:
#   PunchClockServer.exe, app\ (the desktop app), SHA256SUMS.txt (for later repairs), deploy\windows\
#   (maintenance scripts: update, restore, reset-admin, uninstall, kiosk-autostart, service template).
# $Hash is the verified SHA256 of $SourceExe; $AppSumLines are the verified "app/..." lines from
# Assert-AppChecksums (may be empty). Leaves service\ and everything else alone.
# Close the app (Stop-PCApp) and stop the service first.
function Copy-ProgramFiles([string]$SourceExe, [string]$SourceAppDir, [string]$ScriptDir, [string]$InstallDir, [string]$Hash, [string[]]$AppSumLines = @()) {
    New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
    $destExe = Join-Path $InstallDir $ServerExeName
    if (-not (Test-SamePath $SourceExe $destExe)) {
        try {
            Copy-Item -LiteralPath $SourceExe -Destination $destExe -Force
        } catch {
            throw "Could not replace $destExe ($($_.Exception.Message)). Is $ServerExeName still running (Task Manager)? Restart the PC, then try again."
        }
    }
    $destApp = Join-Path $InstallDir $AppDirName
    if (-not (Test-SamePath $SourceAppDir $destApp)) {
        Invoke-Robocopy $SourceAppDir $destApp
    }
    $destScripts = Join-Path $InstallDir 'deploy\windows'
    if (-not (Test-SamePath $ScriptDir $destScripts)) {
        Invoke-Robocopy $ScriptDir $destScripts @('/XF', 'CLAUDE.md')
    }
    # Remove the "downloaded from the internet" mark so Windows does not warn on every run.
    try {
        Unblock-File -LiteralPath $destExe
        Get-ChildItem -LiteralPath $destApp -Recurse -File -Force | Unblock-File
        Get-ChildItem -LiteralPath $destScripts -Recurse -File -Force | Unblock-File
    } catch { }

    # Check the copies.
    $copied = (Get-FileHash -LiteralPath $destExe -Algorithm SHA256).Hash
    if ($copied -ne $Hash) { throw "Copying $ServerExeName to $InstallDir failed (the copy has a different SHA256). Try again." }
    if (-not (Test-Path -LiteralPath (Join-Path $destApp $AppExeName) -PathType Leaf)) { throw "Copying the app to $destApp failed ($AppExeName is missing). Try again." }
    $sumLines = @(('{0}  {1}' -f $Hash.ToLower(), $ServerExeName))
    foreach ($l in @($AppSumLines)) {
        if (-not $l) { continue }
        $parts = $l -split '\s+', 2
        $file = Join-Path $InstallDir ($parts[1].Replace('/', '\'))
        if (-not (Test-Path -LiteralPath $file -PathType Leaf) -or (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $parts[0].ToUpper()) {
            throw "Copying the app to $destApp failed ($file is missing or different). Try again."
        }
        $sumLines += $l
    }
    [IO.File]::WriteAllText((Join-Path $InstallDir $SumsFileName), (($sumLines -join "`n") + "`n"), [Text.Encoding]::ASCII)
}

# True if $InstallDir still has program files of an older version (Node.js-based or the first
# single-exe layout with PunchClock.exe as the server).
function Test-LegacyInstall([string]$InstallDir) {
    foreach ($n in $LegacyAppItems) {
        if (Test-Path -LiteralPath (Join-Path $InstallDir $n)) { return $true }
    }
    return $false
}

# Deletes the program files of older versions ($LegacyAppItems). Call only after the service runs
# with the new wrapper (service\PunchClockService.exe).
function Remove-LegacyAppFiles([string]$InstallDir) {
    foreach ($n in $LegacyAppItems) {
        $p = Join-Path $InstallDir $n
        if (-not (Test-Path -LiteralPath $p)) { continue }
        try { Remove-Item -LiteralPath $p -Recurse -Force }
        catch { Write-Warn "Could not delete $p ($($_.Exception.Message)). It is no longer used; delete it later." }
    }
}

# ---------------------------------------------------------------------------
# Data folder and database files
# ---------------------------------------------------------------------------

# Creates the data folder and restricts it to SYSTEM + Administrators (it holds the DB and secret.key).
# The service (LocalSystem) must be able to write here: PunchClockServer.exe also unpacks its web files
# to <data>\app\ on start.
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

# Writes <install>\service\PunchClockService.xml from the template next to this script.
# The service runs <install>\PunchClockServer.exe serve (no Node.js).
function Write-ServiceConfig([string]$ScriptDir, [string]$InstallDir, [string]$DataDir, [int]$Port) {
    $template = Join-Path $ScriptDir $ServiceTemplate
    if (-not (Test-Path -LiteralPath $template)) { throw "Service template not found: $template" }
    $esc = { param($v) [Security.SecurityElement]::Escape([string]$v) }
    $exe = Join-Path $InstallDir $ServerExeName
    $xml = Get-Content -LiteralPath $template -Raw
    $xml = $xml.Replace('@EXE@', (& $esc $exe)).Replace('@APP_DIR@', (& $esc $InstallDir)).Replace('@DATA_DIR@', (& $esc $DataDir)).Replace('@PORT@', (& $esc $Port))
    $out = Join-Path $InstallDir $ServiceXmlRelPath
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $out) | Out-Null
    [IO.File]::WriteAllText($out, $xml, (New-Object Text.UTF8Encoding($false)))
}

# Returns the WinSW wrapper in $InstallDir that has its config file next to it: the current
# service\PunchClockService.exe, else the one of an older version (service\PunchClock.exe). $null if none.
function Find-WrapperExe([string]$InstallDir) {
    foreach ($rel in @($WrapperRelPath) + $LegacyWrapperRelPaths) {
        $w = Join-Path $InstallDir $rel
        if ((Test-Path -LiteralPath $w -PathType Leaf) -and (Test-Path -LiteralPath ([IO.Path]::ChangeExtension($w, '.xml')) -PathType Leaf)) { return $w }
    }
    return $null
}

# Registers the service with the wrapper found in $InstallDir (Find-WrapperExe) and sets the
# Windows restart-on-failure actions. Throws if it fails.
function Register-PCService([string]$InstallDir) {
    $wrapper = Find-WrapperExe $InstallDir
    if (-not $wrapper) { throw "No service wrapper found in $(Join-Path $InstallDir 'service'). Run install.cmd again." }
    & $wrapper install | Out-Null
    if ($LASTEXITCODE -ne 0 -or -not (Get-PCService)) { throw "Registering the service failed (WinSW exit code $LASTEXITCODE)." }
    # Extra safety net: let Windows itself restart the wrapper if it ever crashes.
    & sc.exe failure $ServiceName reset= 3600 actions= restart/5000/restart/15000/restart/60000 | Out-Null
    & sc.exe failureflag $ServiceName 1 | Out-Null
}

# Removes the service if present (via WinSW - current or older wrapper - falling back to sc.exe)
# and waits until it is gone.
function Remove-PCService([string]$InstallDir) {
    if (-not (Get-PCService)) { return }
    Stop-PCService ''
    foreach ($rel in @($WrapperRelPath) + $LegacyWrapperRelPaths) {
        if (-not (Get-PCService)) { break }
        $w = Join-Path $InstallDir $rel
        if ((Test-Path -LiteralPath $w -PathType Leaf) -and (Test-Path -LiteralPath ([IO.Path]::ChangeExtension($w, '.xml')) -PathType Leaf)) {
            & $w uninstall | Out-Null
            for ($i = 0; $i -lt 10 -and (Get-PCService); $i++) { Start-Sleep -Seconds 1 }
        }
    }
    if (Get-PCService) { & sc.exe delete $ServiceName | Out-Null }
    for ($i = 0; $i -lt 30 -and (Get-PCService); $i++) { Start-Sleep -Seconds 1 }
    if (Get-PCService) {
        throw 'Windows has not finished removing the old PunchClock service. Close the Services window (and Task Manager) if open, or restart the PC, then run the script again.'
    }
}

# ---------------------------------------------------------------------------
# Firewall
# ---------------------------------------------------------------------------
function Set-PCFirewallRule([int]$Port, [string[]]$Profiles) {
    Get-NetFirewallRule -Name $FirewallRuleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    New-NetFirewallRule -Name $FirewallRuleName -DisplayName "PunchClock (TCP $Port)" -Group 'PunchClock' `
        -Description 'Lets office PCs on the local network open the PunchClock manager pages.' `
        -Direction Inbound -Protocol TCP -LocalPort $Port -Action Allow -Profile ($Profiles -join ',') | Out-Null
    Write-Ok ("Firewall allows TCP {0} on {1} networks" -f $Port, ($Profiles -join '/'))
    try {
        foreach ($c in @(Get-NetConnectionProfile -ErrorAction Stop)) {
            $cat = [string]$c.NetworkCategory
            if ($cat -eq 'DomainAuthenticated') { $cat = 'Domain' }
            if ($Profiles -notcontains $cat) {
                Write-Warn ("Network '{0}' is set to {1}. Other PCs cannot reach the manager pages until it is set to {2} (see README, Troubleshooting)." -f $c.Name, $c.NetworkCategory, ($Profiles -join ' or '))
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

# ---------------------------------------------------------------------------
# Shortcuts (Start menu, Startup, desktop)
# ---------------------------------------------------------------------------

# Creates (or overwrites) a shortcut to the PunchClock app.
function New-PCShortcut([string]$LinkPath, [string]$AppExe, [string]$Arguments = '') {
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $LinkPath) | Out-Null
    $shell = New-Object -ComObject WScript.Shell
    $sc = $shell.CreateShortcut($LinkPath)
    $sc.TargetPath = $AppExe
    $sc.Arguments = $Arguments
    $sc.WorkingDirectory = Split-Path -Parent $AppExe
    $sc.IconLocation = "$AppExe,0"
    $sc.Description = 'PunchClock time clock'
    $sc.Save()
}

function Get-StartMenuShortcutPath { return (Join-Path ([Environment]::GetFolderPath('CommonPrograms')) $ShortcutName) }

# All-users Start menu shortcut "PunchClock" -> <install>\app\PunchClock.exe.
function Set-PCStartMenuShortcut([string]$InstallDir) {
    $appExe = Join-Path (Join-Path $InstallDir $AppDirName) $AppExeName
    $link = Get-StartMenuShortcutPath
    try {
        New-PCShortcut $link $appExe
        Write-Ok "Start menu shortcut: $link"
    } catch {
        Write-Warn "Could not create the Start menu shortcut ($($_.Exception.Message))."
    }
}

# "Apps & features" entry written by PunchClock-Setup-<version>.exe (NSIS; 64-bit registry view).
# install/update keep its version current when it exists; uninstall removes it.
$UninstallRegKey = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\PunchClock'
function Update-PCUninstallEntry([string]$Version) {
    if (-not $Version -or -not (Test-Path -LiteralPath $UninstallRegKey)) { return }
    try { Set-ItemProperty -LiteralPath $UninstallRegKey -Name 'DisplayVersion' -Value $Version } catch { Write-Warn "Could not update the Apps & features entry: $($_.Exception.Message)" }
}
function Remove-PCUninstallEntry {
    if (Test-Path -LiteralPath $UninstallRegKey) {
        try { Remove-Item -LiteralPath $UninstallRegKey -Recurse -Force; Write-Ok 'Apps & features entry removed' }
        catch { Write-Warn "Could not remove the Apps & features entry: $($_.Exception.Message)" }
    }
}

function Remove-PCStartMenuShortcut {
    $link = Get-StartMenuShortcutPath
    if (Test-Path -LiteralPath $link) { Remove-Item -LiteralPath $link -Force -ErrorAction SilentlyContinue }
}

# Startup and desktop folders where PunchClock shortcuts may be: all users, and every user profile.
function Get-PCShortcutFolders {
    $dirs = @()
    $dirs += [Environment]::GetFolderPath('CommonStartup')
    $dirs += [Environment]::GetFolderPath('CommonDesktopDirectory')
    $usersRoot = Split-Path -Parent $env:PUBLIC
    foreach ($u in @(Get-ChildItem -LiteralPath $usersRoot -Directory -Force -ErrorAction SilentlyContinue)) {
        $dirs += Join-Path $u.FullName 'AppData\Roaming\Microsoft\Windows\Start Menu\Programs\Startup'
        $dirs += Join-Path $u.FullName 'Desktop'
        $dirs += Join-Path $u.FullName 'OneDrive\Desktop'
    }
    return $dirs
}

# Replaces old "PunchClock Kiosk" (Edge) shortcuts with "PunchClock" shortcuts to the app, in the
# same folders (so a kiosk user's autostart keeps working). Returns the number replaced.
function Update-KioskShortcuts([string]$InstallDir) {
    $appExe = Join-Path (Join-Path $InstallDir $AppDirName) $AppExeName
    $count = 0
    foreach ($d in @(Get-PCShortcutFolders)) {
        $old = Join-Path $d $LegacyShortcutName
        if (-not (Test-Path -LiteralPath $old)) { continue }
        try {
            New-PCShortcut (Join-Path $d $ShortcutName) $appExe
            Remove-Item -LiteralPath $old -Force
            Write-Ok "Replaced the old Edge kiosk shortcut in $d"
            $count++
        } catch {
            Write-Warn "Could not replace $old ($($_.Exception.Message)). Run kiosk-autostart.cmd as the kiosk user."
        }
    }
    return $count
}
