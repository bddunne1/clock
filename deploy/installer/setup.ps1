<#
.SYNOPSIS
    Used by PunchClock-Setup-<version>.exe. Installs or updates PunchClock without asking questions.

.DESCRIPTION
    Setup unpacks the release to a temporary folder and runs this script from there
    (<temp>\release\deploy\installer\setup.ps1). It reuses the normal scripts in ..\windows:
    - PunchClock already installed (service + service\install-settings.json): update.ps1 -AutoRollback
      (database backup first; if the new version does not start, the previous one is put back).
    - Otherwise: install.ps1 (port 8080, firewall rule for Private networks). If saved settings of an
      earlier install are found (but no service), they are used again.
    The whole run is written to <data>\logs\setup-<time>.log; its path is also written to -LogPathFile
    so Setup can show it.
    Exit code: 0 = OK, 3 = the update failed and the previous version runs again, other = failed.
#>
[CmdletBinding()]
param(
    [string]$InstallDir = (Join-Path $env:ProgramFiles 'PunchClock'),
    [string]$LogPathFile
)

$scriptsDir = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\windows'))
. (Join-Path $scriptsDir 'common.ps1')
Assert-Admin

$settings = $null
try { $settings = Read-InstallSettings $InstallDir } catch { Write-Warn "Could not read the saved install settings: $($_.Exception.Message)" }
$isUpdate = [bool]($settings -and (Get-PCService))
if ($settings) { $DataDir = [string]$settings.DataDir } else { $DataDir = $DefaultDataDir }

$log = Start-PCLog -DataDir $DataDir -Name 'setup'
if ($log -and $LogPathFile) {
    try { [IO.File]::WriteAllText($LogPathFile, $log, [Text.Encoding]::Default) } catch { }
}

$exitCode = 1
try {
    if ($log) { Write-Info "Setup log: $log" }
    $global:LASTEXITCODE = 1
    if ($isUpdate) {
        Write-Info "PunchClock is already installed in $InstallDir. Updating it (your data is kept)."
        & (Join-Path $scriptsDir 'update.ps1') -InstallDir $InstallDir -AutoRollback
    } else {
        $params = @{ InstallDir = $InstallDir }
        if ($settings) {
            Write-Info 'Found the settings of an earlier PunchClock install. Installing again with them.'
            $params.DataDir = $DataDir
            $params.Port = [int]$settings.Port
            if ($settings.Firewall) { $params.FirewallProfile = [string[]]@($settings.FirewallProfile) } else { $params.NoFirewall = $true }
        }
        & (Join-Path $scriptsDir 'install.ps1') @params
    }
    $exitCode = [int]$global:LASTEXITCODE
} catch {
    Write-Fail $_.Exception.Message
    $exitCode = 1
}

Write-Host ''
if ($exitCode -eq 0) {
    Write-Host 'Setup finished.'
} elseif ($exitCode -eq 3) {
    Write-Host 'The update did not work. The previous version was put back and runs again.'
} else {
    Write-Host "Setup failed (exit code $exitCode)."
}
if ($log) { Write-Host "Full log: $log" }
Stop-PCLog
exit $exitCode
