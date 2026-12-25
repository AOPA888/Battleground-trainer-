import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, execSync } from 'node:child_process';

const root = process.cwd();
const distDir = path.join(root, 'dist');
const stagingRoot = path.join(root, 'release-staging');
const pkgDir = path.join(stagingRoot, 'BG-Trainer-Offline');
const outDir = path.join(root, 'release-out');
const zipPath = path.join(outDir, 'BG-Trainer-Offline.zip');
const versionOutPath = path.join(outDir, 'version.json');

const DOWNLOAD_URL =
  'https://github.com/AOPA888/Battleground-trainer-/releases/download/latest/BG-Trainer-Offline.zip';
const VERSION_URL =
  'https://github.com/AOPA888/Battleground-trainer-/releases/download/latest/version.json';

if (!fs.existsSync(path.join(distDir, 'index.html'))) {
  console.error('Error: dist/index.html not found. Run "npm run build" first.');
  process.exit(1);
}

function readGit(cmd, fallback) {
  try {
    return execSync(cmd, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] })
      .toString('utf8')
      .trim() || fallback;
  } catch {
    return fallback;
  }
}

const commit = (process.env.GITHUB_SHA || readGit('git rev-parse HEAD', 'local')).trim();
const shortCommit = commit.slice(0, 7);
const message = readGit('git log -1 --pretty=%s', '');
const versionInfo = {
  commit,
  shortCommit,
  builtAt: new Date().toISOString(),
  message,
  downloadUrl: DOWNLOAD_URL,
  versionUrl: VERSION_URL,
};

fs.rmSync(stagingRoot, { recursive: true, force: true });
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(pkgDir, { recursive: true });
fs.mkdirSync(outDir, { recursive: true });

fs.cpSync(distDir, pkgDir, {
  recursive: true,
  filter: (src) => path.basename(src) !== '启动游戏-Mac.command',
});

const versionJsonStr = JSON.stringify(versionInfo, null, 2);
fs.writeFileSync(path.join(pkgDir, 'version.json'), versionJsonStr, 'utf8');
fs.writeFileSync(versionOutPath, versionJsonStr, 'utf8');

const winBat = `@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在启动《炉石传说：酒馆战棋个人训练器》离线版...
echo 无需安装 Node.js 或 Python，关闭此窗口即可停止服务。
echo 如需检查更新：可在游戏首页操作，或双击「检查更新-Windows.bat」。
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0serve-win.ps1" -Mode Serve
if errorlevel 1 (
  echo.
  echo 启动失败，请尝试右键「以管理员身份运行」或检查端口是否被占用。
  pause
)
`;

const winCheckBat = `@echo off
chcp 65001 >nul
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0serve-win.ps1" -Mode CheckInteractive
echo.
pause
`;

