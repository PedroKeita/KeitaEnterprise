@echo off
chcp 65001 >nul
powershell -NoProfile -Command "Remove-Item -ErrorAction SilentlyContinue ([Environment]::GetFolderPath('Startup') + '\Escritorio IA.lnk')"
echo O Escritório IA não vai mais iniciar junto com o Windows.
echo (Para voltar, rode instalar.bat de novo.)
pause
