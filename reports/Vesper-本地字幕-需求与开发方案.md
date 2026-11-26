# Vesper 本地字幕需求与开发方案

## 需求

用户可以给自己录制的视频或已下载的音视频生成带时间轴的字幕。已有字幕文件时，可直接翻译或合成。首版在 Windows 上运行，默认识别源语言，翻译目标为简体中文。

| 输入 | 字幕内容 | 输出 |
| --- | --- | --- |
| 本地音视频的第一条音轨 | 原声转写、简体中文译文、原文和简中双语 | 外挂 UTF-8 SRT |
| 视频及对应的 UTF-8 SRT | 原字幕、简体中文译文、原文和简中双语 | 外挂 SRT，可附带 MKV 软字幕或 MP4 硬字幕 |

媒体处理页增加「字幕生成与翻译」，复用现有文件选择、拖放、媒体库来源和处理进度。输出写到源媒体旁边，已有同名结果时使用编号。音频可以导出 SRT。已有字幕的输入支持无音轨视频。任务可取消，失败时显示具体步骤或依赖错误。原媒体和已有字幕文件保持原样。

源文件已登记在媒体库且开启字幕索引时，将本次生成的字幕同步至原条目，保留平台及手工字幕来源。生成的视频副本可从定位文件入口在媒体库中另行导入。

## 方案

- **转写**。FFmpeg 提取 16 kHz 单声道 PCM WAV，使用本机 `whisper-cli` 和多语言模型生成 SRT。配置取自启动环境变量 `VESPER_WHISPER_CLI` 和 `VESPER_WHISPER_MODEL`。
- **翻译**。向本机 Ollama 的 `127.0.0.1:11434` 发送分批字幕文本，使用 JSON Schema 保持逐条对应。模型取自 `VESPER_SUBTITLE_TRANSLATION_MODEL`，使用已安装的本地模型。拒绝云模型和 HTTP 重定向。音轨由本机 Whisper 读取，翻译运行在本机。
- **导出**。SRT 保持原时间轴，双语每条先译文后原文。软字幕输出 MKV，复制视频、音频及原有字幕轨。硬字幕输出 H.264/AAC MP4，通过 FFmpeg 的字幕滤镜渲染，Windows 使用支持中文的微软雅黑。暂存文件在作业结束后清理。
- **作业**。桌面调用沿用 FFmpeg 工具入口，作业 ID 用于取消和进度。Agent 接口沿用 Vesper 现有回环 HTTP 服务和 Bearer Token。Agent 请求只接受 Vesper Agent 已完成的下载 ID，由服务端解析源文件。桌面可直接处理用户选取的本地文件。

外部接口参考 [whisper-cli 参数](https://github.com/ggml-org/whisper.cpp/tree/master/examples/cli)、[Ollama Generate API](https://docs.ollama.com/api/generate) 和 [FFmpeg 滤镜文档](https://ffmpeg.org/ffmpeg-filters.html)。

## 开发顺序与验收

1. 实现字幕解析、翻译校验、转写与导出服务。用替身验证失败和取消，用 FFmpeg 验证生成的媒体容器。
2. 连接媒体处理页和媒体库索引。验证本地选择、导出、任务进度，以及现有媒体工具回归。
3. 增加 Agent REST 和 CLI。验证已完成下载的提交、状态与取消，验证非法或未完成的下载不可提交。
4. 运行单元测试、Lint、域名扫描和 Electron UI 冒烟。使用录音样本验证模型可用时的实际转写与翻译，记录可复现的本机配置与结果。

## Agent 契约

`POST /api/v1/subtitles` 接受 `{downloadId, mode?, output?, language?}`，返回 `202`。`mode` 可为 `original`、`translated`、`bilingual`，默认为 `original`。`output` 可为 `srt`、`soft`、`hard`，默认为 `srt`。`language` 默认为 `auto`，也可传 Whisper 语言代码。`GET /api/v1/subtitles/{id}` 查询，`DELETE /api/v1/subtitles/{id}` 请求取消。

响应 data 包含 `id`、`state`、`phase`、`percent`、`result`、`error`。状态为 `running`、`complete`、`error` 或 `canceled`。完成时 `result` 包含 `subtitlePath`、`videoPath` 和可选 `warning`。状态保留在当前 Vesper 会话内。CLI 对应 `subtitle-submit`、`subtitle-status`、`subtitle-wait`、`subtitle-cancel`。
