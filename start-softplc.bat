@echo off
setlocal
set "SOFTPLC_APP_ROOT=%~dp0"
if defined SOFTPLC_NODE_BINARY (
  "%SOFTPLC_NODE_BINARY%" "%~dp0launcher.js" %*
) else if exist "%~dp0runtime\node.exe" (
  "%~dp0runtime\node.exe" "%~dp0launcher.js" %*
) else (
  node "%~dp0launcher.js" %*
)
endlocal
