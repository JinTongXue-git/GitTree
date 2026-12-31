# GitTree

> **A visual Git client** — *Follow the threads of Git history.*

GitTree 是一个面向 Windows、后续扩展到 macOS/Linux 的桌面 Git 可视化工具。它把提交、分支、标签、合并和工作区状态组织成清晰的提交网络：界面给人看，解耦的应用内 Agent API 给 AI 和自动化调试工具调用。

## 核心能力

- **仓库选择与最近记录**：启动停在双栏仓库选择页，最近 20 条记录保存在主进程 `userData` 中，可点击进入或移除记录；顶栏「最近仓库」可返回选择页。
- **真实 Git 数据链**：主进程通过异步 `execFile`、NUL 分隔解析器、`AbortSignal`、超时和输出上限读取提交、引用、Stash 与工作区状态。
- **提交图与详情**：首批加载最多 500 条提交，状态栏支持「加载更多」按页追加；支持缩放补偿与就近命中；右侧展示改动树和单文件 diff（上限 1 MiB）。
- **工作区与提交操作**：分组查看 staged / modified / untracked，支持暂存、取消暂存、全部暂存、提交、提交搜索、Stash 保存/Pop/Drop、Cherry-pick、Revert、游离检出、建分支、打标签、分支切换/重命名/安全删除。
- **安全远端操作**：按远端名提供 Fetch / Pull / Push，主进程弹窗二次确认（默认取消），Pull 仅快进，认证交给系统 Git，不在应用内保存凭据。
- **应用内 Agent API（与原生功能解耦）**：支持按开关启动本机回环 HTTP API，提供语义动作触发、结构化状态查询、应用自身渲染帧截图与自动解码输出（见 [docs/agent-api.md](docs/agent-api.md)）。

## 技术栈

- Electron 43.2.0
- Vue 3 + TypeScript
- Vite / electron-vite
- Vue Flow（节点与边渲染）+ 纯 TypeScript DAG 轨道布局算法
- Git CLI 适配层（异步 `execFile`、取消、超时、输出上限和结构化错误码）

## 本地运行

需要 Node.js 24、npm 和 Git。

```powershell
npm ci
npm run dev
```

检查与测试（先构建再运行 Electron smoke）：

```powershell
npm run typecheck
npm run lint
npm test
npm run build
npm run test:smoke
```

测试使用 `out/tests` 下的临时仓库，仅允许本地 `file:` 协议，不执行远程推送。

Windows 目录版构建：

```powershell
npm run build:unpack
```

## 文档导航

- [文档导航](docs/README.md)
- [架构边界](docs/architecture.md)
- [开发路线图](docs/roadmap.md)
- [应用内 Agent API](docs/agent-api.md)
- [贡献指南](CONTRIBUTING.md)
- [变更记录](CHANGELOG.md)

## 设计原则

1. **主进程负责系统能力**：窗口、Git、文件系统和安全边界只在 main。
2. **preload 只暴露白名单 API**：renderer 不直接访问 Node/Electron 通用接口。
3. **纯函数驱动提交图**：Git 解析与 DAG 轨道分配均独立于 UI，便于测试和复用。
4. **AI 与人共用业务逻辑**：界面按钮与 Agent API 调用同一份语义动作处理函数，且 API 模块独立开关、与原生功能解耦。
5. **先可验证，再扩功能**：每次改动保持类型检查、Lint、单测、构建和 smoke 通过。
