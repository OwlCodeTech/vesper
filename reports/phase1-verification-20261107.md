# 第一阶段（精准清理）验证报告

日期：2026-11-07  
依据：`reports/UI-功能分析与界面优化方案.md` 第 8.2 节与第 11 节验收标准  
范围：仅第一阶段"默认界面精准清理"，未重写下载引擎，未改动主进程业务代码。

## 1. 修改文件与内容

| 文件 | 修改内容 |
|---|---|
| `app/src/renderer-original/assets/index-BkOohm1T.js` | 1) 默认主题主色数组 10×`#FF306E` → 蓝色色阶（索引6=`#2563EB`）；2) 删除工具菜单"Donate to Stacher"项及相邻分隔线；3) 页脚评分/反馈组件卸载（`i.jsx(e3e,{})`→`null`，反馈轮询随挂载停止）；4) 卸载远程通知横幅 pBe 与状态信标 mBe；5) 空状态组件 hy 重建：移除捐助按钮、远程狐狸图（`/status/landing/`）、20vh 占位、内嵌版本/更新日志，改为"添加第一个下载"标题+说明+"粘贴链接"按钮（读剪贴板填入上方输入框，失败有提示）+媒体库历史入口；6) 新增中性说明组件 PzQ 替换设置面板 2 处 `Upgrade to Premium` 营销卡片挂载；7) 媒体库授权过期状态的 "Continue Supporting Stacher!" 升级引导改为中性"查看授权状态"（打开设置）；8) 关于面板新增"打开更新日志"按钮（原空状态功能迁入）；9) 主输入框新增 `stacher:paste-url` 事件监听，接收空状态粘贴按钮的链接 |
| `app/src/renderer-original/assets/zh-BO_rvAU_.js` | 新增 6 条中文字符串（空状态标题/说明/按钮、剪贴板失败提示、授权说明、查看授权状态） |
| `app/src/renderer-original/assets/index-DiSDVuKD.css` | `:root{--accent-color}` 由 `#ff6f61` → `#2563EB` |
| `app/src/renderer-original/assets/phase1-overrides.css` | 新增统一样式覆盖层：Segoe UI/雅黑字体栈、细滚动条、:focus-visible 蓝色焦点环、code/pre 可选中 |
| `app/src/renderer-original/index.html` | 接入覆盖层样式表 |
| `app/src/mobile/index.html` | `--accent:#ff4d94` → `#2563EB` |
| `app/src/renderer/app.js` | 阶段2基础：修复文档 9.1 接口不匹配（loadConfigQuiet、媒体库事件适配、稳定节点更新、日志/播放窗口路由） |
| `app/package.json` | test 脚本补 `--test-force-exit`（历史报告同款），修复测试进程不退出问题 |

营销内容删除清单：空状态捐助、工具菜单捐赠、Rate Stacher 评分组件挂载、反馈聊天/回复入口挂载（反馈轮询随挂载停止）、远程通知横幅、状态信标、Upgrade to Premium 卡片挂载×2、Continue Supporting Stacher! 升级引导。  
保留项：SponsorBlock、收藏/点赞数模板字段、EULA 与授权页功能语义、更新可用提示（uhe）、首次启动向导、播放器/日志窗口（无粉色硬编码）。

## 2. 验证结果

| 验证项 | 结果 |
|---|---|
| 11.1 视觉与内容 | 锚点清零复查全部通过（`#FF306E`/`Donate to Stacher`/`Click To Donate`/`i.jsx(e3e`/`i.jsx(pBe`/`i.jsx(mBe`/`i.jsx(RP,{})`/`Continue Supporting Stacher!` = 0）；CSS/移动端 accent 已换蓝 |
| 语法 | 打包 JS 与 zh 语言包 `node --check`（.mjs）通过 |
| 测试 | `npm test` 197/197 通过（1.6s，`--test-force-exit`） |
| 冒烟启动 | 应用可启动，无渲染端 JS 异常；唯一报错为用户已开实例占用的 `SqliteError: database is locked`（环境冲突，非本次改动） |
| 残留说明 | `Rate Stacher`/`Upgrade to Premium` 字符串仍存在于已卸载组件的死代码中（不可达，无渲染路径）；EULA 文本含 Patreon 为法律条款内容，保留 |