const serveWinPs1 = `param(
  [ValidateSet('Serve', 'CheckInteractive')]
  [string]$Mode = 'Serve'
)

$ErrorActionPreference = 'Stop'
try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 -bor [Net.ServicePointManager]::SecurityProtocol
} catch {}
Add-Type -AssemblyName System.IO.Compression.FileSystem

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$rootFull = [System.IO.Path]::GetFullPath($root)
$configPath = Join-Path $rootFull 'updater-config.json'
$versionPath = Join-Path $rootFull 'version.json'
$defaultVersionUrl = '${VERSION_URL}'
$defaultDownloadUrl = '${DOWNLOAD_URL}'

function Get-LocalVersion {
  if (Test-Path $versionPath -PathType Leaf) {
    try {
      return (Get-Content -Raw -Encoding UTF8 $versionPath | ConvertFrom-Json)
    } catch {}
  }
  return [pscustomobject]@{
    commit = 'local'
    shortCommit = 'local'
    builtAt = ''
    message = ''
    versionUrl = $defaultVersionUrl
    downloadUrl = $defaultDownloadUrl
  }
}

function Get-UpdaterConfig {
  if (Test-Path $configPath -PathType Leaf) {
    try {
      $cfg = Get-Content -Raw -Encoding UTF8 $configPath | ConvertFrom-Json
      if ($null -ne $cfg) {
        return [pscustomobject]@{ autoUpdate = [bool]$cfg.autoUpdate }
      }
    } catch {}
  }
  return [pscustomobject]@{ autoUpdate = $false }
}

function Save-UpdaterConfig([bool]$AutoUpdate) {
  $json = (@{ autoUpdate = $AutoUpdate } | ConvertTo-Json -Compress)
  [System.IO.File]::WriteAllText($configPath, $json, [System.Text.UTF8Encoding]::new($false))
}

function Get-RemoteVersion([int]$TimeoutSec = 3) {
  $local = Get-LocalVersion
  $url = if ($local.versionUrl) { [string]$local.versionUrl } else { $defaultVersionUrl }
  $ts = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
  $fullUrl = "$url?t=$ts"
  try {
    $req = [System.Net.HttpWebRequest]::Create($fullUrl)
    $req.Method = 'GET'
    $req.Timeout = $TimeoutSec * 1000
    $req.ReadWriteTimeout = $TimeoutSec * 1000
    $req.AllowAutoRedirect = $true
    $req.UserAgent = 'BG-Trainer-Updater/1.0'
    $resp = $req.GetResponse()
    try {
      $reader = New-Object System.IO.StreamReader($resp.GetResponseStream(), [System.Text.Encoding]::UTF8)
      $body = $reader.ReadToEnd()
      $reader.Close()
      if ([string]::IsNullOrWhiteSpace($body)) { return $null }
      return ($body | ConvertFrom-Json)
    } finally {
      $resp.Close()
    }
  } catch {
    return $null
  }
}

function Test-HasUpdate($local, $remote) {
  if ($null -eq $remote -or [string]::IsNullOrWhiteSpace([string]$remote.commit)) { return $false }
  if ($null -eq $local -or [string]::IsNullOrWhiteSpace([string]$local.commit)) { return $true }
  return ([string]$remote.commit) -ne ([string]$local.commit)
}

function Invoke-SelfUpdate($remoteObj) {
  $local = Get-LocalVersion
  $dlUrl = if ($remoteObj -and $remoteObj.downloadUrl) { [string]$remoteObj.downloadUrl } elseif ($local.downloadUrl) { [string]$local.downloadUrl } else { $defaultDownloadUrl }
  $ts = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
  $tmpZip = Join-Path $env:TEMP ("bg-trainer-upd-$PID-$ts.zip")
  $tmpDir = Join-Path $env:TEMP ("bg-trainer-upd-$PID-$ts")
  try {
    $wc = New-Object System.Net.WebClient
    $wc.Headers.Add('User-Agent', 'BG-Trainer-Updater/1.0')
    $wc.DownloadFile("$dlUrl?t=$ts", $tmpZip)
    $wc.Dispose()

    [System.IO.Compression.ZipFile]::ExtractToDirectory($tmpZip, $tmpDir)

    $nested = Join-Path $tmpDir 'BG-Trainer-Offline'
    $srcDir = if (Test-Path (Join-Path $nested 'index.html') -PathType Leaf) { $nested } else { $tmpDir }
    if (-not (Test-Path (Join-Path $srcDir 'index.html') -PathType Leaf) -or -not (Test-Path (Join-Path $srcDir 'version.json') -PathType Leaf)) {
      throw '下载的更新包校验失败（缺少 index.html 或 version.json）'
    }

    $srcFull = [System.IO.Path]::GetFullPath($srcDir)
    Get-ChildItem -Path $srcFull -Recurse -File | ForEach-Object {
      $rel = $_.FullName.Substring($srcFull.Length).TrimStart('\\', '/')
      if ($rel -ieq 'updater-config.json') { return }
      $dest = Join-Path $rootFull $rel
      $destDir = Split-Path -Parent $dest
      if (-not (Test-Path $destDir)) { New-Item -ItemType Directory -Path $destDir -Force | Out-Null }
      Copy-Item -LiteralPath $_.FullName -Destination $dest -Force
    }
    return (Get-LocalVersion)
  } finally {
    if (Test-Path $tmpZip) { Remove-Item -LiteralPath $tmpZip -Force -ErrorAction SilentlyContinue }
    if (Test-Path $tmpDir) { Remove-Item -LiteralPath $tmpDir -Recurse -Force -ErrorAction SilentlyContinue }
  }
}

function Send-Json($res, $obj, [int]$StatusCode = 200) {
  $res.StatusCode = $StatusCode
  $res.ContentType = 'application/json; charset=utf-8'
  $res.AddHeader('Cache-Control', 'no-store')
  $json = ($obj | ConvertTo-Json -Depth 6 -Compress)
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
  $res.ContentLength64 = $bytes.Length
  $res.OutputStream.Write($bytes, 0, $bytes.Length)
  $res.Close()
}

if ($Mode -eq 'CheckInteractive') {
  $local = Get-LocalVersion
  Write-Host "当前本地版本: $($local.shortCommit) ($($local.builtAt))" -ForegroundColor Cyan
  Write-Host "正在检查 GitHub 最新版本..." -ForegroundColor Yellow
  $remote = Get-RemoteVersion 6
  if ($null -eq $remote) {
    Write-Host "无法连接到 GitHub（可能处于离线状态或网络超时）。" -ForegroundColor Red
    exit 0
  }
  Write-Host "最新在线版本: $($remote.shortCommit) ($($remote.builtAt))" -ForegroundColor Cyan
  if (-not (Test-HasUpdate $local $remote)) {
    Write-Host "当前已是最新版本，无需更新！" -ForegroundColor Green
    exit 0
  }
  if ($remote.message) {
    Write-Host "更新内容: $($remote.message)" -ForegroundColor White
  }
  $ans = Read-Host "发现新版本，是否立即下载并更新（自动保留浏览器存档）？(Y/N)"
  if ($ans -match '^[Yy]') {
    Write-Host "正在下载并校验更新包，请稍候..." -ForegroundColor Yellow
    try {
      $updated = Invoke-SelfUpdate $remote
      Write-Host "更新成功！当前版本: $($updated.shortCommit)。重新启动游戏即可生效。" -ForegroundColor Green
    } catch {
      Write-Host "更新失败: $($_.Exception.Message)" -ForegroundColor Red
      exit 1
    }
  } else {
    Write-Host "已跳过更新。" -ForegroundColor Gray
  }
  exit 0
}

# Startup auto-update check (only if enabled by user; 3s fast timeout)
$cfgInit = Get-UpdaterConfig
if ($cfgInit.autoUpdate) {
  $localInit = Get-LocalVersion
  Write-Host "已开启启动时自动更新，正在检查新版本（最多等待 3 秒）..." -ForegroundColor Cyan
  $remoteInit = Get-RemoteVersion 3
  if (Test-HasUpdate $localInit $remoteInit) {
    Write-Host "发现新版本 ($($remoteInit.shortCommit))，正在自动下载并更新..." -ForegroundColor Yellow
    try {
      $newLocal = Invoke-SelfUpdate $remoteInit
      Write-Host "自动更新成功！当前版本: $($newLocal.shortCommit)" -ForegroundColor Green
    } catch {
      Write-Host "自动更新失败，继续启动现有本地版本: $($_.Exception.Message)" -ForegroundColor Red
    }
  } elseif ($null -eq $remoteInit) {
    Write-Host "未检测到网络或连接超时，直接进入离线版。" -ForegroundColor Gray
  } else {
    Write-Host "当前已是最新版本 ($($localInit.shortCommit))。" -ForegroundColor Green
  }
}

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
      $absPath = [System.Uri]::UnescapeDataString($req.Url.AbsolutePath)

      if ($absPath -eq '/__local_updater/status' -and $req.HttpMethod -eq 'GET') {
        $local = Get-LocalVersion
        $cfg = Get-UpdaterConfig
        $doCheck = ($req.Url.Query -match 'check=1')
        $remote = $null
        $offline = $false
        $hasUpdate = $false
        if ($doCheck) {
          $remote = Get-RemoteVersion 4
          if ($null -eq $remote) {
            $offline = $true
          } else {
            $hasUpdate = Test-HasUpdate $local $remote
          }
        }
        Send-Json $res @{
          supported = $true
          platform = 'windows'
          autoUpdate = [bool]$cfg.autoUpdate
          local = $local
          remote = $remote
          hasUpdate = $hasUpdate
          offline = $offline
        }
        continue
      }

      if ($absPath -eq '/__local_updater/config' -and $req.HttpMethod -eq 'POST') {
        $reader = New-Object System.IO.StreamReader($req.InputStream, [System.Text.Encoding]::UTF8)
        $body = $reader.ReadToEnd()
        $reader.Close()
        $parsed = $body | ConvertFrom-Json
        $nextVal = [bool]$parsed.autoUpdate
        Save-UpdaterConfig $nextVal
        Send-Json $res @{ ok = $true; autoUpdate = $nextVal }
        continue
      }

      if ($absPath -eq '/__local_updater/update' -and $req.HttpMethod -eq 'POST') {
        try {
          $remote = Get-RemoteVersion 6
          if ($null -eq $remote) {
            Send-Json $res @{ ok = $false; error = '无法连接到 GitHub，请检查网络' } 502
            continue
          }
          $updated = Invoke-SelfUpdate $remote
          Send-Json $res @{ ok = $true; local = $updated }
        } catch {
          Send-Json $res @{ ok = $false; error = $_.Exception.Message } 500
        }
        continue
      }

      $relPath = $absPath.TrimStart('/')
      if ([string]::IsNullOrEmpty($relPath)) { $relPath = 'index.html' }
      $relPath = $relPath -replace '/', [System.IO.Path]::DirectorySeparatorChar
      $fullPath = [System.IO.Path]::GetFullPath((Join-Path $rootFull $relPath))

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

const macServePy = `#!/usr/bin/env python3
import http.server
import json
import mimetypes
import os
import shutil
import socketserver
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
import urllib.request
import zipfile

