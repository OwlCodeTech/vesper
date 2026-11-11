# Vesper 0.1.0 · 个人媒体工作台

Vesper 是一个 Windows 桌面个人媒体工作台，提供视频/音频下载、媒体处理、本地媒体库、订阅管理与局域网手机访问。运行时**不读取原版许可证、不连接原作者服务器**；界面、preload、媒体库与网络防线均为自有代码。

## 快速开始

```powershell
cd F:\Stacher-Reverse-Project\app
npm test
npm start
```

正式打包：

```powershell
cd F:\Stacher-Reverse-Project\app
npm run dist
```

产物：`app/dist/Vesper-0.1.0-Portable.exe`（免安装）；`app/dist/win-unpacked/Vesper.exe` 为绿色版目录入口。

已验证环境：Node `22.23.4`、Electron `38.7.2`。

发布前统一校验（自动化测试、域名扫描、打包内容、源码一致性、桌面与手机运行时烟雾测试、产物 SHA256）：

```powershell
cd F:\Stacher-Reverse-Project\app
npm run verify:release
```

校验报告写入 `reports/release-verify.json`；打包版运行明细写入 `reports/packaged-smoke.json`。

## 当前验收结果

| 项目 | 结果 |
|---|---|
| 自动化测试 | 100 个测试文件，354 个用例，全部通过 |
| IPC 接口 | 主进程注册 136 个处理器/监听器；preload 对应 136 个调用通道，缺失 0 |
| 原作者域名扫描 | 199 个发布源码文件，0 处命中 |
| 本地日志 | `~/.vesper/logs/vesper.log`，批量写入、退出前刷新、自动滚动，单文件上限 2 MB |
| 启动保护 | 数据库锁/权限/原生模块错误显示明确提示后安全退出 |
| 内部协议 | 主进程与 preload 的 IPC 已统一为 `vesper:*` / `vesperstorage:*` |
| 付费授权开关 | `requiresPremium` / `requiresPatron` / `requiresTrial` / `isPremium`：0 处 |
| 局域网付费检查 | 无 402；已配对 200、未配对 401 |
| 媒体库 | 本地 SQLite，无许可证文件也可使用 |
| 真实下载 | MP4 下载、进度与完成状态正常；Bilibili 元数据探测通过 |
| FFmpeg 处理 | MP4、MP3、GIF、修复、Remux、双轨合成实际生成成功 |
| 界面 | 自研五页导航、窗口最小化/最大化/关闭、设置搜索、快捷键、Compose 实测可用 |
| 品牌 | 应用、窗口、托盘与界面图标均为 Vesper；左上角仅显示图标 |
| 旧数据 | 已有 `.stacher/storage/stacher.db` 自动沿用，媒体库、标签与分类不丢失 |
| 正式产物 | 98,253,383 字节；SHA256 `BF2C22636D2D939E879CA804C62F09CD4191520A9E688E50866755393228185D` |

## 目录

| 路径 | 内容 |
|---|---|
| `app/src/main` | 下载引擎、媒体库、字幕索引、配置、视频处理、局域网服务 |
| `app/src/preload` | 自研 preload API，对接页面与 IPC |
| `app/src/renderer` | 自研界面（HTML/CSS/JS），当前唯一渲染器 |
| `app/src/mobile` | 局域网移动端页面 |
| `app/src/docs` | 本地更新日志与依赖说明 |
| `app/tests` | 单元测试、集成测试与审计测试 |
| `tools` | 域名扫描、截图与调试工具 |
| `reports` | 功能分析、实施记录与截图 |
| `backend-backup/original-ui-archived` | 已退役原版界面，仅供参考，不参与打包 |
| `analysis` | ASAR 清单与静态分析产物 |

## 核心能力

