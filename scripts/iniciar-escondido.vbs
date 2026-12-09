' Inicia o Escritorio IA em segundo plano (sem janela preta) e abre o aplicativo.
' E este arquivo que roda quando o Windows inicia.
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
dir = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
sh.CurrentDirectory = dir
If Not fso.FolderExists(dir & "\logs") Then fso.CreateFolder(dir & "\logs")

' Le a porta do .env (padrao 5173)
porta = "5173"
If fso.FileExists(dir & "\.env") Then
  Set f = fso.OpenTextFile(dir & "\.env", 1)
  Do Until f.AtEndOfStream
    linha = Trim(f.ReadLine)
    If Left(linha, 5) = "PORT=" And Len(linha) > 5 Then porta = Mid(linha, 6)
  Loop
  f.Close
End If

sh.Run "cmd /c npm start > logs\servidor.log 2>&1", 0, False

abrir = True
For Each arg In WScript.Arguments
  If LCase(arg) = "/semnavegador" Then abrir = False
Next
If abrir Then
  ' abre o aplicativo do PC (o app espera o servidor ficar pronto); sem ele, cai no navegador
  app = dir & "\node_modules\electron\dist\electron.exe"
  If fso.FileExists(app) Then
    sh.Run Chr(34) & app & Chr(34) & " " & Chr(34) & dir & Chr(34), 1, False
  Else
    WScript.Sleep 5000
    sh.Run "http://localhost:" & porta
  End If
End If
