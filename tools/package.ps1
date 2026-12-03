# 打包 TesLaTex（原名 PhiTeX Desk）为免安装的独立目录 + zip。
#   pwsh tools\package.ps1                 # 用已有的捆绑树（%TEMP%\phitex-bundle）
#   pwsh tools\package.ps1 -BuildTree      # 先从本机 TeX Live 重新提取一份捆绑树
#   pwsh tools\package.ps1 -Zip            # 最后再压成 zip
param(
  [switch]$BuildTree,
  [switch]$Zip,
  [string]$TeXLive = "D:\software\texlive\2025",
  [string]$Node = "C:\Users\xxool\AppData\Local\Doubao\User Data\sandbox_runtime\bases\fa694f517e5995233c80a9a8db5212c2\node\node.exe",
  [string]$Nsh = "C:\Users\xxool\AppData\Local\nsh\bin\nsh.exe"
)
$ErrorActionPreference = "Stop"
$app = Split-Path -Parent $PSScriptRoot
$bundle = Join-Path $env:TEMP "phitex-bundle"
$out = Join-Path $app ".nsh\out"
$name = "TesLaTex"

if ($BuildTree) {
  if (Test-Path $bundle) { Remove-Item -Recurse -Force $bundle }
  & $Node --experimental-strip-types (Join-Path $PSScriptRoot "bundle-texmf.mjs") $TeXLive (Join-Path $bundle "texmf-dist")
}

# 阶段 3 起引擎在应用进程内（Rust crate 链接 phitex-cli/phitex-live），不再需要 phitex.exe；
# 只要 texmf 树：应用用 TEXMFCNF / TEXMF* 环境变量把它指给 kpathsea。
foreach ($required in @("texmf-dist\web2c\texmf.cnf", "texmf-var")) {
  if (-not (Test-Path (Join-Path $bundle $required))) { throw "捆绑树缺少 $required（先运行 -BuildTree）" }
}

Push-Location $app
try {
  & $Nsh package App.tsx --target windows | Select-Object -Last 8
} finally { Pop-Location }

$target = Join-Path $out $name
$tree = Join-Path $target "phitex"
if (Test-Path $tree) { Remove-Item -Recurse -Force $tree }
New-Item -ItemType Directory -Path $tree | Out-Null
Copy-Item -Recurse -Force (Join-Path $bundle "texmf-dist") $tree
Copy-Item -Recurse -Force (Join-Path $bundle "texmf-var") $tree

# 语言服务器 texlab（补全/跳转/hover）：vendor\texlab\texlab.exe → <out>\bin\texlab.exe（应用按这个位置找）
$texlab = Join-Path $app "vendor\texlab\texlab.exe"
if (-not (Test-Path $texlab)) { throw "缺少 $texlab（从 https://github.com/latex-lsp/texlab/releases 下载 x86_64-windows.zip 解压到 vendor\texlab）" }
New-Item -ItemType Directory -Force -Path (Join-Path $target "bin") | Out-Null
Copy-Item -Force $texlab (Join-Path $target "bin\texlab.exe")

$size = [math]::Round(((Get-ChildItem -Recurse $target | Measure-Object Length -Sum).Sum / 1MB), 1)
Write-Output "打包目录：$target（$size MB）"
# nsh package 自己压的 zip 不含引擎和树，删掉以免误发。
Remove-Item -Force (Join-Path $out "$name.zip") -ErrorAction SilentlyContinue

if ($Zip) {
  $zipPath = Join-Path $out "$name-$((Get-Date).ToString('yyyyMMdd')).zip"
  if (Test-Path $zipPath) { Remove-Item -Force $zipPath }
  Compress-Archive -Path $target -DestinationPath $zipPath -CompressionLevel Optimal
  $zipSize = [math]::Round((Get-Item $zipPath).Length / 1MB, 1)
  Write-Output "压缩包：$zipPath（$zipSize MB）"
}
