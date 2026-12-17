; Telas extras do instalador (NSIS, via electron-builder):
;  - "Como vai se chamar a sua empresa?" -> nome dos atalhos e do app
;  - iniciar junto com o Windows (desmarcado)
;  - ao desinstalar, pergunta se apaga os dados
; O nome fica em %APPDATA%\Keita Enterprise\company-name.txt (UTF-16) e o app lê na primeira vez.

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
  ; título do cabeçalho (o mesmo que MUI_HEADER_TEXT faz; a macro ainda não existe quando este arquivo é incluído)
  GetDlgItem $0 $HWNDPARENT 1037
  SendMessage $0 ${WM_SETTEXT} 0 "STR:Sua empresa"
  GetDlgItem $0 $HWNDPARENT 1038
  SendMessage $0 ${WM_SETTEXT} 0 "STR:Dê um nome para a sua empresa de agentes de IA."
  nsDialogs::Create 1018
  Pop $0
  ${NSD_CreateLabel} 0 0 100% 24u "Como vai se chamar a sua empresa? Esse nome aparece nos atalhos, na janela e no topo do app. Dá para trocar depois nas configurações."
  Pop $0
  ${NSD_CreateText} 0 32u 100% 14u "$CompanyName"
  Pop $CompanyField
  ${NSD_SetTextLimit} $CompanyField 40
  ${NSD_CreateCheckbox} 0 60u 100% 12u "Abrir junto com o Windows (fica na bandeja, perto do relógio)"
  Pop $StartupBox
  ${NSD_SetState} $StartupBox $StartWithWindows
  ${NSD_SetFocus} $CompanyField
  nsDialogs::Show
FunctionEnd

Function CompanyPageLeave
  ${NSD_GetText} $CompanyField $CompanyName
  ${NSD_GetState} $StartupBox $StartWithWindows
  ; nome vazio ou com caracteres que o Windows não aceita em atalhos
  ${If} $CompanyName == ""
    MessageBox MB_ICONEXCLAMATION "Escreva um nome para a sua empresa."
    Abort
  ${EndIf}
  Push $CompanyName
  Call ValidName
  Pop $0
  ${If} $0 == "0"
    MessageBox MB_ICONEXCLAMATION 'O nome não pode ter estes caracteres: \ / : * ? " < > |'
    Abort
  ${EndIf}
FunctionEnd

; devolve "1" se o nome serve para nome de arquivo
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
  ; reinstalação/atualização: reaproveita o nome já escolhido
  ReadRegStr $CompanyName HKCU "${KEITA_REG}" "CompanyName"
  ${If} $CompanyName == ""
    StrCpy $CompanyName "Minha Empresa"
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
  ; atualização silenciosa (sem telas): mantém o que já estava
  ${If} $CompanyName == ""
    ReadRegStr $CompanyName HKCU "${KEITA_REG}" "CompanyName"
  ${EndIf}
  ${If} $CompanyName == ""
    StrCpy $CompanyName "Minha Empresa"
  ${EndIf}
  ; atalhos antigos com outro nome saem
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
  ; atualização também desinstala a versão antiga: aí nunca pergunta nem apaga
  ${IfNot} ${isUpdated}
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Apagar também os seus dados (empresa, tarefas, conversas e chaves das IAs)?$\r$\n$\r$\nEscolha Não para manter tudo caso instale de novo." IDNO keep
      RMDir /r "${KEITA_DATA}"
      DeleteRegKey HKCU "${KEITA_REG}"
    keep:
  ${EndIf}
!macroend
