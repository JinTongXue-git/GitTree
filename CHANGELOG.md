# Changelog

## Unreleased

### Added

- 新增与原生业务解耦的应用内 Agent API（`src/main/agent/` + 渲染层桥接器），通过 `--agent-api` 或 `GITTREE_AGENT_API=1` 启用本机回环 HTTP、token 鉴权与发现文件；支持触发语义动作、`wait`、审计日志及自截帧内部解码输出（`raw` BGRA/RGBA/RGB/gray 像素、`png`/`jpeg`/`webp`、`path`/`url`/`binary`/`base64`/`data_uri`/`hash`/`diff`/`palette`/`tree`）。
- 新增纯 TypeScript DAG 动态轨道分配与回收算法（`layoutCommitGraph.ts`）与地铁图式圆角正交连线（`CommitEdge.vue`）：拓扑排序防止倒流、HEAD 固定第 0 轨主干、已合并删除分支自动分轨与回收复用。
- 修复顶栏 Logo 残留字符为 `G`（GitTree）。

### Changed

- 品牌与仓库统一命名为 **GitTree**（`gittree` / `com.gittree.app` / `gittree-theme`）， canonical 仓库切换至 GitHub。
- 整理项目文档入口并刷新过时说明；本地旧草稿与交接记录移入 `docs/legacy/` 并忽略。
- 启动始终显示双栏最近仓库页，支持从旧版单路径迁移、点击打开和移除记录。
- 用可取消、可超时的异步 Git 执行器读取仓库；只读取远端名，不记录原始 Git 错误。
- 接入真实 Git commits、branches、tags、remotes、HEAD、Stash 和工作区状态；不再使用演示数据。
- 增加改动树、单文件 diff、工作区暂存与提交、提交搜索、Stash push/pop/drop、Cherry-pick、Revert、分页加载、本地分支管理、游离检出、打标签和需确认的远端操作。
- 提交图允许继续缩小至 10%、缩小时补偿圆点尺寸并扩大点击容错半径。
- 新增纯函数 fixture、临时 Git 仓库集成测试和隔离 Electron smoke。
- 收紧 Electron preload，只暴露白名单 API。
