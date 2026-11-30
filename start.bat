@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ReadScope - http://127.0.0.1:8765
python server.py
pause
