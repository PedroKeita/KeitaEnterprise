@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Conectar o Claude Pro ao Escritório IA
echo.
echo  Este script instala o Claude Code e conecta ao seu plano Claude Pro.
echo.
where claude >nul 2>nul
if errorlevel 1 (
  echo  [1/2] Instalando o Claude Code...
  call npm install -g @anthropic-ai/claude-code
  if errorlevel 1 goto erro
) else (
  echo  [1/2] Claude Code já instalado.
)
echo.
echo  [2/2] Agora faça o login com a sua conta do Claude (a mesma do plano Pro).
echo        - Quando perguntar o método, escolha a conta Claude (assinatura), NÃO a API.
echo        - O navegador vai abrir para você entrar. Depois volte aqui.
echo        - Quando aparecer a tela do Claude Code, digite /exit e aperte Enter.
echo.
pause
call claude
echo.
echo  Reiniciando o escritório para reconhecer o Claude...
call "%~dp0reiniciar.bat"
echo.
echo  Pronto! No escritório, clique num funcionário, depois em ✏️ e escolha
echo  "Claude Pro" em Cérebro. A Diretoria em "Automático" já passa a usar o Claude.
echo.
pause
exit /b 0

:erro
echo.
echo  Algo deu errado. Veja a mensagem acima.
pause
exit /b 1
