@echo off
rem Launch Pulse from the tools folder.
cd /d "%~dp0.."
start "" "%~dp0..\node_modules\electron\dist\electron.exe" "%~dp0.."
