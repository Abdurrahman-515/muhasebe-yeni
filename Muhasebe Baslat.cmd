@echo off
chcp 65001 >nul
title Muhasebe Sunucusu - kapatmayin
cd /d "%~dp0"
rem Ekranlar her acilista yeniden hazirlanir; program guncellendiginde eski ekranlar kalmaz.
echo Ekranlar hazirlaniyor...
call npm run build
set NODE_ENV=production
set OPEN_WINDOW=1
echo Program baslatiliyor. Bu pencere acik kaldigi surece program calisir.
node --import tsx server\index.ts
pause
