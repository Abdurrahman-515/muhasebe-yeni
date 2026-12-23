@echo off
chcp 65001 >nul
title Muhasebe Sunucusu - kapatmayin
cd /d "%~dp0"
if not exist "dist\web\index.html" (
  echo Ekranlar hazirlaniyor, ilk seferde biraz surebilir...
  call npm run build
)
set NODE_ENV=production
set OPEN_WINDOW=1
echo Program baslatiliyor. Bu pencere acik kaldigi surece program calisir.
node --import tsx server\index.ts
pause
