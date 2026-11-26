# Vesper Agent 下载 API

Agent 可以按用户描述搜索 YouTube，挑选符合条件的视频，然后把视频链接交给本机 Vesper。用户能在桌面下载页看到同一项任务。下载结束后，Agent 可以取得本地文件路径，Vesper 按现有媒体库设置处理入库。

## 1. 使用流程

1. 用户要求 Agent 找一条符合主题、语言或时长的 YouTube 视频。
2. Agent 用自己的搜索工具筛选结果，取得具体视频链接。需要时调用 Vesper 预览核对标题、频道和时长。
3. Agent 提交链接并保存返回的任务 ID，用该 ID 查询进度。建议每两秒查询一次，直到任务完成、失败、取消或中断。暂停任务可在桌面恢复。
4. 成功时把文件路径交给用户。失败时提供状态和错误码，便于在桌面下载页查看诊断。

首版接受 YouTube 单视频链接，包括 `watch`、`youtu.be`、`shorts` 和 `live` 形式。搜索由 Agent 完成。播放列表、批量下载和 MCP 注册留作后续扩展。

## 2. 启用与访问

- Vesper 从启动环境读取 `VESPER_AGENT_API_TOKEN`。配置一个 32–128 字符的随机 URL 安全令牌后启动 Vesper，API 监听 `127.0.0.1`。端口默认 `8787`，可用 `VESPER_AGENT_API_PORT` 覆盖。
- 这是独立的 HTTP 监听器。桌面运行时可用，关闭 Vesper 时停止。手机配对与媒体库共享使用各自的监听器和凭据。
- Agent 进程通过 `Authorization: Bearer <token>` 认证。请求中的配置只能指定本机已有配置名，配置内容、代理凭据和 Cookie 留在 Vesper 进程内。请求可从同一台 Windows 主机上的 Agent 运行环境发出。
- Windows 提示端口冲突时可改用其他端口并重启 Vesper。启用 API 后可用 `health` 检查连接。

## 3. HTTP 契约

所有响应使用 JSON。成功返回 `{"data": ...}`，错误返回 `{"error":{"code":"...","message":"..."}}`。

| 方法与路径 | 输入 | 结果 |
| --- | --- | --- |
| `GET /api/v1/health` | 无 | `200` 和产品名、API 版本 |
| `POST /api/v1/ytdlp/preview` | `url`，可选 `configuration` | `200` 和链接、配置名、标题、频道及秒数 |
| `POST /api/v1/downloads` | `url`，可选 `configuration`、`requestId` | `202` 和已接受的任务；重复请求返回 `200` 和现有任务 |
| `GET /api/v1/downloads` | 无 | `200` 和本 API 创建的任务列表 |
| `GET /api/v1/downloads/{id}` | 任务 ID | `200` 和任务，历史仍保留时可跨应用重启查询 |

提交任务时，`requestId` 可传 UUID。调用超时后使用同一 UUID、视频和配置重试可避免重复入队。对同一 UUID 提交另一条视频或切换显式配置会返回 `409`。省略 `requestId` 时，由 Vesper 生成 ID。任务随桌面下载历史保留和清理。清理后重新提交应使用新 UUID。

任务包含 `id`、`url`、`configuration`、`state`、`phase`、`percent`、`title`、`filePath` 和 `errorCode`。`filePath` 只有在任务完成且本机文件存在时才有值。`state` 沿用桌面队列状态，如 `ready`、`preprocessing`、`downloading`、`paused`、`complete`、`error`、`canceled` 和 `interrupted`。完成时若路径为空，应提示用户检查桌面下载记录。

错误码包括 `BAD_REQUEST`（请求或 URL 无效）、`UNAUTHORIZED`（令牌缺失或错误）、`CONFIGURATION_NOT_FOUND`（下载配置不存在）、`NOT_FOUND`（任务或路由不存在）、`REQUEST_CONFLICT`（请求 ID 冲突）、`PAYLOAD_TOO_LARGE`（请求超过 16 KiB）和 `PREVIEW_FAILED`（yt-dlp 无法解析）。任务下载失败时使用桌面下载的错误分类。服务响应只包含结构化字段。

## 4. 实现顺序

1. **下载服务**。校验并规范化 YouTube 链接，去掉播放列表、跟踪参数和片段。配置优先级为显式配置、URL 自动规则、默认配置。使用现有参数构建器、yt-dlp 执行器、队列和完成后入库逻辑。下载目录、画质、代理和认证跟随选定配置。Agent 下载跳过前置和后置脚本。
   - Windows 下若配置使用了 Chromium 系列浏览器 Cookie（如 `--cookies-from-browser chrome`），执行 `yt-dlp` 时自动在临时目录创建仅包含 `Local State` 与 `Cookies*` 的只读镜像，避免浏览器运行占用数据库；临时目录在进程结束或出错后立即删除，不写入配置或日志。
2. **HTTP 监听器**。绑定回环地址，开启 Bearer 认证，限制 JSON 请求大小。只接收 URL、配置名和可选的请求 ID。经桌面启动与关闭流程管理监听器。
3. **Agent 客户端**。提供可直接执行的 Node 脚本和 `health`、`preview`、`submit`、`status`、`list`、`wait` 命令，输出可供 Agent 读取的 JSON。
4. **验收**。验证缺少或错误的令牌、非法 YouTube 链接、配置选择、单视频入队、重试去重、状态查询和返回真实文件路径。用隔离的 Vesper 数据目录检查桌面正常入口，并运行项目的测试、Lint 和域名扫描。

## 5. Agent 调用约定

在 `app/` 目录运行 `node src/cli/vesper-agent.js`，或使用 `npm run --silent agent --`。CLI 的标准输出为一个 JSON 对象。

| 命令 | 用途 |
| --- | --- |
| `health` | 确认本机接口和凭据可用 |
| `preview <url> [--configuration <name>]` | 在提交前核对标题、频道和时长 |
| `submit <url> [--configuration <name>] [--request-id <uuid>]` | 提交单视频；省略 UUID 时由 CLI 生成，超时错误会附上该 UUID |
| `status <id>`、`list` | 获取任务状态或任务列表 |
| `wait <id> [--timeout-seconds <seconds>]` | 每两秒查询任务，默认最多等待 600 秒 |

`wait` 遇到暂停或终态即返回。退出码为 `0` 表示下载完成且 `data.filePath` 存在。暂停、失败、取消、中断、超时或文件路径为空时，退出码为 `1`，仍可读取 JSON。超时后可继续用原任务 ID 查询。
