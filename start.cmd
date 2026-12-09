@echo off
rem Double-click this file to run LiftScroller on your computer.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0serve.ps1"
if errorlevel 1 pause