- **视频下载**：yt-dlp 参数、队列、进度、暂停/恢复/取消、失败重试、批量添加、播放列表选择、解析预览与取消；完成/失败/中断记录跨重启保留，可重新下载或移除。
- **品牌图标**：使用用户提供的黑色圆角图标，应用于 exe、窗口、托盘与界面左上角（左上角仅显示图标，不显示文字）。
- **媒体处理**：转换、裁剪、提取音频、音频转换、GIF、修复、Remux；双轨画中画合成，可选音频混合与 0–200% 音量；本地任务可取消；处理结果可打开文件、定位文件夹或继续二次处理。
- **播放器**：标题/时间栏、0.5–2× 倍速、字幕选择、画中画、全屏、关闭按钮；同一播放列表支持上一条/下一条、连播开关与自动连续播放；空格暂停、方向键跳转/音量、M 静音、F 全屏、Shift+N/P 切集。
- **媒体库**：本地 SQLite；标签、分类、收藏、搜索与高亮（支持中文分词）、缺失筛选；网格/列表；分组视图使用完整数据（不受单页 500 条上限影响）；批量操作；处理结果树；字幕索引与重建；来源筛选（下载所得/本地导入/处理生成）；目录扫描重新定位；远程缩略图自动/批量本地化（默认 4 并发）；年龄内容遮挡；卡片悬停预览；最近添加横向栏。
- **订阅管理**：到期真实执行、立即执行、暂停、编辑名称/网址/周期/配置、上次与下次运行时间、最近执行结果（完成/失败、入库数量与错误原因）、导出/导入、归档目录输出与去重提示。
- **手机访问**：中文移动媒体库，支持分页、排序、只看收藏、图片/音频/视频播放；播放列表支持上一条/下一条、队列位置与自动连播；设备令牌鉴权。
- **设置**：媒体库 14 项开关（含预览生成、标签派生、搜索高亮、年龄遮挡、悬停预览、手机访问）、字幕语言、省略配置、下载配置管理、配置包导入导出、局域网二维码/配对、已配对设备列表与撤销访问、设置搜索；媒体库备份恢复带结构校验与失败回滚。
- **快捷键**：Ctrl/Cmd+1–5 切页、Ctrl/Cmd+L 聚焦输入、Ctrl/Cmd+Enter 解析、Ctrl/Cmd+F 媒体库搜索、Ctrl/Cmd+Shift+L 最近任务日志、Esc 关闭弹层。

## 无付费授权、无原作者服务器

原版界面确实通过 `requiresPremium` / `requiresPatron` / `requiresTrial` 控制媒体库、发送到手机、订阅元数据刷新等功能，并访问 `license.stacher.io` / `api.stacher.io`。当前工程的处理方式是**移除授权概念并由自有代码接管**，而不是改写付费判断：

1. 删除 `license.js`、`license-window.js`、授权 IPC 与 `jose` 依赖。
2. 删除局域网 402 付费检查，保留配对令牌鉴权。
3. 媒体库数据库、检索、导入、缩略图、字幕索引、备份与局域网共享全部在本机实现。
4. 原版界面与 preload 归档到 `backend-backup/original-ui-archived`，打包排除。
5. 新增 `app/src/main/network-guard.js`：主进程 `fetch` 与渲染进程 `webRequest` 双重阻断 `stacher.io`、`patreon.com` 及其子域；命中只写本地日志。
6. 新增静态审计测试：付费开关、原作者域名、媒体库出网、402 检查必须保持为 0。

注意：媒体库中的 `license` 字段是视频版权元数据（如 CC-BY），不是软件授权。

## 已知边界

- 原始 TypeScript/TSX 源码与原始组件名无法恢复（原包为压缩产物）。
- `schema.sql` 保留原版数据表布局，仅用于兼容已有 `stacher.db`，不包含授权逻辑。
- 媒体导入时会自动尝试把远程缩略图保存到本地；只有下载失败时才保留视频平台 URL，可在恢复网络后使用媒体库“本地化缩略图”重试。
- 自动更新默认关闭；仅在显式设置 `STACHER_ENABLE_UPDATES=1` 并提供自有 `STACHER_UPDATE_URL` 时启用。
- 未实现任意 N 轨时间线、拖拽时间线、关键帧与自动 ducking 混音。

## 最新正式产物

- `F:\Stacher-Reverse-Project\app\dist\Vesper-0.1.0-Portable.exe`
- `F:\Stacher-Reverse-Project\app\Vesper-0.1.0-Portable-latest.exe`
- 大小：**98,253,383 字节**
- SHA256：`BF2C22636D2D939E879CA804C62F09CD4191520A9E688E50866755393228185D`

## 版本控制

首版源码基线已提交：`ebc76f0 chore: establish Vesper baseline`。

纳入版本库：`app/src`、`app/tests`、文档、报告、测试媒体与工具。

不纳入版本库：`node_modules`、`app/dist`、旧构建、测试数据目录、反编译原始代码与授权分析文件。正式产物通过 Release 或本地交付单独分发。

## 相关文档

- 功能分析与实施记录：`reports/UI-功能分析与界面优化方案.md`（第 14–16 节）
- 本地更新日志：`app/src/docs/changelog.html`
- 依赖说明：`app/src/docs/dependencies.html`
- 原作范围与阶段计划：`PLAN.md`







