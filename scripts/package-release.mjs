import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = process.cwd();
const distDir = path.join(root, 'dist');
const stagingRoot = path.join(root, 'release-staging');
const pkgDir = path.join(stagingRoot, 'BG-Trainer-Offline');
const outDir = path.join(root, 'release-out');
const zipPath = path.join(outDir, 'BG-Trainer-Offline.zip');

if (!fs.existsSync(path.join(distDir, 'index.html'))) {
  console.error('Error: dist/index.html not found. Run "npm run build" first.');
  process.exit(1);
}

fs.rmSync(stagingRoot, { recursive: true, force: true });
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(pkgDir, { recursive: true });
fs.mkdirSync(outDir, { recursive: true });

fs.cpSync(distDir, pkgDir, {
  recursive: true,
  filter: (src) => path.basename(src) !== '启动游戏-Mac.command',
});

const winBat = `@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在启动《炉石传说：酒馆战棋个人训练器》离线版...
echo 无需安装 Node.js 或 Python，关闭此窗口即可停止服务。
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0serve-win.ps1"
if errorlevel 1 (
  echo.
  echo 启动失败，请尝试右键「以管理员身份运行」或检查端口是否被占用。
  pause
)
`;

const serveWinPs1 = `$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$ports = 4173..4183
$listener = $null
$boundPort = $null

foreach ($p in $ports) {
  $candidate = New-Object System.Net.HttpListener
  $candidate.Prefixes.Add("http://127.0.0.1:$p/")
  try {
    $candidate.Start()
    $listener = $candidate
    $boundPort = $p
    break
  } catch {
    $candidate.Close()
  }
}

if (-not $listener) {
  Write-Error "无法绑定本地端口 (4173-4183 均被占用)"
  exit 1
}

$mimeTypes = @{
  '.html' = 'text/html; charset=utf-8'
  '.htm'  = 'text/html; charset=utf-8'
  '.js'   = 'application/javascript; charset=utf-8'
  '.mjs'  = 'application/javascript; charset=utf-8'
  '.css'  = 'text/css; charset=utf-8'
  '.json' = 'application/json; charset=utf-8'
  '.svg'  = 'image/svg+xml'
  '.png'  = 'image/png'
  '.jpg'  = 'image/jpeg'
  '.jpeg' = 'image/jpeg'
  '.webp' = 'image/webp'
  '.gif'  = 'image/gif'
  '.ico'  = 'image/x-icon'
  '.mp3'  = 'audio/mpeg'
  '.wav'  = 'audio/wav'
  '.ogg'  = 'audio/ogg'
  '.woff2' = 'font/woff2'
}

$url = "http://127.0.0.1:$boundPort/"
Write-Host "游戏服务已启动: $url" -ForegroundColor Green
Write-Host "浏览器将自动打开；保持本窗口开启即可离线游玩，关闭本窗口停止服务。" -ForegroundColor Yellow
Start-Process $url | Out-Null

try {
  while ($listener.IsListening) {
    $ctx = $listener.GetContext()
    $req = $ctx.Request
    $res = $ctx.Response
    try {
      $relPath = [System.Uri]::UnescapeDataString($req.Url.AbsolutePath).TrimStart('/')
      if ([string]::IsNullOrEmpty($relPath)) { $relPath = 'index.html' }
      $relPath = $relPath -replace '/', [System.IO.Path]::DirectorySeparatorChar
      $fullPath = [System.IO.Path]::GetFullPath((Join-Path $root $relPath))
      $rootFull = [System.IO.Path]::GetFullPath($root)

      if (-not $fullPath.StartsWith($rootFull, [System.StringComparison]::OrdinalIgnoreCase)) {
        $res.StatusCode = 403
        $res.Close()
        continue
      }

      if (-not (Test-Path $fullPath -PathType Leaf)) {
        if (-not [System.IO.Path]::HasExtension($fullPath)) {
          $fullPath = Join-Path $rootFull 'index.html'
        } else {
          $res.StatusCode = 404
          $res.Close()
          continue
        }
      }

      $ext = [System.IO.Path]::GetExtension($fullPath).ToLowerInvariant()
      $res.ContentType = if ($mimeTypes.ContainsKey($ext)) { $mimeTypes[$ext] } else { 'application/octet-stream' }
      if ($relPath -match '^(art|sfx|assets)[\\/]') {
        $res.AddHeader('Cache-Control', 'public, max-age=31536000, immutable')
      } else {
        $res.AddHeader('Cache-Control', 'no-cache')
      }
      $bytes = [System.IO.File]::ReadAllBytes($fullPath)
      $res.ContentLength64 = $bytes.Length
      if ($req.HttpMethod -ne 'HEAD') {
        $res.OutputStream.Write($bytes, 0, $bytes.Length)
      }
      $res.Close()
    } catch {
      try { $res.StatusCode = 500; $res.Close() } catch {}
    }
  }
} finally {
  if ($listener.IsListening) { $listener.Stop() }
  $listener.Close()
}
`;

