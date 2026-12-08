@echo off
chcp 65001 >nul
cd /d "%~dp0"
set PORTA=5173
if exist .env for /f "tokens=2 delims==" %%p in ('findstr /b "PORT=" .env') do set PORTA=%%p
for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":%PORTA% " ^| findstr LISTENING') do taskkill /PID %%a /F >nul 2>nul
if /i not "%~1"=="/quieto" (
  echo Escritório IA parado.
  timeout /t 2 >nul
)
