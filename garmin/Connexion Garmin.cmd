@echo off
chcp 65001 >nul
title Connexion Garmin - Coach Tri
cd /d "%~dp0"
echo Preparation de l'outil Garmin (une seule fois, quelques secondes)...
python -m pip install --user --quiet --disable-pip-version-check garminconnect==0.3.21
if errorlevel 1 (
  echo.
  echo Impossible d'installer l'outil Garmin. Verifiez votre connexion internet.
  pause
  exit /b 1
)
echo.
python garmin_sync.py login
echo.
pause
