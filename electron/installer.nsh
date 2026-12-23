!include MUI2.nsh
!include nsDialogs.nsh
!include LogicLib.nsh

!ifndef BUILD_UNINSTALLER
Var TermixDesktopCheckbox
Var TermixDesktopChoice

; Keep electron-builder's --no-desktop-shortcut flag, adding the UI choice.
!macro _TermixNoDesktopShortcut _a _b _t _f
  StrCmp $TermixDesktopChoice ${BST_UNCHECKED} `${_t}` 0
  ${StdUtils.TestParameter} $R9 "no-desktop-shortcut"
  StrCmp $R9 "true" `${_t}` `${_f}`
!macroend
!undef isNoDesktopShortcut
!define isNoDesktopShortcut `"" TermixNoDesktopShortcut ""`

; Defined here, not at include time: electron-builder includes this file
; before it adds the StdUtils plugin directory that isUpdated needs.
!macro customPageAfterChangeDir
  Page custom TermixShortcutPage TermixShortcutPageLeave

  Function TermixShortcutPage
    ; Updates retain electron-builder's existing keep-shortcuts behavior.
    ${If} ${isUpdated}
      Abort
    ${EndIf}
    !insertmacro MUI_HEADER_TEXT "Shortcuts" "Choose whether to create a desktop shortcut."
    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}
    ${NSD_CreateCheckbox} 0 0 100% 16u "Create a desktop shortcut"
    Pop $TermixDesktopCheckbox
    ${If} $TermixDesktopChoice == ""
      StrCpy $TermixDesktopChoice ${BST_CHECKED}
    ${EndIf}
    ${StdUtils.TestParameter} $R9 "no-desktop-shortcut"
    ${If} $R9 == "true"
      StrCpy $TermixDesktopChoice ${BST_UNCHECKED}
      EnableWindow $TermixDesktopCheckbox 0
    ${EndIf}
    ${NSD_SetState} $TermixDesktopCheckbox $TermixDesktopChoice
    nsDialogs::Show
  FunctionEnd

  Function TermixShortcutPageLeave
    ${NSD_GetState} $TermixDesktopCheckbox $TermixDesktopChoice
  FunctionEnd
!macroend

!endif

; Links and .rdp files. This only offers Termix in Open with and in the
; system's default apps. It never takes a kind of link or file by itself.
!define TERMIX_CLASSES "Software\Classes"
!define TERMIX_CAPABILITIES "Software\Termix\Capabilities"

!macro termixProgId ID NAME
  WriteRegStr SHELL_CONTEXT "${TERMIX_CLASSES}\${ID}" "" "${NAME}"
  WriteRegStr SHELL_CONTEXT "${TERMIX_CLASSES}\${ID}\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr SHELL_CONTEXT "${TERMIX_CLASSES}\${ID}\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
!macroend

!macro customInstall
  !insertmacro termixProgId "Termix.link" "Termix link"
  WriteRegStr SHELL_CONTEXT "${TERMIX_CLASSES}\Termix.link" "URL Protocol" ""
  !insertmacro termixProgId "Termix.rdp" "Remote Desktop file"
  WriteRegStr SHELL_CONTEXT "${TERMIX_CLASSES}\.rdp\OpenWithProgids" "Termix.rdp" ""
  WriteRegStr SHELL_CONTEXT "${TERMIX_CAPABILITIES}" "ApplicationName" "Termix"
  WriteRegStr SHELL_CONTEXT "${TERMIX_CAPABILITIES}" "ApplicationDescription" "Connect to and manage your servers from web, desktop and phone."
  WriteRegStr SHELL_CONTEXT "${TERMIX_CAPABILITIES}\URLAssociations" "ssh" "Termix.link"
  WriteRegStr SHELL_CONTEXT "${TERMIX_CAPABILITIES}\URLAssociations" "rdp" "Termix.link"
  WriteRegStr SHELL_CONTEXT "${TERMIX_CAPABILITIES}\URLAssociations" "vnc" "Termix.link"
  WriteRegStr SHELL_CONTEXT "${TERMIX_CAPABILITIES}\FileAssociations" ".rdp" "Termix.rdp"
  WriteRegStr SHELL_CONTEXT "Software\RegisteredApplications" "Termix" "${TERMIX_CAPABILITIES}"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend

; A kind of link turned on in Settings is written by the app itself, for one
; user. Taken out only when it still starts this copy.
!macro termixForgetScheme SCHEME
  ReadRegStr $R0 HKCU "${TERMIX_CLASSES}\${SCHEME}\shell\open\command" ""
  StrCpy $R1 '"$INSTDIR\${APP_EXECUTABLE_FILENAME}"'
  StrLen $R2 $R1
  StrCpy $R0 $R0 $R2
  ${If} $R0 == $R1
    DeleteRegKey HKCU "${TERMIX_CLASSES}\${SCHEME}"
  ${EndIf}
!macroend

!macro customUnInstall
  ${IfNot} ${isUpdated}
    DeleteRegKey SHELL_CONTEXT "${TERMIX_CLASSES}\Termix.link"
    DeleteRegKey SHELL_CONTEXT "${TERMIX_CLASSES}\Termix.rdp"
    DeleteRegValue SHELL_CONTEXT "${TERMIX_CLASSES}\.rdp\OpenWithProgids" "Termix.rdp"
    DeleteRegValue SHELL_CONTEXT "Software\RegisteredApplications" "Termix"
    DeleteRegKey SHELL_CONTEXT "${TERMIX_CAPABILITIES}"
    DeleteRegKey /ifempty SHELL_CONTEXT "Software\Termix"
    !insertmacro termixForgetScheme "ssh"
    !insertmacro termixForgetScheme "rdp"
    !insertmacro termixForgetScheme "vnc"
    !insertmacro termixForgetScheme "termix"
    System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
  ${EndIf}
!macroend
