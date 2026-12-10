@echo off
setlocal
if exist "%~dp0SIMULA-GO_2-2-5_Instalar_Windows_x64.exe" (
  start "" "%~dp0SIMULA-GO_2-2-5_Instalar_Windows_x64.exe"
  exit /b %ERRORLEVEL%
)
echo Falta SIMULA-GO_2-2-5_Instalar_Windows_x64.exe. Extrae todos los archivos del ZIP de la aplicacion.
pause
exit /b 1