ROOT = os.path.dirname(os.path.abspath(__file__))
CONFIG_PATH = os.path.join(ROOT, "updater-config.json")
VERSION_PATH = os.path.join(ROOT, "version.json")
DEFAULT_VERSION_URL = "${VERSION_URL}"
DEFAULT_DOWNLOAD_URL = "${DOWNLOAD_URL}"

mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("application/javascript", ".mjs")
mimetypes.add_type("audio/mpeg", ".mp3")
mimetypes.add_type("image/svg+xml", ".svg")


def get_local_version():
    if os.path.isfile(VERSION_PATH):
        try:
            with open(VERSION_PATH, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            pass
    return {
        "commit": "local",
        "shortCommit": "local",
        "builtAt": "",
        "message": "",
        "versionUrl": DEFAULT_VERSION_URL,
        "downloadUrl": DEFAULT_DOWNLOAD_URL,
    }


def get_config():
    if os.path.isfile(CONFIG_PATH):
        try:
            with open(CONFIG_PATH, "r", encoding="utf-8") as f:
                data = json.load(f)
                return {"autoUpdate": bool(data.get("autoUpdate", False))}
        except Exception:
            pass
    return {"autoUpdate": False}


def save_config(auto_update):
    with open(CONFIG_PATH, "w", encoding="utf-8") as f:
        json.dump({"autoUpdate": bool(auto_update)}, f)


def get_remote_version(timeout=3):
    local = get_local_version()
    url = local.get("versionUrl") or DEFAULT_VERSION_URL
    full_url = f"{url}?t={int(time.time())}"
    try:
        req = urllib.request.Request(full_url, headers={"User-Agent": "BG-Trainer-Updater/1.0"})
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except Exception:
        return None


def has_update(local, remote):
    if not remote or not remote.get("commit"):
        return False
    if not local or not local.get("commit"):
        return True
    return str(remote["commit"]) != str(local["commit"])


def perform_update(remote):
    local = get_local_version()
    dl_url = (remote or {}).get("downloadUrl") or local.get("downloadUrl") or DEFAULT_DOWNLOAD_URL
    full_url = f"{dl_url}?t={int(time.time())}"
    tmp_dir = tempfile.mkdtemp(prefix="bg-trainer-upd-")
    tmp_zip = os.path.join(tmp_dir, "update.zip")
    ext_dir = os.path.join(tmp_dir, "ext")
    try:
        req = urllib.request.Request(full_url, headers={"User-Agent": "BG-Trainer-Updater/1.0"})
        with urllib.request.urlopen(req, timeout=60) as resp, open(tmp_zip, "wb") as out:
            shutil.copyfileobj(resp, out)
        with zipfile.ZipFile(tmp_zip, "r") as zf:
            zf.extractall(ext_dir)
        nested = os.path.join(ext_dir, "BG-Trainer-Offline")
        src_dir = nested if os.path.isfile(os.path.join(nested, "index.html")) else ext_dir
        if not os.path.isfile(os.path.join(src_dir, "index.html")) or not os.path.isfile(os.path.join(src_dir, "version.json")):
            raise RuntimeError("Invalid update package (missing index.html or version.json)")
        for dirpath, _, filenames in os.walk(src_dir):
            for fname in filenames:
                src_file = os.path.join(dirpath, fname)
                rel = os.path.relpath(src_file, src_dir)
                if rel.lower() == "updater-config.json":
                    continue
                dest = os.path.join(ROOT, rel)
                os.makedirs(os.path.dirname(dest), exist_ok=True)
                shutil.copy2(src_file, dest)
        return get_local_version()
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def log_message(self, format, *args):
        pass

    def _send_json(self, obj, status=200):
        raw = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/__local_updater/status":
            local = get_local_version()
            cfg = get_config()
            qs = urllib.parse.parse_qs(parsed.query)
            do_check = qs.get("check", ["0"])[0] == "1"
            remote = None
            offline = False
            upd = False
            if do_check:
                remote = get_remote_version(timeout=4)
                if remote is None:
                    offline = True
                else:
                    upd = has_update(local, remote)
            self._send_json({
                "supported": True,
                "platform": "macos",
                "autoUpdate": bool(cfg.get("autoUpdate", False)),
                "local": local,
                "remote": remote,
                "hasUpdate": upd,
                "offline": offline,
            })
            return
        super().do_GET()

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/__local_updater/config":
            length = int(self.headers.get("Content-Length", "0"))
            body = self.rfile.read(length).decode("utf-8") if length > 0 else "{}"
            try:
                data = json.loads(body)
                val = bool(data.get("autoUpdate", False))
                save_config(val)
                self._send_json({"ok": True, "autoUpdate": val})
            except Exception as e:
                self._send_json({"ok": False, "error": str(e)}, status=400)
            return
        if parsed.path == "/__local_updater/update":
            try:
                remote = get_remote_version(timeout=6)
                if remote is None:
                    self._send_json({"ok": False, "error": "无法连接到 GitHub，请检查网络"}, status=502)
                    return
                updated = perform_update(remote)
                self._send_json({"ok": True, "local": updated})
            except Exception as e:
                self._send_json({"ok": False, "error": str(e)}, status=500)
            return
        self.send_error(404)


def check_interactive():
    local = get_local_version()
    print(f"Current version / 当前版本: {local.get('shortCommit')} ({local.get('builtAt')})")
    print("Checking GitHub for updates / 正在检查更新...")
    remote = get_remote_version(timeout=6)
    if remote is None:
        print("Unable to reach GitHub (offline or timeout) / 无法连接 GitHub。")
        return
    print(f"Latest version / 最新版本: {remote.get('shortCommit')} ({remote.get('builtAt')})")
    if not has_update(local, remote):
        print("Already up to date / 已是最新版本！")
        return
    if remote.get("message"):
        print(f"Changes / 更新内容: {remote.get('message')}")
    ans = input("Update now? (saves are preserved) / 立即更新？(Y/N): ").strip().lower()
    if ans.startswith("y"):
        print("Downloading update / 正在下载更新...")
        updated = perform_update(remote)
        print(f"Updated successfully / 更新成功: {updated.get('shortCommit')}")
    else:
        print("Skipped / 已跳过更新。")


def main():
    if "--check-interactive" in sys.argv:
        check_interactive()
        return

    cfg = get_config()
    if cfg.get("autoUpdate"):
        local = get_local_version()
        print("Auto-update enabled, checking GitHub (3s timeout)...")
        remote = get_remote_version(timeout=3)
        if has_update(local, remote):
            print(f"Updating to {remote.get('shortCommit')}...")
            try:
                updated = perform_update(remote)
                print(f"Updated to {updated.get('shortCommit')}!")
            except Exception as e:
                print(f"Auto-update failed, launching current version: {e}")

    httpd = None
    bound_port = None
    socketserver.TCPServer.allow_reuse_address = True
    for port in range(4173, 4184):
        try:
            httpd = socketserver.TCPServer(("127.0.0.1", port), Handler)
            bound_port = port
            break
        except OSError:
            continue

    if httpd is None:
        print("Failed to bind ports 4173-4183")
        sys.exit(1)

    url = f"http://127.0.0.1:{bound_port}/"
    print(f"BG Trainer server running at {url}")
    print("Keep this window open while playing. Close it to stop.")
    if sys.platform == "darwin":
        threading.Timer(0.6, lambda: subprocess.Popen(["open", url])).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()
`;

const macCmd = `#!/bin/bash
cd "$(dirname "$0")"
python3 "./serve-mac.py"
`;

const macCheckCmd = `#!/bin/bash
cd "$(dirname "$0")"
python3 "./serve-mac.py" --check-interactive
echo ""
read -n 1 -s -r -p "Press any key to close / 按任意键关闭..."
echo ""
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
     chmod +x 启动游戏-Mac.command 检查更新-Mac.command
     或在「系统设置 -> 隐私与安全性」点击「仍要打开」。

3. 检查更新与自动更新（100% 保留浏览器存档）：
   - 游戏首页顶部内置版本条：可点击「检查更新 / 立即更新」，也可勾选「启动时自动更新」。
   - 也可不开游戏，直接双击「检查更新-Windows.bat」或「检查更新-Mac.command」更新。
   - 没联网时启动会自动跳过检查（3 秒超时），直接进入本地离线版。

4. 重要提示：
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
     chmod +x 启动游戏-Mac.command 检查更新-Mac.command
     or allow it via System Settings -> Privacy & Security -> Open Anyway.

3. Manual & Auto Updates (Saves Preserved):
   - Use the updater bar at the top of the home screen to check/install updates or toggle "Auto-update on launch".
   - Or run "检查更新-Windows.bat" / "检查更新-Mac.command" standalone without opening the game.
   - Offline launches time out after 3 seconds and start the local build immediately.

4. Important Notes:
   - Always start the game with the launcher script; do not open index.html directly.
   - Save data is stored in your browser's localStorage (separate per browser/port).

Project / Downloads:
  https://github.com/AOPA888/Battleground-trainer-
  https://aopa888.github.io/Battleground-trainer-/
`;

const readmeEnTxt = `Hearthstone: Battlegrounds Solo Trainer (BG Trainer)
Portable Offline Edition — How to Play & Update
====================================================

1. Windows (No Node.js or Python required)
   - Extract the entire ZIP archive to a folder first.
   - Double-click "启动游戏-Windows.bat".
   - Your browser will open automatically. Keep the terminal window open while playing.

2. macOS
   - Extract the archive and double-click "启动游戏-Mac.command".
   - If blocked by permissions or Gatekeeper, run in Terminal:
     chmod +x 启动游戏-Mac.command 检查更新-Mac.command

3. Updates (Saves Preserved)
   - Home screen updater bar: click Check/Update, or enable "Auto-update on launch".
   - Standalone updaters: "检查更新-Windows.bat" / "检查更新-Mac.command".
   - Offline timeout is 3 seconds; updates verify before replacing files.

4. Important Notes
   - Always launch via the script; do NOT double-click index.html directly.
   - Saves are stored in your browser's localStorage.

Latest Offline Download & Online Play:
  https://github.com/AOPA888/Battleground-trainer-
  https://aopa888.github.io/Battleground-trainer-/
`;

fs.writeFileSync(path.join(pkgDir, '启动游戏-Windows.bat'), winBat.replace(/\n/g, '\r\n'), 'utf8');
fs.writeFileSync(path.join(pkgDir, '检查更新-Windows.bat'), winCheckBat.replace(/\n/g, '\r\n'), 'utf8');
fs.writeFileSync(path.join(pkgDir, 'serve-win.ps1'), '\uFEFF' + serveWinPs1.replace(/\n/g, '\r\n'), 'utf8');
fs.writeFileSync(path.join(pkgDir, 'serve-mac.py'), macServePy, { encoding: 'utf8', mode: 0o755 });
fs.writeFileSync(path.join(pkgDir, '启动游戏-Mac.command'), macCmd, { encoding: 'utf8', mode: 0o755 });
fs.writeFileSync(path.join(pkgDir, '检查更新-Mac.command'), macCheckCmd, { encoding: 'utf8', mode: 0o755 });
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
console.log(`Packaged ${zipPath} (${sizeMb} MB) & ${versionOutPath} (${shortCommit})`);
