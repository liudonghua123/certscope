@echo off
setlocal
set ROOT=%~dp0

echo [CertScope] starting backend  http://127.0.0.1:8000 ...
start "CertScope backend" cmd /k "cd /d %ROOT%backend && python -m uvicorn app.main:app --host 127.0.0.1 --port 8000"

echo [CertScope] starting frontend http://127.0.0.1:5173 ...
start "CertScope frontend" cmd /k "cd /d %ROOT%frontend && npm run dev"

echo Open http://127.0.0.1:5173 in your browser.
endlocal
