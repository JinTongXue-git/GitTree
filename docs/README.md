# GitTree 文档导航

## 产品与规划

- [roadmap.md](roadmap.md)：分阶段开发目标、已完成基线与下一步规划。

## 工程设计

- [architecture.md](architecture.md)：Electron main / preload / renderer / shared 的边界与数据流。
- [agent-api.md](agent-api.md)：与原生功能解耦的应用内 Agent API 协议、开关与自解码截图设计。

## 当前事实

项目已接入真实 Git 数据链，不再使用演示数据；应用包含仓库选择页、提交图与分页、工作区暂存/提交、改动树与单文件 diff、Stash、Cherry-pick、Revert、分支/标签管理以及需确认的远端操作。本地早期设计草稿与历史交接日志存放在已忽略的 `docs/legacy/` 目录中，不进入 GitHub 仓库。
