# 依赖更新/重装一条龙：安装 -> 修复 Electron 二进制 -> 验证 -> (可选)启动
# 用法（在项目根目录，Windows PowerShell）：
#   powershell -ExecutionPolicy Bypass -File ./scripts/update-deps.ps1
#   powershell -ExecutionPolicy Bypass -File ./scripts/update-deps.ps1 -RunDev

param(
  [switch]$RunDev
)

$ErrorActionPreference = 'Stop'

# 1. 二进制镜像：npm 11 不会自动转发 .npmrc 里下划线写法的配置，必须在脚本里显式设置
$env:ELECTRON_MIRROR = 'https://npmmirror.com/mirrors/electron/'
$env:ELECTRON_BUILDER_BINARIES_MIRROR = 'https://npmmirror.com/mirrors/electron-builder-binaries/'

function Assert-InRoot {
  if (-not (Test-Path 'package.json')) {
    throw '请在项目根目录（含 package.json 的目录）运行此脚本'
  }
}

function Install-Dependencies {
  Write-Host "`n[1/4] npm install ..." -ForegroundColor Cyan
  npm install
  if ($LASTEXITCODE -ne 0) { throw 'npm install 失败' }
}

function Repair-ElectronBinary {
  Write-Host "`n[2/4] 检查 Electron 二进制 ..." -ForegroundColor Cyan
  $exe = 'node_modules/electron/dist/electron.exe'
  $pathFile = 'node_modules/electron/path.txt'
  if ((Test-Path $exe) -and (Test-Path $pathFile)) {
    Write-Host '已存在，跳过' -ForegroundColor Green
    return
  }
  # 出现 "Error: Electron uninstall" 就是这里缺了，重跑 electron 自带安装脚本
  Write-Host '缺失，重新下载 electron 二进制 ...' -ForegroundColor Yellow
  node node_modules/electron/install.js
  if ($LASTEXITCODE -ne 0) { throw 'electron 二进制下载失败，检查网络/镜像' }
  if (-not (Test-Path $exe)) { throw 'electron.exe 仍未生成' }
  Write-Host '修复完成' -ForegroundColor Green
}

function Invoke-Verify {
  Write-Host "`n[3/4] 验证：typecheck -> lint -> build ..." -ForegroundColor Cyan
  npm run typecheck
  if ($LASTEXITCODE -ne 0) { throw 'typecheck 失败' }
  npm run lint
  if ($LASTEXITCODE -ne 0) { throw 'lint 失败' }
  npx electron-vite build
  if ($LASTEXITCODE -ne 0) { throw 'electron-vite build 失败' }
  Write-Host '全部验证通过' -ForegroundColor Green
}

function Start-Dev {
  Write-Host "`n[4/4] 启动开发环境 ..." -ForegroundColor Cyan
  npm run dev
}

Assert-InRoot
Install-Dependencies
Repair-ElectronBinary
Invoke-Verify
if ($RunDev) { Start-Dev }
