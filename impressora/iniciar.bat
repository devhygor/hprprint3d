@echo off
chcp 65001 >nul
title Impressora HPR Print 3D
cd /d "%~dp0"
set PY=py -3
py -3 --version >nul 2>&1 || set PY=python
%PY% --version >nul 2>&1 || (echo Instale o Python em https://www.python.org/downloads/ e abra este arquivo de novo. & pause & exit /b 1)
%PY% -c "import paho.mqtt.client" >nul 2>&1 || %PY% -m pip install --user "paho-mqtt>=2,<3"
%PY% agente.py %*
pause
