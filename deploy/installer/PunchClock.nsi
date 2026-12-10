; deploy/installer/PunchClock.nsi - builds PunchClock-Setup-<version>.exe (NSIS 3, Modern UI 2).
;
; Do not run makensis on this file directly: run `node deploy/build-installer.mjs`. It stages the release
; files (the same as the zip, plus WinSW and setup.ps1) and passes these defines:
;   VERSION    package.json version, e.g. 0.1.0          VIVERSION  the same as 4 numbers, e.g. 0.1.0.0
;   STAGE      staging folder that contains release\ (PunchClockServer.exe, app\, SHA256SUMS.txt,
;              deploy\windows\ incl. bin\WinSW.NET461.exe, deploy\installer\setup.ps1)
;   ICON       desktop\assets\icon.ico                   OUTFILE    output exe
;   SIZE_KB    installed size for "Apps & features"
;
; Install: unpack release\ to $PLUGINSDIR (temp, deleted on exit) and run setup.ps1 there with the 64-bit
; Windows PowerShell; setup.ps1 runs deploy\windows\install.ps1, or update.ps1 -AutoRollback when PunchClock
; is already installed. Its output fills the details box; it also writes <data>\logs\setup-<time>.log.
; Then: "Uninstall PunchClock.exe" in the program folder + the Apps & features entry (64-bit HKLM).
; Uninstall: copies the scripts to $PLUGINSDIR and runs uninstall.ps1 -Yes [-RemoveData]
; (NSIS itself runs the uninstaller from a temp copy, so deleting the program folder is safe).

Unicode true
ManifestDPIAware true
SetCompressor /SOLID lzma
SetCompressorDictSize 32
RequestExecutionLevel admin

!macro RequireDefine NAME
  !ifndef ${NAME}
    !error "${NAME} is not defined. Build with: node deploy/build-installer.mjs"
  !endif
!macroend
!insertmacro RequireDefine VERSION
!insertmacro RequireDefine VIVERSION
!insertmacro RequireDefine STAGE
!insertmacro RequireDefine ICON
!insertmacro RequireDefine OUTFILE
!insertmacro RequireDefine SIZE_KB

!define APP_NAME   "PunchClock"
!define PUBLISHER  "PunchClock"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\PunchClock"
!define UNINST_EXE "Uninstall PunchClock.exe"
!define PS_ARGS    "-NoProfile -NonInteractive -ExecutionPolicy Bypass"

Name "${APP_NAME}"
Caption "${APP_NAME} ${VERSION} Setup"
UninstallCaption "Uninstall ${APP_NAME}"
OutFile "${OUTFILE}"
InstallDir "$PROGRAMFILES64\PunchClock"
BrandingText "${APP_NAME} ${VERSION}"
ShowInstDetails show
ShowUninstDetails show

!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "x64.nsh"
!include "WinVer.nsh"
!include "nsDialogs.nsh"

Var PowerShell       ; 64-bit Windows PowerShell 5.1
Var WelcomeText
Var FinishText
Var SessionUser      ; Windows user signed in on this screen (may differ from the elevated admin)
Var Failed
Var SetupLog
Var RemoveDataBox    ; uninstaller: "Also delete all time clock data" checkbox
Var RemoveData

; --- Version info (file properties) -----------------------------------------------------------
VIProductVersion "${VIVERSION}"
VIFileVersion "${VIVERSION}"

; --- Pages ------------------------------------------------------------------------------------
!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_ABORTWARNING
!define MUI_ABORTWARNING_TEXT "Stop PunchClock Setup? PunchClock will not be installed."

!define MUI_WELCOMEPAGE_TITLE "Welcome to PunchClock ${VERSION} Setup"
!define MUI_WELCOMEPAGE_TEXT "$WelcomeText"
!insertmacro MUI_PAGE_WELCOME

!define MUI_INSTFILESPAGE_FINISHHEADER_TEXT "PunchClock is ready"
!define MUI_INSTFILESPAGE_FINISHHEADER_SUBTEXT "Click Next to continue."
!define MUI_INSTFILESPAGE_ABORTHEADER_TEXT "Setup did not finish"
!define MUI_INSTFILESPAGE_ABORTHEADER_SUBTEXT "Read the messages below. Nothing was deleted."
!insertmacro MUI_PAGE_INSTFILES

