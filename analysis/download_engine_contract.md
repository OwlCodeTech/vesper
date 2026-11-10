# 下载引擎与队列契约（第一版）

## 入口

渲染器不直接拼命令行，而是由当前配置生成三组参数：

- `args`: yt-dlp 参数
- `metadata_args`: 只用于格式/播放列表/视频 URL 探测的参数
- `prescript`: `[executable, ...arguments]`
- `postscript`: `[executable, ...arguments]`

渲染器调用：

```text
window.API.download(url, args, metadataArgs, configuration, simulate, prescript, postscript)
```

主进程处理器构造 `DownloadTask` 并交给 `DownloadQueue.addDownload(task)`。

## 任务输入

从 `ytdlp:download` 处理器可见的参数顺序：

```text
url,
arguments,
metadataArguments,
configuration (= default-configuration),
simulate (default false),
prescript (optional array),
postscript (optional array)
```

任务 ID 使用 UUID v4。URL 的 SHA-256 作为 `hash`。任务包含：

```text
state, sub_state, metadata, status, arguments, META_DATA_ARGS,
libraryItem, lastSeenUrl, log, yt_pid, active_error,
prescript, postscript, listeners
```

## 状态机

已观察到的状态：

```text
ready
preprocessing
downloading
paused
canceled
persisting
complete
error
```

子状态包括：

```text
downloading_video
downloading_comments
```

启动顺序：

1. 计算 URL hash，记录日志并通知 `download`。
2. 如果存在 prescript，先执行；失败则进入 `error` 并中止。
3. 元数据缺失时执行元数据探测。
4. 标题为空时设为 `Unknown`。
5. 暂停或取消状态直接中止。
6. 执行 yt-dlp 下载。
7. 如果启用付费库索引，进入 `persisting` 并等待持久化任务。
8. 成功进入 `complete`；失败进入 `persisting` 后进入 `error`。
9. 最终执行 postscript，替换 `$url`、`$filename`、`$title`、`$output_directory`、`$error`。

## 暂停、取消、重启

- 暂停：向子进程依次发送 `SIGINT`，必要时 300 ms 后 `SIGTERM`，再 500 ms 后 `SIGKILL`；移除 `--no-continue` 和 `--force-overwrites`，追加 `--continue`。
- 取消：停止任务并标记 `canceled`。
- 重启：清空错误，重新开始。
- 恢复：把状态置为 `ready`，由队列调度器重新启动。
- 带覆盖重启只允许 `--format` 和 `--cookies-from-browser`，后者会同时进入元数据参数。

## 队列

`DownloadQueue` 默认：

- 每秒执行一次调度。
- 默认最大并发数为 8。
- 只启动 `ready` 状态的任务。
- `downloading` 与 `preprocessing` 计入并发。
- 完成后可选自动清除。
- 所有任务为 complete/canceled/error/paused 时停止睡眠阻塞并发送“All downloads complete”通知。
- 总进度为未结束任务的平均百分比；没有进行中的任务时为 -1。

## 元数据与事件

任务输出给渲染器的状态包含：

```text
metadata, sub_state, hash, file_count, playlist_items, status, state, log
```

渲染器通过 `onDownloadStatus` 接收单个任务变化，通过 `getDownloadState` 获取整个队列。

事件包括：

```text
download, change, complete, pause, cancel, error,
playlist_item_complete, entries_parsed
```

## yt-dlp 参数来源

渲染器从配置项生成参数。布尔项开启时加入 `argument`；带值项加入 `argument` 和值；满足 `requires_config` 时才包含；`include_in_metadata_fetch` 决定是否同时进入元数据参数。

下载区间会改写输出模板，把 `section_start/section_end` 插入输出文件名。

## 待验证

- 每个具体 yt-dlp 参数的实际生成矩阵。
- 进度正则和百分比/速度/ETA 字段的边界情况。
- 播放列表、字幕、自动字幕、精灵图和库索引的副作用。
- 真实子进程退出码与错误分类。
- 配置缺失、暂停、取消和重启的竞态。

