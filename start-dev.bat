@echo off
rem Starts the Interactive Tutor dev servers (API on :8787, web app on :5173).
cd /d "%~dp0"

if not exist ".env" (
  echo [start-dev] No .env file found. Copy .env.example to .env and set GEMINI_API_KEY first.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [start-dev] Installing dependencies...
  call npm install || (pause & exit /b 1)
)

start "" http://localhost:5173
call npm run dev
pause
