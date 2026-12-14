$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$BackendDir = Join-Path $Root "backend"
$FrontendDir = Join-Path $Root "frontend"
$VenvPython = Join-Path $BackendDir ".venv\Scripts\python.exe"

if (-not (Test-Path $VenvPython)) {
    Write-Host "找不到虛擬環境 $VenvPython，請先確認 backend\.venv 已建立。" -ForegroundColor Red
    exit 1
}

Write-Host "=== 啟動 YoloDashboard v0.1.0 ===" -ForegroundColor Cyan
Write-Host "後端 FastAPI: http://127.0.0.1:8000" -ForegroundColor Green

if (Test-Path (Join-Path $FrontendDir "dist\index.html")) {
    Write-Host "偵測到已編譯前端 (frontend/dist)，直接由 FastAPI 提供完整網頁介面：http://127.0.0.1:8000" -ForegroundColor Yellow
} else {
    Write-Host "未偵測到 frontend/dist，請另外於 frontend 目錄執行 npm run dev。" -ForegroundColor Yellow
}

Set-Location $BackendDir
& $VenvPython -m uvicorn app.main:app --host 127.0.0.1 --port 8000
