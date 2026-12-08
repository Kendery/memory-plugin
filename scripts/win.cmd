@echo off
rem dsh-memory dev entry: forward arguments to win.ps1 (bypass execution policy).
rem usage: scripts\win.cmd test | doctor | pack | install
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0win.ps1" %*
exit /b %ERRORLEVEL%
