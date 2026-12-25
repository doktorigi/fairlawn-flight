@echo off
title Fair Lawn Flight
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is needed to run this. Install it from https://nodejs.org and try again.
  pause
  exit /b 1
)
node serve.mjs
if errorlevel 1 pause