!define MUI_FINISHPAGE_NOAUTOCLOSE
!define MUI_PAGE_CUSTOMFUNCTION_PRE FinishPagePre
!define MUI_PAGE_CUSTOMFUNCTION_SHOW FinishPageShow
!define MUI_FINISHPAGE_TEXT_LARGE
!define MUI_FINISHPAGE_TITLE "PunchClock is installed"
!define MUI_FINISHPAGE_TEXT "$FinishText"
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_TEXT "Open PunchClock now"
!define MUI_FINISHPAGE_RUN_FUNCTION OpenApp
!define MUI_FINISHPAGE_SHOWREADME
!define MUI_FINISHPAGE_SHOWREADME_TEXT "Start PunchClock automatically when $SessionUser signs in (and keep this PC awake)"
!define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED
!define MUI_FINISHPAGE_SHOWREADME_FUNCTION Autostart
!insertmacro MUI_PAGE_FINISH

UninstPage custom un.DataPage un.DataPageLeave
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "English"

VIAddVersionKey /LANG=${LANG_ENGLISH} "ProductName" "${APP_NAME}"
VIAddVersionKey /LANG=${LANG_ENGLISH} "CompanyName" "${PUBLISHER}"
VIAddVersionKey /LANG=${LANG_ENGLISH} "LegalCopyright" "${PUBLISHER}"
VIAddVersionKey /LANG=${LANG_ENGLISH} "FileDescription" "${APP_NAME} Setup"
VIAddVersionKey /LANG=${LANG_ENGLISH} "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=${LANG_ENGLISH} "ProductVersion" "${VERSION}"

; --- Helpers ----------------------------------------------------------------------------------
!macro FindPowerShell
  ; This installer is 32-bit: "Sysnative" reaches the real (64-bit) System32. A 32-bit PowerShell would
  ; see "C:\Program Files (x86)" as $env:ProgramFiles.
  StrCpy $PowerShell "$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe"
  ${IfNot} ${FileExists} "$PowerShell"
    MessageBox MB_OK|MB_ICONSTOP "Windows PowerShell was not found ($PowerShell). PunchClock needs it to set up its Windows service." /SD IDOK
    SetErrorLevel 1
    Quit
  ${EndIf}
!macroend

