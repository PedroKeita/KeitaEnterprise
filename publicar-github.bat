@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist logs mkdir logs
call :main > logs\github.txt 2>&1
type logs\github.txt
echo.
pause
exit /b

:main
where git || (echo ERRO: Git nao encontrado. Instale em https://git-scm.com & exit /b 1)
if not exist .git git init -b main
git config user.name PedroKeita
git config user.email PedroKeita@users.noreply.github.com
git config core.autocrlf false
git fetch historico-git.bundle main || exit /b 1
git update-ref refs/heads/main FETCH_HEAD
git symbolic-ref HEAD refs/heads/main
git reset
git remote remove origin 2>nul
git remote add origin https://github.com/PedroKeita/KeitaEnterprise.git
echo === estado ===
git status --short
git log --oneline
echo === enviando ===
git push -u origin main || exit /b 1
del historico-git.bundle
echo OK: projeto publicado em https://github.com/PedroKeita/KeitaEnterprise
exit /b 0
