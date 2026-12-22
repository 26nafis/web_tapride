@echo off
title TapRide UMY Launcher
echo Menjalankan TapRide UMY (Backend :4000 + Frontend :3000)...
start "TapRide Backend (4000)" cmd /k "cd /d ""%~dp0backend"" && npm start"
timeout /t 2 /nobreak >nul
start "TapRide Frontend (3000)" cmd /k "cd /d ""%~dp0frontend"" && npm start"
timeout /t 2 /nobreak >nul
start http://localhost:3000/login
