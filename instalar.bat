@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Instalando o Escritório IA

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Node.js não encontrado. Instale a versão LTS em https://nodejs.org e rode este arquivo de novo.
  echo.
  pause
  exit /b 1
)

echo.
echo  [1/4] Instalando dependências...
call npm install
if errorlevel 1 goto erro

echo.
echo  [2/4] Preparando a interface 3D...
call npm run build
if errorlevel 1 goto erro

if not exist .env copy .env.example .env >nul

echo.
echo  [3/4] Configurando para iniciar junto com o Windows...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$q=[char]34; $s=(New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Startup') + '\Escritorio IA.lnk'); $s.TargetPath='wscript.exe'; $s.Arguments=$q + '%CD%\scripts\iniciar-escondido.vbs' + $q; $s.WorkingDirectory='%CD%'; $s.Description='Escritorio IA'; $s.Save()"
if errorlevel 1 goto erro

echo.
echo  [4/4] Criando atalhos do aplicativo e iniciando...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\criar-atalhos.ps1"
call "%~dp0parar.bat" /quieto
wscript "%CD%\scripts\iniciar-escondido.vbs"

echo.
echo  Pronto! O escritório abre como aplicativo (atalho "Escritorio IA" na Área de Trabalho)
echo  e vai iniciar sozinho toda vez que você ligar o PC.
echo.
echo  Os funcionarios usam a IA local (Ollama). Para a Diretoria usar o Gemini,
echo  coloque GEMINI_API_KEY no arquivo .env e rode reiniciar.bat.
echo.
pause
exit /b 0

:erro
echo.
echo  Algo deu errado. Veja a mensagem acima.
pause
exit /b 1
