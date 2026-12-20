# Changelog

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 风格，版本号遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。

## [Unreleased]

### 文档

- README 新增「最小权限设计」章节与徽章：纯 host-only、仅注入 `agents` + `sessions` 两个服务并监听 3 个宿主事件、零 npm 依赖、不联网、不读写用户文件、不落盘、无需管理员权限；唯一外部调用是系统自带 PowerShell 5.1 发送本地 Toast。
- README 安装章节新增从 GitHub 源安装：`dsh plugin --profile desktop add github:xjunrao-ux/dsh-done-notify`，本地 bundle 安装保留为方式 B。
- 补充 DSH 插件目录（awesome-dsh-plugin，`notify` 分类）收录信息；英文简介同步最小权限与安装说明。

## [1.0.0] - 2026-12-15

首个公开版本。

### 新增

- DeepSeek Harness 宿主端（host-only）插件 `@local/dsh-done-notify`，在对话回合结束、agent 回到空闲状态时发送 Windows 系统 Toast 通知。
- 通知内容：标题（`DeepSeek Harness`）、`会话标题 · 结束原因`、最后一条助手回复摘要；支持中文 / 英文文案。
- 结束原因处理：`completed` / `max-tokens` / `blocked` 通知，`error` 默认通知并显示错误信息，`aborted` 默认静默；可通过 `notifyOnError` / `notifyOnAbort` 调整。
- 根 agent 过滤（`ctx.agents.roots()`），子代理默认不通知；可通过 `includeSubagents` 打开。
- 防抖（默认 400ms）+ 空闲/收件箱/`endSeq` 复核 + 每轮只通知一次；新消息到来或会话销毁时取消待发通知；Toast 失败回滚去重标记并允许后续重试。
- 从 `session.events` 重建状态（支持插件热加载，不补发历史通知）；`session/disposed` 与 effect 销毁时清理内存状态。
- Windows Toast 发送：隐藏窗口的 PowerShell 5.1 子进程 + WinRT `ToastNotificationManager`；base64 UTF-8 JSON 载荷避免中文/引号编码问题；12 秒超时；`com.deepseek.dsh` AUMID 失败时自动回退到 PowerShell 的已注册 AUMID。
- 全部配置项：`enabled`、`locale`、`title`、`preview`、`previewLength`、`includeSubagents`、`notifyOnError`、`notifyOnAbort`、`sound`、`appId`、`debounceMs`。
- 零第三方依赖、不联网、不写会话数据；监听器与 Toast 失败完全隔离，不影响对话与宿主。
- 插件元数据：`icon.svg`、`locale/zh.json`、`locale/en.json`、`cordis.patch.yml`、README、MIT LICENSE、CHANGELOG。
- 测试：27 个 `node:test` 单元测试（格式化 / 状态折叠 / 事件驱动 / 防抖 / 去重 / 容错）+ 1 个真实 Toast 冒烟脚本。

### 验证

- 环境：Windows 11、DeepSeek Harness desktop `0.2.0-rc.2`、Node.js 24.18.0。
- 单元测试 27/27 通过；真实 Toast 冒烟测试通过；插件在 desktop profile 中 `active` 生效。