!macro CheckWindows
  ${IfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "PunchClock needs 64-bit Windows 10 or Windows 11.$\r$\n$\r$\nThis PC runs 32-bit Windows, so PunchClock cannot be installed here." /SD IDOK
    SetErrorLevel 1
    Quit
  ${EndIf}
  ${IfNot} ${AtLeastWin10}
    MessageBox MB_OK|MB_ICONSTOP "PunchClock needs Windows 10 or Windows 11 (64-bit). This PC runs an older Windows version." /SD IDOK
    SetErrorLevel 1
    Quit
  ${EndIf}
  UserInfo::GetAccountType
  Pop $0
  ${If} $0 != "admin"
    MessageBox MB_OK|MB_ICONSTOP "Administrator rights are needed. Right-click the file and choose $\"Run as administrator$\"." /SD IDOK
    SetErrorLevel 1
    Quit
  ${EndIf}
!macroend

; --- Installer --------------------------------------------------------------------------------
Function .onInit
  SetShellVarContext all
  SetRegView 64
  !insertmacro CheckWindows

  ; One Setup at a time.
  System::Call 'kernel32::CreateMutexW(p 0, i 0, w "PunchClockSetup") p .r1 ?e'
  Pop $0
  ${If} $0 = 183
    MessageBox MB_OK|MB_ICONEXCLAMATION "PunchClock Setup is already running." /SD IDOK
    Abort
  ${EndIf}

  !insertmacro FindPowerShell
  StrCpy $INSTDIR "$PROGRAMFILES64\PunchClock"
  StrCpy $Failed 0

  ${If} ${FileExists} "$INSTDIR\service\install-settings.json"
    StrCpy $WelcomeText "PunchClock is already installed on this PC. Setup will update it to version ${VERSION}.$\r$\n$\r$\nYour time clock data is kept; the database is backed up first. If the new version does not start, Setup puts the previous version back.$\r$\n$\r$\nThe time clock cannot take punches during the few minutes the update takes. The PunchClock app closes if it is open.$\r$\n$\r$\nClick Next to update."
    StrCpy $FinishText "PunchClock ${VERSION} is installed and running. Your data was kept."
  ${Else}
    StrCpy $WelcomeText "Setup will install PunchClock ${VERSION}, the office time clock, on this PC.$\r$\n$\r$\nIt installs the PunchClock app and the PunchClock server (a Windows service that starts with Windows). No internet connection is needed.$\r$\n$\r$\nClick Next to install."
    StrCpy $FinishText "PunchClock is installed and running.$\r$\n$\r$\nNext: open PunchClock, press Ctrl+Shift+M and create the first manager account. Kiosk setup: see the README."
  ${EndIf}

  ; Who sees the screen: with a standard user and an admin password typed into the UAC prompt, this
  ; process runs as the admin, but the autostart shortcut belongs to the signed-in user.
  StrCpy $SessionUser ""
  System::Call 'wtsapi32::WTSQuerySessionInformationW(p 0, i -1, i 5, *p .r0, *i .r1) i .r2'
  ${If} $2 <> 0
    System::Call '*$0(&w256 .r3)'
    StrCpy $SessionUser $3
    System::Call 'wtsapi32::WTSFreeMemory(p r0)'
  ${EndIf}
  ${If} $SessionUser == ""
    ReadEnvStr $SessionUser "USERNAME"
  ${EndIf}
FunctionEnd

Section "PunchClock" SecMain
  SetShellVarContext all
  SetRegView 64

  DetailPrint "Unpacking PunchClock ${VERSION}..."
  InitPluginsDir
  SetDetailsPrint textonly
  SetOutPath "$PLUGINSDIR\release"
  File /r "${STAGE}\release\*"
  SetDetailsPrint both
  SetOutPath "$PLUGINSDIR"

  DetailPrint "Installing (this takes a minute or two)..."
  nsExec::ExecToLog '"$PowerShell" ${PS_ARGS} -File "$PLUGINSDIR\release\deploy\installer\setup.ps1" -InstallDir "$INSTDIR" -LogPathFile "$PLUGINSDIR\setup-log-path.txt"'
  Pop $0

  StrCpy $SetupLog ""
  ClearErrors
  FileOpen $1 "$PLUGINSDIR\setup-log-path.txt" r
  ${IfNot} ${Errors}
    FileRead $1 $SetupLog
    FileClose $1
  ${EndIf}
  ${If} $SetupLog == ""
    ReadEnvStr $1 "ProgramData"
    StrCpy $SetupLog "$1\PunchClock\logs (the newest setup-*.log)"
  ${EndIf}

  ${If} $0 != "0"
    StrCpy $Failed 1
    ${If} $0 == "3"
      StrCpy $1 "The update did not work, so Setup put the previous PunchClock version back. It is running again with your data from before the update."
    ${ElseIf} $0 == "error"
      StrCpy $1 "Windows PowerShell could not be started, so PunchClock was not installed."
    ${Else}
      StrCpy $1 "PunchClock could not be installed. The last ERROR line in the Setup window says why and what to do."
    ${EndIf}
    MessageBox MB_OK|MB_ICONSTOP "$1$\r$\n$\r$\nFull log: $SetupLog$\r$\n$\r$\nSee the README, Troubleshooting. You can run Setup again after fixing the problem." /SD IDOK
    SetErrorLevel 2
    Abort "Setup failed. Full log: $SetupLog"
  ${EndIf}

  ; Apps & features entry. install.ps1/update.ps1 keep DisplayVersion current; uninstall.ps1 removes the key.
  WriteUninstaller "$INSTDIR\${UNINST_EXE}"
  WriteRegStr HKLM "${UNINST_KEY}" "DisplayName" "${APP_NAME}"
  WriteRegStr HKLM "${UNINST_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKLM "${UNINST_KEY}" "Publisher" "${PUBLISHER}"
  WriteRegStr HKLM "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\app\PunchClock.exe"
  WriteRegStr HKLM "${UNINST_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKLM "${UNINST_KEY}" "UninstallString" '"$INSTDIR\${UNINST_EXE}"'
  WriteRegStr HKLM "${UNINST_KEY}" "QuietUninstallString" '"$INSTDIR\${UNINST_EXE}" /S'
  WriteRegDWORD HKLM "${UNINST_KEY}" "EstimatedSize" ${SIZE_KB}
  WriteRegDWORD HKLM "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKLM "${UNINST_KEY}" "NoRepair" 1
  DetailPrint "Setup log: $SetupLog"
SectionEnd

Function FinishPagePre
  ${If} $Failed = 1
    Abort ; no finish page after a failure: the next click closes Setup
  ${EndIf}
FunctionEnd

; The autostart label (with the user name) needs two lines: MUI makes the checkbox 10u high.
Function FinishPageShow
  System::Call '*(i 0, i 0, i 0, i 0) p .r1'
  System::Call 'user32::GetWindowRect(p $mui.FinishPage.ShowReadme, p r1)'
  System::Call '*$1(i .r2, i .r3, i .r4, i .r5)'
  System::Free $1
  IntOp $4 $4 - $2
  IntOp $5 $5 - $3
  IntOp $5 $5 * 2
  System::Call 'user32::SetWindowPos(p $mui.FinishPage.ShowReadme, p 0, i 0, i 0, i r4, i r5, i 0x16)'
FunctionEnd

; Opens the app as the signed-in user, not elevated: Explorer starts it in the user's own session.
Function OpenApp
  Exec '"$WINDIR\explorer.exe" "$INSTDIR\app\PunchClock.exe"'
FunctionEnd

Function Autostart
  nsExec::ExecToStack '"$PowerShell" ${PS_ARGS} -File "$INSTDIR\deploy\windows\kiosk-autostart.ps1" -ForSignedInUser -DisableSleep'
  Pop $0
  Pop $1
  ${If} $0 != "0"
    MessageBox MB_OK|MB_ICONEXCLAMATION "PunchClock could not be set to start automatically:$\r$\n$1$\r$\nDo it later: sign in as the kiosk user and double-click kiosk-autostart.cmd in $INSTDIR\deploy\windows (README, step 5)." /SD IDOK
  ${EndIf}
FunctionEnd

; --- Uninstaller ------------------------------------------------------------------------------
Function un.onInit
  SetShellVarContext all
  SetRegView 64
  !insertmacro CheckWindows
  !insertmacro FindPowerShell
  StrCpy $RemoveData ${BST_UNCHECKED}
FunctionEnd

Function un.DataPage
  !insertmacro MUI_HEADER_TEXT "Uninstall PunchClock" "Remove PunchClock from this computer."
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}
  ReadEnvStr $1 "ProgramData"
  ${NSD_CreateLabel} 0 0 100% 56u "This closes the PunchClock app and removes the PunchClock service, firewall rule, shortcuts and the program folder $INSTDIR.$\r$\n$\r$\nThe time clock data (employees, punches, backups, logs) in $1\PunchClock is KEPT, so installing PunchClock again later continues with it."
  Pop $0
  ${NSD_CreateCheckbox} 0 66u 100% 12u "Also delete all time clock data"
  Pop $RemoveDataBox
  ${NSD_SetState} $RemoveDataBox $RemoveData
  ${NSD_CreateLabel} 12u 80u -12u 24u "This cannot be undone. Make sure you have a backup (for example on a USB drive) if you might need the records later."
  Pop $0
  GetDlgItem $0 $HWNDPARENT 1
  SendMessage $0 ${WM_SETTEXT} 0 "STR:&Uninstall"
  nsDialogs::Show
