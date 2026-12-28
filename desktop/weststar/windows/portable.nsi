Unicode true
!include "LogicLib.nsh"
!ifndef OUT_FILE
  !error "OUT_FILE is required"
!endif
!ifndef APP_ROOT
  !error "APP_ROOT is required"
!endif
!ifndef APP_VERSION
  !define APP_VERSION "0.1.0"
!endif

Name "Postman Studio"
Caption "Postman Studio"
OutFile "${OUT_FILE}"
InstallDir "$LOCALAPPDATA\PostmanStudio"
RequestExecutionLevel user
SilentInstall silent
ShowInstDetails nevershow
SetCompressor /SOLID lzma

Section "Run"
  IfFileExists "$INSTDIR\.postman-studio-${APP_VERSION}" launch
  CreateDirectory "$INSTDIR"
  SetOutPath "$INSTDIR"
  File /r "${APP_ROOT}\*"
  FileOpen $0 "$INSTDIR\.postman-studio-${APP_VERSION}" w
  FileWrite $0 "${APP_VERSION}"
  FileClose $0
launch:
  SetOutPath "$INSTDIR"
  ExecWait '"$INSTDIR\postman-studio.exe"' $0
  SetErrorLevel $0
SectionEnd
