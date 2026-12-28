Unicode true
!include "MUI2.nsh"
!ifndef OUT_FILE
  !error "OUT_FILE is required"
!endif
!ifndef APP_ROOT
  !error "APP_ROOT is required"
!endif
!ifndef APP_VERSION
  !define APP_VERSION "0.1.0"
!endif

!define APP_NAME "Postman Studio"
Name "${APP_NAME}"
Caption "${APP_NAME} Setup"
OutFile "${OUT_FILE}"
InstallDir "$LOCALAPPDATA\PostmanStudio"
RequestExecutionLevel user
SetCompressor /SOLID lzma
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\postman-studio.exe"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Section "Install"
  SetOutPath "$INSTDIR"
  File /r "${APP_ROOT}\*"
  WriteUninstaller "$INSTDIR\uninstall.exe"
  CreateShortCut "$DESKTOP\Postman Studio.lnk" "$INSTDIR\postman-studio.exe"
  CreateDirectory "$SMPROGRAMS\Postman Studio"
  CreateShortCut "$SMPROGRAMS\Postman Studio\Postman Studio.lnk" "$INSTDIR\postman-studio.exe"
  CreateShortCut "$SMPROGRAMS\Postman Studio\Uninstall Postman Studio.lnk" "$INSTDIR\uninstall.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\PostmanStudio" "DisplayName" "${APP_NAME}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\PostmanStudio" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\PostmanStudio" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\PostmanStudio" "UninstallString" '"$INSTDIR\uninstall.exe"'
SectionEnd

Section "Uninstall"
  Delete "$DESKTOP\Postman Studio.lnk"
  Delete "$SMPROGRAMS\Postman Studio\Postman Studio.lnk"
  Delete "$SMPROGRAMS\Postman Studio\Uninstall Postman Studio.lnk"
  RMDir "$SMPROGRAMS\Postman Studio"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\PostmanStudio"
  RMDir /r "$INSTDIR"
SectionEnd