const macCmd = `#!/bin/bash
cd "$(dirname "$0")"
PORT=4173
while [ $PORT -le 4183 ]; do
  if ! lsof -i :$PORT >/dev/null 2>&1; then
    break
  fi
  PORT=$((PORT + 1))
done
URL="http://127.0.0.1:\${PORT}/"
echo "正在启动《酒馆战棋个人训练器》离线版 (\${URL})..."
echo "关闭此终端窗口即可停止游戏服务。"
(sleep 1 && open "\${URL}") &
python3 -m http.server \${PORT} --bind 127.0.0.1
`;

const usageTxt = `《炉石传说：酒馆战棋个人训练器》绿色离线版 使用说明
BG Trainer Portable Offline Edition — How to Play
====================================================

[中文说明]
1. Windows 玩家（免安装，无需 Node.js / Python）：
   - 将整个压缩包解压到一个文件夹（不要直接在压缩包内双击）。
   - 双击运行「启动游戏-Windows.bat」。
   - 浏览器会自动打开游戏页面；游玩期间保持黑框窗口开启，关闭窗口即停止服务。

2. macOS 玩家：
   - 解压压缩包后，双击运行「启动游戏-Mac.command」。
   - 若提示权限或安全性拦截，在终端执行：
     chmod +x 启动游戏-Mac.command
     或在「系统设置 -> 隐私与安全性」点击「仍要打开」。

3. 重要提示：
   - 请务必通过启动脚本运行，不要直接双击 index.html（浏览器会拦截 ES 模块与音效加载）。
   - 离线存档保存在当前浏览器 localStorage 中，更换浏览器或端口会使用独立存档。

[English Instructions]
1. Windows (Portable — No Node.js or Python required):
   - Extract the entire ZIP archive to a folder (do not run from inside the ZIP).
   - Double-click "启动游戏-Windows.bat".
   - Your default browser will open automatically. Keep the console window open while playing; close it to stop the local server.

2. macOS:
   - Extract the archive and double-click "启动游戏-Mac.command".
   - If blocked by permissions or Gatekeeper, run in Terminal:
     chmod +x 启动游戏-Mac.command
     or allow it via System Settings -> Privacy & Security -> Open Anyway.

3. Important Notes:
   - Always start the game with the launcher script; do not open index.html directly (browsers block ES modules and audio on file:// URLs).
   - Save data is stored in your browser's localStorage (separate per browser/port).

Project / Downloads:
  https://github.com/AOPA888/Battleground-trainer-
  https://aopa888.github.io/Battleground-trainer-/
`;

const readmeEnTxt = `Hearthstone: Battlegrounds Solo Trainer (BG Trainer)
Portable Offline Edition — How to Play
====================================================

1. Windows (No Node.js or Python required)
   - Extract the entire ZIP archive to a folder first.
   - Double-click "启动游戏-Windows.bat".
   - Your browser will open automatically. Keep the terminal window open while playing; close it to stop the server.

2. macOS
   - Extract the archive and double-click "启动游戏-Mac.command".
   - If blocked by permissions or Gatekeeper, run in Terminal:
     chmod +x 启动游戏-Mac.command
     or click "Open Anyway" in System Settings -> Privacy & Security.

3. Important Notes
   - Always launch via the script; do NOT double-click index.html directly.
   - Saves are stored in your browser's localStorage.

Latest Offline Download & Online Play:
  https://github.com/AOPA888/Battleground-trainer-
  https://aopa888.github.io/Battleground-trainer-/
`;

fs.writeFileSync(path.join(pkgDir, '启动游戏-Windows.bat'), winBat.replace(/\n/g, '\r\n'), 'utf8');
fs.writeFileSync(path.join(pkgDir, 'serve-win.ps1'), serveWinPs1.replace(/\n/g, '\r\n'), 'utf8');
fs.writeFileSync(path.join(pkgDir, '启动游戏-Mac.command'), macCmd, { encoding: 'utf8', mode: 0o755 });
fs.writeFileSync(path.join(pkgDir, '使用说明.txt'), usageTxt.replace(/\n/g, '\r\n'), 'utf8');
fs.writeFileSync(path.join(pkgDir, 'README.txt'), readmeEnTxt.replace(/\n/g, '\r\n'), 'utf8');

if (process.platform === 'win32') {
  execFileSync(
    'powershell',
    [
      '-NoProfile',
      '-Command',
      `Compress-Archive -Path '${pkgDir}' -DestinationPath '${zipPath}' -Force`,
    ],
    { stdio: 'inherit' },
  );
} else {
  execFileSync('zip', ['-r', '-q', zipPath, 'BG-Trainer-Offline'], {
    cwd: stagingRoot,
    stdio: 'inherit',
  });
}

const sizeMb = (fs.statSync(zipPath).size / 1024 / 1024).toFixed(2);
console.log(`Packaged ${zipPath} (${sizeMb} MB)`);
