#!/bin/bash
cd "$(dirname "$0")"
PORT=8765
SCHEME="http"
URL="${SCHEME}://localhost:${PORT}"
echo "正在启动《酒馆战棋个人训练器》本地服务 (${URL})..."
echo "关闭此终端窗口即可停止游戏服务。"
(sleep 1 && open "${URL}") &
python3 -m http.server ${PORT} --bind 127.0.0.1
