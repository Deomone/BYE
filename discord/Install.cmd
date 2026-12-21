@echo off
setlocal
set "mode=--install"
if /i "%~1"=="remove" set "mode=--remove"
set "compiler=%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if not exist "%compiler%" set "compiler=%SystemRoot%\Microsoft.NET\Framework\v4.0.30319\csc.exe"
set "build=%TEMP%\bye-setup-%RANDOM%-%RANDOM%.exe"
"%compiler%" /nologo /target:exe /optimize+ /r:System.Web.Extensions.dll /out:"%build%" "%~dp0Bridge.cs"
if errorlevel 1 goto done
"%build%" %mode%
del "%build%"
:done
pause
