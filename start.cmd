@echo off
rem Запуск Pulse без npm и без обхода политики PowerShell.
cd /d "%~dp0"
start "" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0."