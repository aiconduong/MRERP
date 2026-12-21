@echo off
cd /d "%~dp0..\.."
start "" cmd /c "timeout /t 4 >nul & start http://127.0.0.1:4321"
call node_modules\.bin\tsx services\stock-tool\src\trial.ts
pause
