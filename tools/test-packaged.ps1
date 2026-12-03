# 用“干净环境”启动打包产物：PATH 只留系统目录（没有 TeX Live、没有 phitex），缓存目录全新。
#   pwsh tools\test-packaged.ps1 [-Seconds 45]
param([int]$Seconds = 45)
$app = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $app ".nsh\out\TesLaTex\TesLaTex.exe"
$data = Join-Path $env:APPDATA "com.example.phitex-desk"
$log = Join-Path $data "logs\app.log"
Get-Process -Name "TesLaTex" -ErrorAction SilentlyContinue | Stop-Process -Force
$cache = Join-Path $env:TEMP "phitex-clean-cache"
if (Test-Path $cache) { Remove-Item -Recurse -Force $cache }
Remove-Item -Force (Join-Path $data ".phitex-desk-engine.json") -ErrorAction SilentlyContinue
Clear-Content $log -ErrorAction SilentlyContinue
$env:Path = "C:\Windows\System32;C:\Windows"
$env:PHITEX_CACHE_DIR = $cache
Start-Process -FilePath $exe -WorkingDirectory (Split-Path $exe)
Start-Sleep $Seconds
"---- app.log"; Get-Content $log -Tail 30
"---- engine"; Get-Content (Join-Path $data ".phitex-desk-engine.json") -ErrorAction SilentlyContinue
"---- 应用进程（引擎在进程内，不再有 phitex.exe）"
Get-CimInstance Win32_Process -Filter "Name='TesLaTex.exe'" | Select-Object ProcessId,ExecutablePath | Format-List
"---- 缓存目录（PHITEX_CACHE_DIR 现在对进程内引擎直接生效）"
if (Test-Path $cache) { Get-ChildItem -Recurse $cache | Measure-Object Length -Sum | Select-Object Count,@{n="MB";e={[math]::Round($_.Sum/1MB,1)}} }
