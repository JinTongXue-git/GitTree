# 架构边界（目标架构）

## 分层

```text
renderer UI / Vue Flow
        │ typed preload API
preload 白名单桥接层
        │ IPC contract
main application handlers
        │
domain/git  ← 纯 TypeScript 规则和 DTO
        │
infrastructure/git  ← 异步 Git CLI、解析器、超时和取消
```

### Main

只负责 Electron 生命周期、窗口、IPC handler 和系统能力编排。不能导入 renderer 组件，也不能把本机路径写死在 UI。

### Preload

只暴露业务白名单，例如 `windowApi`、`repositoryApi`、`agentApi`。不暴露通用 `ipcRenderer.send/invoke/on`，避免 renderer 中任何 XSS 直接变成任意 IPC 能力。

### Domain / infrastructure

- `domain/git`：Commit、Branch、Tag、Remote、状态、错误码和纯函数规则。
- `src/main/git-client.ts` 中的 `GitCommandRunner` 用 `execFile` 和 argv 数组执行系统 Git，默认限时 30 秒，远端 120 秒；支持 AbortSignal 和输出上限。禁止透传原始异常、命令和 stderr。
- `git-parsers.ts` 按 NUL 边界解析 log、refs、porcelain v2 和文件名；`repository-service.ts` 负责组装快照，`commit-diff.ts` 校验提交与文件，`repository-actions.ts` 只接受白名单动作。
- 解析器必须是纯函数，不能依赖个人目录、网络或正在运行的 Electron 窗口。

### Renderer

Renderer 只消费 DTO 和状态，不直接调用 Git。`GraphCanvas` 只接收 nodes/edges props；演示数据必须放在 fixture 或 dev-only adapter，不能成为正式数据源。

## 目标数据流

1. 每次启动只展示主进程 `userData` 下的最近仓库；移除不触碰仓库文件。
2. 用户通过 `repositoryApi.choose()` 选择目录或 `open(path)` 打开历史项，校验成功后才记入历史。
3. main 校验路径是 Git 仓库，并创建 repository service。
4. Git adapter 异步读取 refs/commits，解析为稳定 DTO。
5. 打开、刷新或写入后，IPC 返回首批最多 500 条提交，达到上限时单独统计总数和合并数。状态栏「加载更多」通过 `repositoryApi.loadMore` 只传回下一页增量（最多 500 条），追加到图和搜索列表。主进程维护偏移量，兼顾首屏置顶的 HEAD；引用变化时提示刷新，避免跨版本拼接。
6. renderer store 保存仓库、选中 commit hash、分支和图布局。
7. 详情按 hash 请求 `diff-tree` 文件列表，只对列表内的字面路径取补丁，切换时取消旧请求。根提交使用 `--root`，合并显式指定第一父提交。
8. `act` 与打开、刷新互斥，写操作绑定当前工作树。验证参数及 HEAD；检出、切换和拉取在执行前重新检查工作区。成功后重新读取快照，刷新失败则明确提示写入已发生。

## 当前安全基线

- `contextIsolation: true`
- `nodeIntegration: false`
- preload 只暴露窗口控制、repository 业务接口和 Agent 只读接口；不提供通用命令或任意 IPC。
- 远端只读取名称；Fetch、Pull、Push 必须在主进程弹窗确认，默认取消。只操作当前分支的同名远端分支，不强推，Pull 只快进。认证由系统 Git 处理。
- 外部链接仅允许 `http:` / `https:`
- Agent API 第一阶段只读，后续危险动作必须带权限等级、dry-run 和审计日志
