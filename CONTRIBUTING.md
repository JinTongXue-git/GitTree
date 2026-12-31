# Contributing to GitTree

## 分支

- `feat/<topic>`：新功能
- `fix/<topic>`：缺陷修复
- `refactor/<topic>`：结构重构
- `docs/<topic>`：文档
- `test/<topic>`：测试

## 提交前检查

```powershell
npm run typecheck
npm run lint
npm test
npm run build
npm run test:smoke
```

## 不要提交

- `node_modules/`、`dist/`、`out/`、`docs/legacy/`、`HANDOFF.md`、本机绝对路径和个人测试数据；
- 密钥、token、账号信息；
- 只在个人机器存在的测试仓库 URL；
- 未说明的生成文件和临时截图。

UI 变更请附截图；Git 图算法变更请附 fixture 和可复现验证命令。
