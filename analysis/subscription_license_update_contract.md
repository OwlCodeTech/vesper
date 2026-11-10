# 订阅、许可证与更新契约（第一版）

## 订阅

文件：`~/.stacher/subscriptions/subscriptions.json`

每个订阅至少有：

```text
id, url, name, configuration, interval, intervalUnit,
lastDownload, isPaused, archive
```

`archive` 在新增时设置为 `~/.stacher/subscriptions/<id>`。

### 到期计算

```text
elapsed = now - lastDownload
period = interval * 60000 * unitFactor
unitFactor: minutes=1, hours=60, days=1440
```

`checkForDueSubscriptions` 使用：

```text
elapsed > period      -> due
elapsed > period / 4  -> stale
otherwise             -> uptodate
```

只有 `state == due && isPaused == false` 的订阅会被返回用于自动下载。

`getSubscriptions` 使用更宽松的 stale 阈值：

```text
elapsed > period      -> due
elapsed > period / 2  -> stale
otherwise             -> uptodate
```

检查间隔为 5 分钟。应用启动后注册 `subscription:get`，并发送 `subscriptions:loaded`；到期时发送 `subscriptions:due`。

### 导入校验

必须是数组，且每个元素都有 `id`、`url`、`name`。导入后先复制原文件，再反序列化并返回订阅列表。失败时显示错误对话框。

### 导出

弹出保存对话框，默认文件名为 `Stacher7_Exported_Subscriptions.json`，直接复制原 JSON 文件。

## 许可证

本地路径：`~/.stacher/license.lic`

许可证管理器维护：

- 许可证服务器地址：`license.stacher.io`
- 本机指纹：`node-machine-id`
- license key
- 激活监听器
- 公钥缓存
- 定时校验
- 当前许可证对象

IPC：

- `license:activate`：激活并发送 `license:updated` 或 `license:error`
- `license:get`：校验并发送 `license:updated` 或 `license:error`
- `license:openKeyWindow`：打开独立激活窗口

激活窗口加载 `license.stacher.io`，监听控制台中的 `LICENSE KEY:` 前缀，提取 key 后回调激活。窗口参数：800x900、sandbox、contextIsolation、nodeIntegration=false。

判定 `premium` 的条件：

```text
license.premiumActive || license.isTrialActive
```

服务端签名和授权策略不在安装包内，复刻时只能恢复客户端协议、状态和错误处理，不能伪造授权。

## 更新

使用 Electron `autoUpdater` 和 Squirrel：

- 启动后立即检查一次，10 秒后再检查。
- 之后每 60 分钟检查。
- `stacher:quit_and_install` 调用 `quitAndInstall()`。
- 下载完成后广播 `stacher:update_downloaded`。
- Windows 支持 Squirrel 安装/更新/卸载/旧版本事件。
- Linux 更新通过下载 deb 后调用 `pkexec dpkg -i`。

不可直接复刻的外部部分：Stacher 更新服务器、发布通道和签名策略。复刻版应提供可配置的更新源，并默认关闭真实更新。

## 待验证

- 订阅自动下载触发后如何选择配置和任务参数。
- 许可证的服务端响应结构、过期判断和离线宽限。
- 网络失败、损坏 JSON、重复 ID、无网络时更新的行为。
- macOS 和 Linux 更新分支的完整副作用。