## 3. 主题迁移（文档 9.4）

- 存储的 `themeName="Default"` 直接解析为新蓝色 fpe，无需数据迁移。
- 自定义主题经 `theme` localStorage JSON 保留原样，可选恢复默认。
- 明暗模式键 `mantine-color-scheme-value` 未触碰。

## 4. 待用户验证（需真实窗口）

文档 11.4 截图清单需在真实窗口采集：空下载页、正在下载、失败任务、设置→关于、最小尺寸窗口、播放器/日志窗口。本次无桌面截图通道，未做视觉逐页审计；建议用户重新启动应用后对照第 11 节验收表抽查。

## 5. 备份与回滚

修改前的原文件备份在原路径加 `.phase1-bak` 后缀（打包 JS、zh、CSS、移动端 HTML）。回滚 = 用备份覆盖回原文件名。`tools/edits/` 保存了全部编辑锚点对，可复现修改过程。

## 6. 打包产物验证

- `npm run dist`（electron-builder portable, maximum 压缩）构建成功。
- win-unpacked 内资源校验：主包 `#FF306E`=0、`Donate to Stacher`=0、zh 新增条目在、phase1-overrides.css 已入包、主题蓝色色阶仅索引6为 `#2563EB`（色阶设计正确）。
- `dist/win-unpacked/Stacher.exe` 启动冒烟通过（仅环境性 SQLite 锁提示，无渲染端异常）。
- 便携包已重新生成（19:04）：旧包被占用的问题消除后 `npm run dist` 成功完成（exit 0），`app/dist/Stacher-7.1.13-Portable.exe`（99,417,281 字节）即为含本次清理的新版本。

## 7. 第二轮修复（实际界面验证后追加）

用户实机启动后发现的问题与修复（2026-11-07 晚）：

| 问题 | 根因 | 修复 |
|---|---|---|
| 全部 11 个二进制资源无法解码（空状态 logo 显示 alt 文本） | 重构期间所有 PNG/GIF/TTF 文件头被多塞 2 个垃圾字节 | 剥离前置字节，恢复正确魔数（备份 .corrupt-bak） |
| 标题栏左上角红色爱心 ✗ | 授权服务器连接失败状态图标 `Nse`(HeartX) `color:"red"` | 改中性灰，悬停说明与点击重试保留 |
| 设置页每个配置行的红色渐变参数徽章 | `gradient:{from:"red",to:"grape"}` | 改 `from:"gray",to:"dark"` |
| 设置 Tab 上紫粉渐变 "Premium" 徽章 | `Y8` 组件（purple→pink）3 处挂载 | 卸载挂载（Theme/Library Tab、播放菜单分享项） |
| 配置切换下拉中 Default 项粉色高亮 | `color:...?"pink":void 0` ×2 | 改 "blue" |
| 订阅页大标题 "Subscriptions" 亮粉色 | SVG 组件 VFe 13 处 `fill:"#ed316e"` | 改 `var(--mantine-primary-color-filled)`，明暗模式自动跟随 |

语义保留：输出目录校验失败的红字红框（真实错误状态）、订阅页"请先创建配置！"红色警告（阻塞提示）、离线徽章、Mantine red 色板变量。

实机截图验证：空状态 logo 正常显示、标题栏图标灰色、设置徽章中性灰、订阅标题主题蓝。测试回归 fail 0。

## 8. 遗留说明

- 品牌 logo（48px 小狐狸脸）本身含粉色像素，作为品牌小标识保留在空状态与关于页；如需彻底去粉可替换为中性图标。
- 本机授权服务器不可达（可能因代理环境），标题栏会一直显示灰色爱心 ✗ 图标，悬停有说明，不影响功能使用。
- 设置 → 常规的 `~/Downloads/` 目录校验失败红字为原有行为（`~` 在 Windows 不展开），非本次改动引入。
