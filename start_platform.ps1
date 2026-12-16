$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$BackendDir = Join-Path $Root "backend"
$FrontendDir = Join-Path $Root "frontend"
$VenvDir = Join-Path $BackendDir ".venv"
$VenvPython = Join-Path $VenvDir "Scripts\python.exe"

if (-not (Test-Path $VenvPython)) {
    Write-Host "未偵測到虛擬環境，正在建立 $VenvDir ..." -ForegroundColor Yellow
    python -m venv $VenvDir
    if (-not (Test-Path $VenvPython)) {
        Write-Host "建立虛擬環境失敗，請先確認系統已安裝 Python 3.10+。" -ForegroundColor Red
        exit 1
    }
    Write-Host "正在安裝後端依賴套件 (requirements.txt) ..." -ForegroundColor Cyan
    & $VenvPython -m pip install --upgrade pip
    & $VenvPython -m pip install -r (Join-Path $BackendDir "requirements.txt")
}

if (-not (Test-Path (Join-Path $FrontendDir "dist\index.html"))) {
    if (Get-Command npm -ErrorAction SilentlyContinue) {
        Write-Host "未偵測到 frontend/dist，正在安裝並建置前端..." -ForegroundColor Cyan
        Push-Location $FrontendDir
        try {
            npm install
            npm run build
        } finally {
            Pop-Location
        }
    } else {
        Write-Host "警告：未偵測到 frontend/dist 且找不到 npm，將僅啟動後端 API。" -ForegroundColor Yellow
    }
}

Write-Host "=== 啟動 YoloDashboard ===" -ForegroundColor Cyan
Write-Host "本機存取網址: http://127.0.0.1:8000" -ForegroundColor Green

Set-Location $BackendDir
& $VenvPython -m uvicorn app.main:app --host 127.0.0.1 --port 8000
