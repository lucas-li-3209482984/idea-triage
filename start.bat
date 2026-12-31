@echo off
title Idea Atlas ^& Roadmap Forge
cd /d "%~dp0"
echo Starting Idea Atlas ^& Roadmap Forge at http://127.0.0.1:8762 ...
start "" "http://127.0.0.1:8762"
python server.py
pause
