@echo off
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\criar-atalhos.ps1"
start "" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0."
