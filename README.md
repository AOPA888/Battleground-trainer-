# Hearthstone: Battlegrounds Solo Trainer (BG Trainer)

## Download & Play / 下载与游玩

- **[⬇ Direct Download Latest Portable Offline Edition (Windows / macOS, ~23 MB)](https://github.com/AOPA888/Battleground-trainer-/releases/download/latest/BG-Trainer-Offline.zip)**
- **[🌐 Play Online (Free via GitHub Pages)](https://aopa888.github.io/Battleground-trainer-/)**
- **[📦 All Releases (GitHub Releases)](https://github.com/AOPA888/Battleground-trainer-/releases)**

> **How to Launch & Update:** Extract the ZIP first (do not run from inside the archive or open `index.html` directly).
> - **Windows:** Double-click `启动游戏-Windows.bat` (portable, no Node.js or Python required).
> - **macOS:** Double-click `启动游戏-Mac.command`.
> - **Updates (saves preserved):** Use the home-screen bar to **Check / Install Updates** or toggle **Auto-update on launch**, or run `检查更新-Windows.bat` / `检查更新-Mac.command`.

---

- **[⬇ 直接下载最新绿色离线版（Windows / Mac 免安装，约 23 MB）](https://github.com/AOPA888/Battleground-trainer-/releases/download/latest/BG-Trainer-Offline.zip)**
- **[🌐 在线直接玩（GitHub Pages 免费托管）](https://aopa888.github.io/Battleground-trainer-/)**
- **[📦 全部版本（GitHub Releases）](https://github.com/AOPA888/Battleground-trainer-/releases)**

> **启动与更新说明：** 请先解压压缩包（不要直接在压缩包内运行，也不要直接双击 `index.html`）。
> - **Windows：** 双击 `启动游戏-Windows.bat`（无需安装 Node.js 或 Python）。
> - **macOS：** 双击 `启动游戏-Mac.command`。
> - **手动 / 自动更新（存档自动保留）：** 游戏首页顶部支持「检查更新 / 立即更新」与勾选「启动时自动更新」，也可直接双击 `检查更新-Windows.bat` / `检查更新-Mac.command`。

An offline solo trainer for *Hearthstone Battlegrounds* built with **React 18 + TypeScript + Vite**, supporting both desktop and mobile (portrait & landscape) play.

## Key Features

- **Multi-Mode Training**
  - **Standard 8-Player Match**: Full gameplay loop covering Tavern upgrades, refreshes, freezes, Triple Discoveries, and combat resolution.
  - **APM Trial Mode**: High-APM practice for high-ceiling builds with custom boards and temporal spells; unlocks an Infinite Health (∞) option after defeating the 60-HP boss for continuous practice.
  - **Custom High-Roll Mode**: Choose lobby minion types before selecting a matching Hero, with customizable Greater/Lesser temporal minions and custom shop setups.

- **Combat & Visual Experience**
  - **Sequential End-of-Turn Triggers**: Recreates authentic lightning triggers, Blood Gem / Dragon / Musician buff popups, and Young Murk-Eye Battlecry chain effects.
  - **Background Win-Rate Simulator**: Built-in Web Worker Monte Carlo combat simulation displaying real-time Win / Tie / Loss odds as well as Lethal / Death probabilities.
  - **In-Combat Hover Inspection**: Hover over any minion mid-combat to inspect real-time stat buffs and enchantments for both boards.

- **Cross-Device Responsive Layout**
  - Optimized for desktop as well as mobile portrait (auto dual-row minion layout without clipping) and landscape views.
    
# 炉石传说：酒馆战棋个人训练器 (BG Trainer)

一款基于 React 18 + TypeScript + Vite 构建的《炉石传说》酒馆战棋单人离线训练器，支持桌面端与手机横竖屏游玩。

## 核心功能

- **多模式训练**
  - **常规 8 人对局**：完整酒馆升级、刷新、冻结、三连发现与战斗结算流程。
  - **倒转试炼（APM 模式）**：高上限阵容手速训练，支持自定义阵容及时空法术；击败 60 血强敌后可切换无限血（∞）继续练习。
  - **上限自选模式**：先选本局种族再选适配英雄，支持自选大/小时空随从与自定义商店。
- **战斗与视觉体验**
  - **回合结束逐一结算特效**：还原原版闪电触发、鲜血宝石/龙/乐手增益飞字与小瞎眼战吼联动光效。
  - **后台胜率模拟**：内置 Web Worker 蒙特卡洛战斗模拟，实时显示胜/平/负概率及斩杀/被斩率。
  - **战斗悬停检视**：战斗中可直接查看敌我双方的随从实时加成与附魔效果。
- **多端适配**：适配桌面端及手机竖屏（随从自动双排居中不裁切）/ 横屏布局。

## 本地运行

```bash
npm install
npm run dev
