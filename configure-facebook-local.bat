@echo off
cd /d "%~dp0"
echo Nhap Access Token tu Meta Graph API Explorer. Khong phai mat khau Facebook.
echo Ma nhap se duoc an, khong gui vao chat.
python scripts\facebook_secret.py
pause