FunctionEnd

Function un.DataPageLeave
  ${NSD_GetState} $RemoveDataBox $RemoveData
  ${If} $RemoveData = ${BST_CHECKED}
    MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON2 "Permanently delete ALL PunchClock data (employees, punches, timesheets, backups)?$\r$\n$\r$\nThis cannot be undone." IDYES +2
    Abort ; stay on the page
  ${EndIf}
FunctionEnd

Section "Uninstall"
  SetShellVarContext all
  SetRegView 64
  SetOutPath "$TEMP"
  InitPluginsDir

  ${IfNot} ${FileExists} "$INSTDIR\deploy\windows\uninstall.ps1"
    DetailPrint "The PunchClock scripts are missing in $INSTDIR. Removing the Apps & features entry only."
    DeleteRegKey HKLM "${UNINST_KEY}"
    Delete "$INSTDIR\${UNINST_EXE}"
    RMDir "$INSTDIR"
    Return
  ${EndIf}

  ; Run copies: uninstall.ps1 deletes the program folder.
  CreateDirectory "$PLUGINSDIR\scripts"
  CopyFiles /SILENT "$INSTDIR\deploy\windows\*.ps1" "$PLUGINSDIR\scripts"
  StrCpy $1 ""
  ${If} $RemoveData = ${BST_CHECKED}
    StrCpy $1 " -RemoveData"
  ${EndIf}
  nsExec::ExecToLog '"$PowerShell" ${PS_ARGS} -File "$PLUGINSDIR\scripts\uninstall.ps1" -InstallDir "$INSTDIR" -Yes$1'
  Pop $0
  ${If} $0 != "0"
    MessageBox MB_OK|MB_ICONSTOP "PunchClock could not be removed completely. The ERROR line in the window says why; the log is in %TEMP% (punchclock-uninstall-*.log).$\r$\n$\r$\nRestart the PC and run the uninstaller again." /SD IDOK
    SetErrorLevel 2
    Abort "Uninstall failed."
  ${EndIf}

  DeleteRegKey HKLM "${UNINST_KEY}"
  Delete "$INSTDIR\${UNINST_EXE}"
  RMDir "$INSTDIR"
SectionEnd
