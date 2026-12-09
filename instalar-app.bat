@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Instalando o aplicativo do Escritório IA
echo.
echo  [1/3] Baixando o aplicativo (Electron, uns 100 MB na primeira vez)...
call npm install
if errorlevel 1 goto erro
echo.
echo  [2/3] Criando atalhos na Área de Trabalho e no Menu Iniciar...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\criar-atalhos.ps1"
if errorlevel 1 goto erro
echo.
echo  [3/3] Abrindo...
start "" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0."
echo.
echo  Pronto! Use o atalho "Escritorio IA" da Área de Trabalho ou do Menu Iniciar.
echo  Fechar a janela deixa o app na bandeja (perto do relógio); o servidor continua.
timeout /t 6 >nul
exit /b 0
:erro
echo.
echo  Algo deu errado. Veja a mensagem acima.
pause
exit /b 1
