# GitTree 开发路线图

## Phase 0：工程基线与品牌统一

- [x] 清除启动时硬编码仓库路径。
- [x] 关闭通用 preload IPC 暴露。
- [x] 统一品牌为 GitTree 并迁移仓库基线到 GitHub。
- [x] 整理 `docs/` 唯一文档入口，归档本地历史草稿与交接日志到 `docs/legacy/`。
- [x] 加入本地单元/集成测试脚本和 Electron 启动 smoke。
- [ ] 加入 GitHub CI（typecheck / lint / test / build / smoke）。

## Phase 1：真实仓库数据链

- [x] 双栏 RepoPicker：选择本地仓库、错误态、最近 20 条记录与移除。
- [x] `GitCommandRunner`：异步、超时、取消、可读错误码。
- [x] 纯函数 parser fixture：unicode、merge、tag、remote、空仓库、异常 Git。
- [x] Repository service 经 typed IPC 返回真实 commits/refs/status/stashes。
- [x] 节点以 commit hash 为 id，详情面板读取真实提交。

## Phase 2：提交图与 Git 工作流

- [x] 分支/标签/远程/工作区状态全部来自真实数据，支持分页加载更多（每次最多 500 条）。
- [x] 按提交加载改动文件树和逐文件 diff。
- [x] 工作区暂存/取消暂存/提交、提交搜索、Stash push/pop/drop、Cherry-pick、Revert。
- [x] 游离检出、从提交建分支、打标签、复制完整哈希及本地分支管理。
- [x] 远端操作二次确认、主进程 dirty 拦截、未结束操作保护和操作互斥。
- [x] 提交图缩小至 10%、圆点尺寸补偿与点击容错。
- [x] DAG 动态轨道分配与轨道回收算法（解决多分支稀疏、已删分支挤在匿名轨与跨页连线杂乱）。
- [ ] 大仓库渲染虚拟化 / 窗口化评估。

## Phase 3：与原生功能解耦的应用内 Agent API

- [x] 只读 preload `manifest` / `state`。
- [x] 独立 `src/main/agent/` 模块：本机回环 HTTP、token 鉴权、发现文件、开关控制。
- [x] 语义动作注册表（触发 UI 按钮/视图与仓库语义动作）。
- [x] 应用自身渲染帧截图与内部解码（`raw` 原始像素、`png`/`jpeg`/`webp`、`binary`/`base64`/`data_uri`/`path`/`url`/`diff`/`hash`/`tree`/`palette`）。
- [x] `wait_for` 与审计日志；事件流与回归回放待后续按需补齐。

## Phase 4：维护与发布

- [ ] README、LICENSE、CONTRIBUTING、SECURITY、CHANGELOG 完整化。
- [ ] GitHub Actions 自动化检查。
- [ ] Windows 发布包与校验和；签名与自动更新另行决策。
- [ ] 单独分支升级 Electron 并完成跨平台验证。
