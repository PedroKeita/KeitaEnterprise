@echo off
chcp 65001 >nul
cd /d "%~dp0"
call "%~dp0parar.bat" /quieto
wscript "%~dp0scripts\iniciar-escondido.vbs"
echo Escritório IA reiniciado. O navegador abre em instantes.
timeout /t 3 >nul
