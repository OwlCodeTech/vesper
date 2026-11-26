# Vesper · 个人媒体工作台 (v0.1.0)

Vesper 是一个运行在 Windows 上的本地个人媒体工作台，集成 **音视频下载、FFmpeg 媒体处理、离线语音转写与多语种中文字幕翻译、SQLite 本地媒体库、频道订阅管理、局域网手机访问** 以及 **本地 AI Agent 调用接口（REST API & CLI）**。

> **隐私与离线承诺**：Vesper 完全在本地运行，不读取任何商业许可证、不连接原作者服务器；语音转写（`whisper.cpp`）与字幕翻译（本机 `Ollama`）均通过本地进程与回环地址执行，音视频与 Cookie 绝不上传云端。

---

## 目录

- [核心功能](#核心功能)
- [环境要求与快速开始](#环境要求与快速开始)
- [AI Agent 下载 API 与 CLI](#ai-agent-下载-api-与-cli)
- [本地字幕生成与多语种翻译](#本地字幕生成与多语种翻译)
- [项目目录结构](#项目目录结构)
- [质量门禁与验收指标](#质量门禁与验收指标)
- [相关设计文档](#相关设计文档)

---

## 核心功能

- **高密度下载中心**：
  - 支持视频/音频/最佳画质预设、URL 规则自动匹配下载配置、剪贴板自动捕获、网页内嵌媒体嗅探、TXT 批量导入与拖拽导入。
  - 支持分段时间裁剪、播放列表选集、字幕/封面/元数据嵌入、SponsorBlock、并发控制及分阶段（解析/下载/合并）进度展示。
  - 支持 Chrome / Edge 运行时安全读取登录态 Cookie（自动构建临时最小镜像并在任务结束后清理，不解锁或篡改原浏览器数据库）。
- **媒体处理工作台（三栏实时预览）**：
  - 内置格式转换、时间轴裁剪（支持从播放头一键取起点/终点）、提取音频、音频转换、GIF 制作、流修复、Remux 与双轨画中画（PiP）合成。
  - 内置 **字幕生成与翻译**：支持本地视频/录音原声语音转写、简体中文翻译、原文+中文双语字幕，可导出外挂 UTF-8 SRT、MKV 软字幕或 H.264/AAC MP4 硬字幕。
- **本地 SQLite 媒体库**：
  - 支持标签、分类、收藏、网格/列表/分组视图、批量操作与处理结果派生树。
  - 支持 FTS5 全文检索与中文字幕内容检索（`subtitle:关键词`），点击搜索结果可直接跳转到对应字幕时间点播放。
  - 支持远程缩略图自动/批量本地化、缺失文件扫描重定位与结构化备份恢复。
- **内置播放器与日志窗口**：
  - 960×600 自适应主题播放器，支持 0.5–2× 倍速、多字幕轨切换、画中画、播放列表连续播放及快捷键（空格暂停、方向键跳转/音量、`M` 静音、`F` 全屏、`N`/`P` 切集）。
- **订阅管理与局域网手机访问**：
  - 支持频道定时检查、只下载新内容、去重归档与执行结果追踪。
  - 支持二维码局域网手机配对（设备令牌鉴权），在手机浏览器中浏览媒体库并流式播放视频/音频。
- **本地 AI Agent 接口**：
  - 提供绑定 `127.0.0.1` 的 Bearer Token REST API 与 `vesper-agent` CLI，方便 Claude / Codex 等智能体自主检索并下载 YouTube 视频、生成中英双语字幕并自动入库。

---

## 环境要求与快速开始

- **操作系统**：Windows 10 / 11 (x64)
- **开发环境**：Node.js `>= 22.x`（已验证 `v22.23.2`）、Electron `38.7.2`
- **外部媒体工具**：`yt-dlp.exe`、`ffmpeg.exe`、`ffprobe.exe`（可置于数据目录 `~/.stacher/` 或通过环境变量 `VESPER_YTDLP` / `VESPER_FFMPEG` 指定）

### 安装与运行

```powershell
cd app
npm install
npm start
```

### 运行测试与质量检查

```powershell
cd app
npm test                          # 111 个测试文件 / 488 个单元与契约测试
npm run lint -- --quiet           # ESLint 静态检查
npm run check:no-original-hosts   # 外部域名零命中审计
npm run test:ui                   # Playwright Electron 桌面端冒烟测试
```

### 打包桌面发行版

```powershell
cd app
npm run dist
npm run verify:release
```

打包产物位于 `app/dist/`：
- `Vesper-0.1.0-Portable.exe`（免安装便携版）
- `Vesper-0.1.0-Setup.exe`（NSIS 安装包）
- `win-unpacked/Vesper.exe`（解包目录，便于直接调试 ASAR 运行时）

---

## AI Agent 下载 API 与 CLI

Vesper 支持让本地 AI Agent 先通过搜索确定目标 YouTube 视频，再调用本机 Vesper 完成下载与入库。

### 1. 开启 Agent API 启动 Vesper

先退出已运行的 Vesper 实例，在 PowerShell 中生成随机令牌并启动：

```powershell
cd app
$env:VESPER_AGENT_API_TOKEN = node -p "require('node:crypto').randomBytes(32).toString('hex')"
# 可选：修改监听端口（默认 8787）
# $env:VESPER_AGENT_API_PORT = "8787"
Start-Process -FilePath '.\dist\Vesper-0.1.0-Portable.exe'
```

### 2. 通过 CLI 提交下载并等待落盘

```powershell
# 健康检查
npm run --silent agent -- health

# 预览视频元数据（标题、频道、时长）
npm run --silent agent -- preview 'https://www.youtube.com/watch?v=SVCBA-pBgt0'

# 提交下载任务并等待完成
$job = npm run --silent agent -- submit 'https://www.youtube.com/watch?v=SVCBA-pBgt0' | ConvertFrom-Json
npm run --silent agent -- wait $job.data.id
```

- 支持 `--configuration <配置名>` 指定预设配置，或自动按 URL 规则匹配。
- 支持 `--request-id <UUID>` 实现超时重试幂等去重。
- 完整接口定义参见 [reports/Vesper-Agent-下载API-设计.md](reports/Vesper-Agent-下载API-设计.md)。

---

## 本地字幕生成与多语种翻译

在桌面端「**媒体处理 → 字幕生成与翻译**」或通过 Agent CLI，可对本地录屏或无字幕视频生成时间轴字幕并翻译为简体中文：

- **三种字幕模式**：`original`（原声转写）、`translated`（简体中文译文）、`bilingual`（原文 + 简体中文双语）。
- **三种交付形式**：`srt`（外挂 UTF-8 SRT）、`soft`（MKV 软字幕轨，不重编码视频）、`hard`（H.264/AAC MP4 烧录硬字幕）。
- **多语种支持**：基于 Whisper 支持 99 种语言的自动识别（`--language auto`）或指定语言代码（`en`、`ja`、`ko`、`zh` 等）。

### 1. 配置本地语音识别与翻译环境变量

```powershell
$env:VESPER_WHISPER_CLI = "$env:USERPROFILE\.vesper\whisper\bin\Release\whisper-cli.exe"
$env:VESPER_WHISPER_MODEL = "$env:USERPROFILE\.vesper\whisper\ggml-base.bin"
# 使用本机 Ollama (127.0.0.1:11434) 进行离线中文翻译
$env:VESPER_SUBTITLE_TRANSLATION_MODEL = "qwen2.5:7b"
```

### 2. 通过 Agent CLI 为已下载视频生成字幕

```powershell
# 为已完成的 Agent 下载任务生成双语 MKV 软字幕
$sub = npm run --silent agent -- subtitle-submit $job.data.id --mode bilingual --output soft --language auto | ConvertFrom-Json
npm run --silent agent -- subtitle-wait $sub.data.id
```

详见 [reports/Vesper-本地字幕-需求与开发方案.md](reports/Vesper-本地字幕-需求与开发方案.md)。

---

## 项目目录结构

```text
├── app/
│   ├── src/
│   │   ├── main/                 # Electron 主进程
│   │   │   ├── bootstrap/        # 服务组装与生命周期管理
│   │   │   ├── config/           # 下载配置、配置包导入导出
│   │   │   ├── diagnostics/      # 本地滚动日志、诊断与模拟器
│   │   │   ├── download/         # yt-dlp 队列、浏览器 Cookie 镜像、Agent 下载服务
│   │   │   ├── ipc/              # 按领域拆分的 IPC 处理器 (141 个通道)
│   │   │   ├── library/          # SQLite + FTS5 媒体库、字幕索引与重定位
│   │   │   ├── media/            # FFmpeg 工具集、Whisper 转写与 Ollama 字幕翻译
│   │   │   ├── platform/         # 窗口、托盘、安全防线、本地协议与自定义更新检查
│   │   │   ├── server/           # 局域网手机配对服务与本地 Agent HTTP API
│   │   │   ├── storage/          # 原子文件读写与数据库备份恢复
│   │   │   └── subscriptions/    # 订阅定时调度器
│   │   ├── preload/              # contextIsolation Preload 桥接层
│   │   ├── renderer/             # 桌面端界面（模块化页面、设计 Token、亮/暗主题）
│   │   ├── mobile/               # 局域网移动端 Web 界面
│   │   └── cli/                  # vesper-agent 命令行工具
│   └── tests/                    # 单元/契约测试与 Playwright Electron UI 冒烟测试
├── reports/                      # 架构设计、UI 优化方案与发布校验报告
└── tools/                        # 域名审计、打包冒烟与发布校验脚本
```

---

## 质量门禁与验收指标

| 检查项 | 最新验收结果 |
|---|---|
| 单元与契约测试 (`npm test`) | **111** 个测试文件，**488 / 488** 用例全部通过 |
| 静态代码检查 (`npm run lint`) | ESLint **0** 错误 / **0** 警告 |
| 外部域名防线 (`check:no-original-hosts`) | **0** 处命中，主进程与渲染进程双重阻断旧域名出网 |
| IPC 通道契约 | 主进程与 Preload 严格对齐 **141** 个通道，缺失 **0** |
| Playwright 桌面 UI 冒烟 (`npm run test:ui`) | **2 / 2** 通过（页面导航、主题切换、模拟下载与 Agent API 入库） |
| 发布包运行时校验 (`npm run verify:release`) | **10 / 10** 通过（ASAR 完整性、真实下载入库、配对、手机流媒体播放） |

---

## 相关设计文档

- [全面审查与优化实施方案](reports/全面审查与优化实施方案-20261111.md)
- [UI 功能分析与界面优化方案](reports/UI-功能分析与界面优化方案.md)
- [Vesper Agent 下载 API 设计](reports/Vesper-Agent-下载API-设计.md)
- [Vesper 本地字幕需求与开发方案](reports/Vesper-本地字幕-需求与开发方案.md)
