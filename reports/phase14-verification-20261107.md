# 第 14–15 节实施验证报告

日期：2026-11-07  
范围：去授权、去原作者服务器依赖、自写界面接管原付费功能。详细说明见 `reports/UI-功能分析与界面优化方案.md` 第 14、15 节。

## 结果

| 验证 | 结果 |
|---|---|
| 测试 | `npm test`：191/191 通过 |
| 授权代码 | `license.js`、`license-window.js` 已移出源码；授权 IPC 通道 0 个 |
| IPC | 119 个通道全部可调用，无缺失服务崩溃 |
| 原作者域名 | 发布源码 95 个文件、打包目录：0 处（`node tools/check-no-original-hosts.js`） |
| 运行时网络 | 完成五个页面切换与媒体处理，Chromium netlog 中 `*.stacher.io` / Patreon 请求 0 次 |
| 无授权启动 | 无 `license.lic` 的全新数据目录可正常进入自写界面 |
| 媒体库 | 已配对设备可访问；未配对 401；不再出现 402 |
| 媒体转换 | `clip-converted.mp4` 生成并作为新条目入库 |
| 媒体裁剪 | `clip-trim.mp4` 生成，进度 100% |
| 打包 | `app/dist-verify/win-unpacked` 与 portable 包生成成功；不含原版界面、授权模块、`*-bak` |

## 未完成

- 正式 `app/dist` 仍被运行中的旧实例锁定，需要关闭该实例后执行 `npm run dist`。
- 下载解析预览、批量导入、字幕检索跳转、处理结果来源关联、GIF/音频/修复实机验收、截图验收。

## 备份

- `backend-backup/phase14-step1`：主进程去授权与测试调整前。
- `backend-backup/phase14-step2`：自写界面改版前。
- `backend-backup/phase14-step2b`：媒体库事件与处理入库修正前。
- `backend-backup/phase14-step3`：默认入口切换前。
- `reports/UI-功能分析与界面优化方案.md.bak-before-sec14`：第 14 节前的方案备份。
