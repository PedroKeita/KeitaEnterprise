; Extra installer pages (NSIS, via electron-builder):
;  - "What will your company be called?" -> name of the shortcuts and the app
;  - start with Windows (unchecked)
;  - on uninstall, asks whether to delete the data
; The name is stored in %APPDATA%\Keita Enterprise\company-name.txt (UTF-16) and the app reads it on first run.

!include nsDialogs.nsh
!include LogicLib.nsh

!define KEITA_DATA "$APPDATA\Keita Enterprise"
!define KEITA_REG "Software\KeitaEnterprise"

!ifndef BUILD_UNINSTALLER
Var CompanyName
Var CompanyField
Var StartupBox
Var StartWithWindows

Function CompanyPageCreate
  ; header title (same as MUI_HEADER_TEXT does; that macro doesn't exist yet when this file is included)
  GetDlgItem $0 $HWNDPARENT 1037
  SendMessage $0 ${WM_SETTEXT} 0 "STR:Your company"
  GetDlgItem $0 $HWNDPARENT 1038
  SendMessage $0 ${WM_SETTEXT} 0 "STR:Give your AI agent company a name."
  nsDialogs::Create 1018
  Pop $0
  ${NSD_CreateLabel} 0 0 100% 24u "What will your company be called? This name appears on the shortcuts, the window and the top of the app. You can change it later in the settings."
  Pop $0
  ${NSD_CreateText} 0 32u 100% 14u "$CompanyName"
  Pop $CompanyField
  ${NSD_SetTextLimit} $CompanyField 40
  ${NSD_CreateCheckbox} 0 60u 100% 12u "Start with Windows (stays in the tray, near the clock)"
  Pop $StartupBox
  ${NSD_SetState} $StartupBox $StartWithWindows
  ${NSD_SetFocus} $CompanyField
  nsDialogs::Show
FunctionEnd

Function CompanyPageLeave
  ${NSD_GetText} $CompanyField $CompanyName
  ${NSD_GetState} $StartupBox $StartWithWindows
  ; empty name or characters Windows doesn't allow in shortcuts
  ${If} $CompanyName == ""
    MessageBox MB_ICONEXCLAMATION "Please enter a name for your company."
    Abort
  ${EndIf}
  Push $CompanyName
  Call ValidName
  Pop $0
  ${If} $0 == "0"
    MessageBox MB_ICONEXCLAMATION 'The name cannot contain these characters: \ / : * ? " < > |'
    Abort
  ${EndIf}
FunctionEnd

; returns "1" if the name is valid as a file name
Function ValidName
  Exch $R0
  Push $R1
  Push $R2
  StrCpy $R1 0
  loop:
    StrCpy $R2 $R0 1 $R1
    StrCmp $R2 "" ok
    StrCmp $R2 "\" bad
    StrCmp $R2 "/" bad
    StrCmp $R2 ":" bad
    StrCmp $R2 "*" bad
    StrCmp $R2 "?" bad
    StrCmp $R2 '"' bad
    StrCmp $R2 "<" bad
    StrCmp $R2 ">" bad
    StrCmp $R2 "|" bad
    IntOp $R1 $R1 + 1
    Goto loop
  bad:
    StrCpy $R0 "0"
    Goto done
  ok:
    StrCpy $R0 "1"
  done:
  Pop $R2
  Pop $R1
  Exch $R0
FunctionEnd
!endif

!macro customInit
  ; reinstall/update: reuse the name already chosen
  ReadRegStr $CompanyName HKCU "${KEITA_REG}" "CompanyName"
  ${If} $CompanyName == ""
    StrCpy $CompanyName "My Company"
  ${EndIf}
  ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "KeitaEnterprise"
  ${If} $0 != ""
    StrCpy $StartWithWindows ${BST_CHECKED}
  ${Else}
    StrCpy $StartWithWindows ${BST_UNCHECKED}
  ${EndIf}
!macroend

!macro customPageAfterChangeDir
  Page custom CompanyPageCreate CompanyPageLeave
!macroend

!macro customInstall
  ; silent update (no pages): keep what was already there
  ${If} $CompanyName == ""
    ReadRegStr $CompanyName HKCU "${KEITA_REG}" "CompanyName"
  ${EndIf}
  ${If} $CompanyName == ""
    StrCpy $CompanyName "My Company"
  ${EndIf}
  ; remove old shortcuts with a different name
  ReadRegStr $0 HKCU "${KEITA_REG}" "CompanyName"
  ${If} $0 != ""
  ${AndIf} $0 != $CompanyName
    Delete "$DESKTOP\$0.lnk"
    Delete "$SMPROGRAMS\$0.lnk"
  ${EndIf}
  WriteRegStr HKCU "${KEITA_REG}" "CompanyName" $CompanyName
  CreateDirectory "${KEITA_DATA}"
  FileOpen $1 "${KEITA_DATA}\company-name.txt" w
  FileWriteUTF16LE /BOM $1 $CompanyName
  FileClose $1
  CreateShortCut "$DESKTOP\$CompanyName.lnk" "$appExe" "" "$appExe" 0
  CreateShortCut "$SMPROGRAMS\$CompanyName.lnk" "$appExe" "" "$appExe" 0
  ${If} $StartWithWindows == ${BST_CHECKED}
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "KeitaEnterprise" '"$appExe" --bandeja'
  ${Else}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "KeitaEnterprise"
  ${EndIf}
!macroend

!macro customUnInstall
  ReadRegStr $0 HKCU "${KEITA_REG}" "CompanyName"
  ${If} $0 != ""
    Delete "$DESKTOP\$0.lnk"
    Delete "$SMPROGRAMS\$0.lnk"
  ${EndIf}
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "KeitaEnterprise"
  ; an update also uninstalls the old version: in that case never ask or delete
  ${IfNot} ${isUpdated}
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Also delete your data (company, tasks, conversations and AI keys)?$\r$\n$\r$\nChoose No to keep everything in case you install again." IDNO keep
      RMDir /r "${KEITA_DATA}"
      DeleteRegKey HKCU "${KEITA_REG}"
    keep:
  ${EndIf}
!macroend
