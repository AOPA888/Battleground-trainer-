@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在启动《酒馆战棋个人训练器》本地服务...
echo 浏览器将自动打开；同一 Wi-Fi 下的手机也可通过下方 Network 地址访问。
echo 关闭本窗口即可停止服务。
echo.
npx vite preview --host --port 4173 --open
pause
