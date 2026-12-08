@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 goto missing_node
where npm >nul 2>nul
if errorlevel 1 goto missing_node

node -e "const [major, minor] = process.versions.node.split('.').map(Number); process.exit(major > 22 || major === 22 && minor >= 11 ? 0 : 1)"
if errorlevel 1 (
  echo Node.js 22.11 or newer is required. 1>&2
  exit /b 1
)

call npm ci --omit=dev
if errorlevel 1 exit /b 1
echo Installation complete. Run npm start and open http://127.0.0.1:4173
exit /b 0

:missing_node
echo Install Node.js 22.11 or newer with npm. 1>&2
exit /b 1
