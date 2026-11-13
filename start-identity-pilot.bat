@echo off
setlocal
cd /d "%~dp0"
docker info >nul 2>&1
if errorlevel 1 (
  echo Hay mo Docker Desktop va cho Docker san sang, sau do chay lai file nay.
  pause
  exit /b 1
)
if exist ".venv\Scripts\python.exe" (
  ".venv\Scripts\python.exe" scripts\identity_pilot.py start
) else (
  python scripts\identity_pilot.py start
)
if errorlevel 1 pause
endlocal
