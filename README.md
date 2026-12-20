# dsh-done-notify

> DeepSeek Harness 对话完成后的 Windows 系统通知插件（host-only）。

[![Platform](https://img.shields.io/badge/Platform-Windows%2010%2F11-0078D4?logo=windows&logoColor=white)](#环境要求)
[![DSH Plugin](https://img.shields.io/badge/DSH-plugin-4D6BFE)](#安装)
[![Release](https://img.shields.io/github/v/release/xjunrao-ux/dsh-done-notify)](https://github.com/xjunrao-ux/dsh-done-notify/releases)
[![License](https://img.shields.io/github/license/xjunrao-ux/dsh-done-notify)](LICENSE)
[![Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)](#最小权限设计)
[![Permissions](https://img.shields.io/badge/permissions-minimal-brightgreen)](#最小权限设计)
[![Tests](https://img.shields.io/badge/tests-27%20passing-brightgreen)](#开发与测试)

一个宿主端（host-only）DeepSeek Harness 插件：当一次对话回合结束、agent 回到空闲状态时，通过 Windows 系统通知中心弹出一条 Toast，显示**会话标题**、**结束原因**和**回复摘要**。

**设计前提是最小权限**：纯 host-only、无客户端/页面代码、仅使用 `agents` + `sessions` 两个服务且只做只读调用、零 npm 依赖、不联网、不读写用户文件、不落盘、无需管理员权限；唯一的外部系统调用是用系统自带的 Windows PowerShell 5.1 发送一条本地 Toast。详见[最小权限设计](#最小权限设计)。

适合在后台跑长任务、多会话并行、或切到别的窗口工作时使用——不用盯着 DSH 界面，也能第一时间知道对话已经结束。

```text
┌──────────────────────────────────────────────────────────────┐
│ DeepSeek Harness                                      now    │
│ 写一个通知插件 · 已完成                                       │
│ 插件已经写好并安装完成，本轮结束后你会收到通知。              │
└──────────────────────────────────────────────────────────────┘
```

## 目录

- [功能特性](#功能特性)
- [最小权限设计](#最小权限设计)
- [触发规则](#触发规则)
- [环境要求](#环境要求)
- [安装](#安装)
- [配置](#配置)
- [工作原理](#工作原理)
- [项目结构](#项目结构)
- [开发与测试](#开发与测试)
- [隐私与安全](#隐私与安全)
- [故障排查](#故障排查)
- [已知限制与后续规划](#已知限制与后续规划)
- [更新日志](#更新日志)
- [English (short)](#english-short)

## 功能特性

- **最小权限**：纯 host-only、无页面/客户端注入；不联网、不写用户文件、不落盘、无需管理员权限；零 npm 依赖；只读监听事件，不碰会话与 agent。详见[最小权限设计](#最小权限设计)。
- **对话结束即提醒**：监听 DSH 宿主事件，agent 真正空闲时弹出系统通知；不轮询、不打扰执行中的工具调用。
- **通知内容实用**：会话标题 + 结束原因 + 最后一条助手回复摘要（例如完成、出错、达到长度上限）。
- **体感「安静」**：默认只在根对话完成时通知，子代理不打扰；默认对用户取消（`aborted`）不通知；出错时通知并显示错误信息。
- **防抖 + 二次确认**：结束后的短暂等待窗口内若又有新消息排队或 agent 重新运行，则取消本次通知；每轮结束只通知一次。
- **失败不影响对话**：Toast 由独立的隐藏 PowerShell 进程发送，失败只在插件日志记录 warning，不会影响 DSH 或对话流程。
- **零第三方依赖、不联网、不写会话数据**：纯 ESM JavaScript + 系统自带 PowerShell 5.1 / WinRT。
- **可配置**：语言（中文/英文）、标题、摘要开关与长度、是否通知子代理/出错/取消、提示音、AppID、防抖时长。
- **可测试**：27 个 `node:test` 单元测试 + 可手动触发的真实 Toast 冒烟测试。

## 最小权限设计

插件的全部能力都围绕「只读事件 + 发一条本地通知」这一件事，不需要也不申请任何额外权限：

| 能力 / 权限 | 是否使用 | 说明 |
| --- | --- | --- |
| 管理员 / UAC | ❌ 否 | 以普通用户权限运行；不注册 Windows 服务、计划任务或开机启动，不改注册表，不要求提权 |
| 宿主服务注入 | 仅 2 个服务 | `inject = ['agents', 'sessions']`；只监听 `session/event`、`session/disposed`、`agent/status` 三个事件，只读 `agents.roots()`、`agents.get()`、`session.events`、`inbox.hasPending` |
| 会话 / 模型 / 工具 | ❌ 否 | 不调用 `session.append`，不触发模型、工具或子代理，不改写任何会话历史 |
| 网络访问 | ❌ 否 | 插件代码不发起任何网络请求；PowerShell 脚本不下载、不加载远程内容 |
| 文件读写 / 持久化 | ❌ 否 | 不读写用户文件、不写临时文件、不落盘；折叠状态仅保存在内存，会话销毁或插件卸载即清理 |
| 第三方依赖 | 0 | 纯 ESM JavaScript + Windows 自带 PowerShell 5.1 与 WinRT；无需 `npm install` |
| 页面 / 客户端注入 | ❌ 否 | 无 client bundle、无 DOM/UI 操作、不需要浏览器通知授权、不需要页面在前台；基于宿主事件而非页面通知 API |
| 系统调用 | 仅 `powershell.exe` | `-NoProfile -NonInteractive`、隐藏窗口、固定包内脚本 `lib/toast.ps1`、12 秒超时；`-ExecutionPolicy Bypass` 只作用于该子进程，不修改系统执行策略 |
| 系统通知权限 | 仅用户级通知开关 | 只受 Windows「通知」设置与勿扰模式控制；不申请其他系统权限 |
| 数据保留 | 最小化 | 内存中只保留会话标题、首个用户问题、最后一条助手回复与结束原因；不上报、不另写日志文件（仅通过宿主 `ctx.logger` 输出简短状态） |

需要时可以设 `enabled: false` 或在插件管理中禁用，随时关闭通知而不影响对话。

## 触发规则

```mermaid
flowchart LR
    A["session/event<br/>标题 · 用户消息 · 助手回复 · turn/end"] --> B[折叠会话状态]
    C["agent/status → idle"] --> D[防抖等待 debounceMs]
    D --> E{"仍空闲？无排队消息？<br/>endSeq 未变且未通知？"}
    E -- 是 --> F[生成 Toast XML]
    E -- 否 --> G[取消/丢弃本次]
    F --> H[PowerShell 5.1 + WinRT<br/>ToastNotificationManager.Show]
```

- 监听宿主事件 `session/event`，为每个会话折叠状态：标题（`session/title`）、首个用户问题（`user/message`）、最后一条助手回复（`assistant/message`）、最近一次 `turn/end` 的结束原因；监听 `agent/status`，在 agent 回到 `idle` 时触发。
- 只有根 agent（`ctx.agents.roots()`）会触发通知；子代理默认不通知（可用 `includeSubagents` 打开）。
- 一次结束只通知一次：有一个防抖窗口（`debounceMs`，默认 400ms）。窗口内若 agent 又开始新一轮（`running`）、收件箱仍有排队消息（`inbox.hasPending`）、或会话被销毁，则取消本次通知并等待下一次结束。
- 插件加载/热重载时会从 `session.events` 重建状态，但只对之后发生的 `idle` 转换触发通知，**不会补发历史通知**。

结束原因处理：

| `turn/end` 原因 | 默认是否通知 | 通知状态文字（zh / en） | 开关 |
| --- | --- | --- | --- |
| `completed` 正常完成 | 是 | 已完成 / Completed | — |
| `max-tokens` 达到长度上限 | 是 | 达到长度上限 / Max tokens reached | — |
| `blocked` 被阻止 | 是 | 已阻止 / Blocked | — |
| `error` 出错 | 是，显示错误信息 | 出错 / Error | `notifyOnError` |
| `aborted` 用户取消 | 否 | 已取消 / Cancelled | `notifyOnAbort` |
| 其他 / 未知 | 否 | 已结束 / Ended | — |

通知的三行内容：

1. `title`（默认 `DeepSeek Harness`）
2. `会话标题 · 状态文字`：会话标题优先取 `session/title`，没有则回退到首条用户消息（截断到 40 字符），仍为空则显示 `新对话` / `New conversation`
3. 回复摘要（`preview: true` 时）：最后一条助手回复的纯文本，折叠空白并截断到 `previewLength` 个字符（默认 80，超出加 `…`）；`error` 且带错误信息时显示 `出错：<消息>`；`preview: false` 时只显示前两行

## 环境要求

- **操作系统**：Windows 10 / Windows 11（依赖系统自带的 Windows PowerShell 5.1 与 WinRT `Windows.UI.Notifications`）
- **宿主**：DeepSeek Harness 桌面版（Windows）。已在 `dsh-desktop 0.2.0-rc.2`、Windows 11、Node.js 24.18.0 环境验证
- **运行时依赖**：无第三方 npm 依赖；不需要单独安装 Node.js（使用 DSH 内置运行环境）
- **开发/测试**：Node.js ≥ 20（内置 `node:test`，无需 `npm install`）

## 安装

插件不通过 npm 发布，提供两种安装方式；推荐方式 A，装完重启 DSH 即可。

### 方式 A：从 GitHub 源安装（推荐，桌面版）

```powershell
dsh plugin --profile desktop add github:xjunrao-ux/dsh-done-notify
```

- 该命令会在 `desktop` profile 中把 `@local/dsh-done-notify` 加为 GitHub 源依赖，并写入 `dsh.profile.bundles`，随后由 DSH 应用 `cordis.patch.yml` 插入默认插件行。
- 安装完成后重启 DSH 桌面端。若终端找不到 `dsh`，可直接执行 DSH 安装目录下的 `resources\runtime\cli\bin\dsh.cmd plugin --profile desktop add github:xjunrao-ux/dsh-done-notify`。
- 插件在 DSH 插件目录 `awesome-dsh-plugin` 中归入 `notify` 分类；在目录索引同步完成前，上面的 `github:` 命令始终可用。

> 目录收录信息：仓库 [xjunrao-ux/dsh-done-notify](https://github.com/xjunrao-ux/dsh-done-notify) · 分类 `notify`。

### 方式 B：本地目录安装（开发 / 离线）

1. 获取代码：

```powershell
git clone https://github.com/xjunrao-ux/dsh-done-notify.git
```

也可以从 [Releases](https://github.com/xjunrao-ux/dsh-done-notify/releases) 下载 `dsh-done-notify-v1.0.0.zip` 并解压。记住插件目录的**绝对路径**（示例：`D:\plugins\dsh-done-notify`）。

2. 在 DSH 中通过插件管理器安装，或直接让 DSH Agent 调用 `plugin_manager` 工具：

```yaml
action: install_bundle
target: D:\plugins\dsh-done-notify   # 插件目录的绝对路径
```

安装过程会：

- 把该目录以 `link:<绝对路径>` 的形式加入当前 profile 的依赖；
- 把 `@local/dsh-done-notify` 加入 profile 的 `dsh.profile.bundles`；
- 应用包内 `cordis.patch.yml`，插入 `id: dsh-done-notify` 的插件行（带默认配置）。

### 确认生效

- 在 DSH 的插件/配置列表中应能看到 `include:dsh-done-notify`（`@local/dsh-done-notify`），状态为启用/active；
- 宿主日志中应出现 `dsh-done-notify` 的 `ready (locale=…, appId=…, debounce=…ms)`；
- 新 bundle 通常通过 HMR 立即生效；如未生效，重启 DSH 桌面端；
- 在任意一个对话里发条消息，完成后即可看到通知。

### 卸载 / 临时关闭

- 临时关闭：配置里设 `enabled: false`，或在 `plugin_manager` 中禁用 `dsh-done-notify` 插件行；
- 卸载：在插件管理器 / `plugin_manager` 中移除 `@local/dsh-done-notify` bundle。

## 配置

在 profile 的 `cordis.patch.yml` 中按 `id: dsh-done-notify` 覆盖配置。默认 profile 为 `desktop`：

```text
%USERPROFILE%\.dsh\profiles\desktop\cordis.patch.yml
```

（若设置了 `$DSH_HOME`，则位于 `$DSH_HOME\profiles\<profile>\cordis.patch.yml`。）

```yaml
- id: dsh-done-notify
  config:
    preview: false       # 不显示回复摘要
    notifyOnAbort: true  # 取消时也通知
    locale: en           # 英文文案
```

只写想覆盖的字段即可，未写出的字段使用代码默认值。保存后按 DSH 提示重载配置或重启 DSH 使配置生效。

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `enabled` | `true` | 总开关；关闭后不弹通知 |
| `locale` | `zh` | 通知文案语言：`zh` / `en`（其他值按 `zh` 处理） |
| `title` | `DeepSeek Harness` | Toast 第一行（粗体标题，最多 60 字符） |
| `preview` | `true` | 是否显示回复摘要（第三行）；关闭后只显示两行 |
| `previewLength` | `80` | 摘要最多保留的字符数（按 Unicode 码点截断，超出以 `…` 结尾，范围 10–240） |
| `includeSubagents` | `false` | 子代理结束时是否也通知 |
| `notifyOnError` | `true` | 对话出错时是否通知 |
| `notifyOnAbort` | `false` | 用户取消时是否通知 |
| `sound` | `true` | 是否播放 Windows 默认通知音（关闭则发送静音 Toast） |
| `appId` | `com.deepseek.dsh` | Toast 的 AppUserModelID；DeepSeek Harness 的开始菜单快捷方式注册了该 ID，通知会以应用名义出现。若该 ID 不可用，脚本自动回退到 Windows PowerShell 的 AUMID |
| `debounceMs` | `400` | 结束后的等待时间（毫秒，范围 0–5000） |

## 工作原理

- **只监听事件，不轮询**：`session/event` 是持久化事件日志的事实来源；`agent/status` 的 `idle` 表示 agent 真正跑完（非 `whenIdle()` 语义）。不修改会话日志，也不向会话追加事件。
- **内存态状态机**：每个会话的状态保存在插件进程内存中，首次需要时从 `session.events` 重放构建；`session/disposed` 或插件 effect 销毁时清理，不落盘。
- **防抖后的严格复核**：`idle` 后等待 `debounceMs`，再确认 agent 仍存活且 `status === 'idle'`、`inbox.hasPending === false`、`lastEndSeq` 未变化且尚未通知，才真正发送；发送失败会回滚去重标记，允许后续重试。
- **PowerShell + WinRT 发送**：`lib/notify.js` 通过隐藏窗口的 `powershell.exe`（`-NoProfile -NonInteractive -ExecutionPolicy Bypass -File toast.ps1 -PayloadBase64 …`）执行 WinRT `ToastNotificationManager`。XML 与 AppID 以 base64 编码的 UTF-8 JSON 传参，避免中文/引号/命令行的编码与转义问题；12 秒超时；`$ProgressPreference='SilentlyContinue'` 去掉 CLIXML 噪音。
- **AUMID 回退**：先以 `com.deepseek.dsh` 发送；若 `Show()` 抛出异常，自动回退到 PowerShell 的已注册 AUMID `{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe`。
- **错误隔离**：所有事件监听器都包在 try/catch 中；Toast 失败的异常只被记录为 warning，不会向宿主冒泡。
- **纯函数格式化**：配置归一化、原因映射、文本提取、码点安全截断、XML 转义都是无副作用的纯函数，便于单测。

## 项目结构

```text
dsh-done-notify/
├─ package.json          # bundle manifest：name/exports/files/icon/dsh.bundle.patch
├─ cordis.patch.yml      # 插入 id: dsh-done-notify 的默认配置行
├─ index.js              # Cordis 宿主插件入口：事件监听、防抖、复核、去重、资源清理
├─ icon.svg              # 插件图标（铃铛 + 对勾）
├─ lib/
│  ├─ format.js          # 默认配置、归一化、原因映射、文本截断与 XML 转义、Toast XML 构建
│  ├─ state.js           # session/event 状态折叠与日志重放
│  ├─ notify.js          # 启动 PowerShell 进程发送 Toast（base64 UTF-8 JSON 载荷）
│  └─ toast.ps1          # WinRT ToastGeneric 通知 + AUMID 回退
├─ locale/
│  ├─ zh.json            # 中文元数据（插件管理器展示用）
│  └─ en.json            # 英文元数据
├─ test/
│  ├─ format.test.mjs    # 13 个格式化/状态纯函数测试
│  ├─ plugin.test.mjs    # 14 个事件驱动/防抖/容错测试（stub Toast）
│  └─ toast-smoke.mjs    # 手动冒烟：发送一条真实 Toast
└─ README.md
```

## 开发与测试

无需安装依赖，在项目根目录直接运行：

```powershell
# 单元测试（27 项：格式化、事件折叠、防抖、去重、过滤、错误隔离等）
node --test test/format.test.mjs test/plugin.test.mjs

# 发送一条真实 Toast 验证通知通道（会真的弹通知）
node test/toast-smoke.mjs
```

测试通过 `createApply(stubToast)` 注入假的 Toast 实现和假的 Cordis context，覆盖：

- 默认配置与范围钳制、`en`/`zh` 归一化、原因类型映射
- 文本提取（字符串、`text` 块、忽略 `tool-call` 等非文本块）、空白折叠、代理对安全截断、XML 转义、Toast XML 与静音
- 中文/英文/错误/回退摘要/关闭摘要等文案
- 会话标题、首条用户问题、助手回复、`turn/end` 原因与 `error` 消息的折叠及日志重放
- 根 agent 通知、子代理过滤、取消/出错开关、忙碌/排队不通知
- 运行中取消定时器、重复 `idle` 去重、新一轮 `turn/end` 覆盖旧定时器
- 从 `session.events` 重建状态、无 `turn/end` 不通知、Toast 失败回滚与重试、会话销毁、effect 销毁、畸形载荷不抛出

真实 Toast 冒烟测试会调用 `test/toast-smoke.mjs` 中的 `showToast`，成功时打印 `toast sent: heading=通知自检 · 已完成`；需要 Windows 通知权限已开启。

## 隐私与安全

整体权限对照见[最小权限设计](#最小权限设计)。要点：

- **零第三方依赖**，无 `npm install`，不存在供应链风险面；
- **不联网**：插件代码不发起任何网络请求；
- **不写会话数据**：不调用 `session.append`，不改写 DSH 会话文件，仅在内存中保存折叠后的展示状态；
- **本地进程调用**：唯一的外部调用是启动本机 `powershell.exe` 执行包内 `lib/toast.ps1` 发送系统通知；不加载用户 PowerShell profile、不下载或执行远端脚本；
- **无持久化**：去重与状态映射仅存在于内存，重启即清空；
- **无需管理员权限**：不注册服务、计划任务或开机启动，不改注册表，不改系统执行策略（`-ExecutionPolicy Bypass` 仅对本次子进程生效）。

## 故障排查

| 现象 | 排查方向 |
| --- | --- |
| 没弹通知 | 检查 Windows「设置 → 系统 → 通知」是否允许 `DeepSeek Harness`（或 Windows PowerShell），并确认未开启「专注助手 / 勿扰模式」；通知会进入通知中心历史，可在通知中心查看。确认插件行 `include:dsh-done-notify` 处于 active，且配置 `enabled: true`。 |
| 通知以 `Windows PowerShell` 名义出现 | `com.deepseek.dsh` 当前系统未注册为开始菜单快捷方式 AppID，脚本已自动回退；可用 `Get-StartApps` 查看本机实际注册的 AppID，并写入配置 `appId`。 |
| 通知没有弹出但日志有 `notified` | 可能是系统通知被关闭、被专注助手拦截、或通知横幅弹窗被系统策略禁止；去通知中心查看是否已静默入册。 |
| 想临时关闭 | 配置 `enabled: false`，或在插件管理中禁用 `dsh-done-notify` 插件。 |
| 想确认插件是否加载 | 在宿主日志中搜索 `dsh-done-notify`：启动时输出 `ready (locale=…, appId=…, debounce=…ms)`；每次发送记录 `notified session …`；失败记录 `failed to show Windows notification: …`。 |
| 修改了插件源码但不生效 | 替换已安装包需要重启 DSH 才能加载新的 JS 模块；仅改配置时重载配置即可。 |

## 已知限制与后续规划

**已知限制**

- 仅支持 Windows；依赖 Windows PowerShell 5.1 与 WinRT，Linux / macOS 无通知实现；
- 通知只含纯文本（不包含图片、附件、工具调用细节）；
- 当前点击通知不会跳转回 DSH 的对应会话（Toast 没有配置激活参数），仅作为提醒；通知本身由 Windows 通知中心持有，不会抢占 DSH 窗口焦点；
- 子代理默认静默；历史完成的对话不会在插件加载后补发通知；
- 依赖 DSH 宿主的 `session/event`、`agent/status`、`session/disposed`、`agents.roots()` 等内部事件/服务，若未来 DSH 版本调整这些接口，可能需要适配。

**后续可扩展**

- 点击通知聚焦并跳转到对应 DSH 会话（需桌面端深链/激活支持）
- 按会话/项目静音或白名单、按状态细分声音
- 客户端设置页（图形化配置，而非手改 `cordis.patch.yml`）
- macOS / Linux 通知适配
- 发布 npm 包（需换用未被占用的包名，`dsh-done-notify` 已被占用）以进入 DSH 内置 Discover 索引；当前通过插件目录 + GitHub 源安装

## English (short)

**dsh-done-notify** is a host-only plugin for DeepSeek Harness on Windows: it sends a Windows toast notification when a conversation finishes, showing the session title, the turn-end reason (completed / max tokens / error / cancelled / blocked), and a preview of the last assistant reply.

- **Minimal permissions**: no client/bundle code, no admin rights, no network requests, no user-file writes and no persistence; only `agents` + `sessions` are injected and only three read-only host events are observed; **zero npm dependencies**. The only external call is the bundled `lib/toast.ps1` run by the system's Windows PowerShell 5.1.
- **Windows 10/11 only**; uses Windows PowerShell 5.1 + WinRT `ToastNotificationManager`; supported on the DSH desktop host.
- **Install**: `dsh plugin --profile desktop add github:xjunrao-ux/dsh-done-notify` (then restart DSH); alternatively install the cloned folder as a local bundle via `plugin_manager`: `action: install_bundle`, `target: <absolute path to dsh-done-notify>`.
- **Notify rules**: root agents only by default; one toast per finished turn; `completed`, `max-tokens`, `blocked` and `error` notify by default; `aborted` is silent by default. A short debounce re-checks that the agent is still idle before showing the toast.
- **Configuration**: override the `dsh-done-notify` row in `%USERPROFILE%\.dsh\profiles\<profile>\cordis.patch.yml` (`enabled`, `locale`, `title`, `preview`, `previewLength`, `includeSubagents`, `notifyOnError`, `notifyOnAbort`, `sound`, `appId`, `debounceMs`).
- **Tests**: `node --test test/format.test.mjs test/plugin.test.mjs` (27 passing); `node test/toast-smoke.mjs` sends one real toast.
- **Limitations**: text-only; clicking the toast does not focus DSH yet; no notifications for subagents or for turns finished before the plugin was loaded.

## 更新日志

版本记录见 [CHANGELOG.md](CHANGELOG.md)。当前版本 **v1.0.0**（2026-12-15 首个公开版本）。

## License

本项目基于 [MIT License](LICENSE) 开源，Copyright (c) 2026 Jim Xenop。
