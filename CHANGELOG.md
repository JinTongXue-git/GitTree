# Changelog

## Unreleased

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
