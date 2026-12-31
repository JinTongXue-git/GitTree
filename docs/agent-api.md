# 应用内 Agent API

GitTree 的核心原则：**界面给人，语义 API 给 AI；同一份功能，两种入口。**

## 定位与解耦

应用内共有三组接口，各自职责分离：

1. `window.windowApi`：自绘标题栏控制（最小化 / 最大化 / 关闭）。
2. `window.repositoryApi`：**原生业务 API**，供渲染层 UI 调主进程执行 Git 读写。
3. **Agent API**（preload 只读桥接 `window.agentApi` + 独立本机回环调试模块 `src/main/agent/`）：专为 AI 调试、状态断言和截图观察设计。

解耦方式：
- Agent 模块全部放在 `src/main/agent/`，`src/main/index.ts` 只保留极简挂载/释放钩子。
- 动作调用与 UI 按钮共用同一份语义处理器，绝不复制两套业务逻辑。
- 通过 `GITTREE_AGENT_API=1` 或 `--agent-api` 启动参数显式启用（仅绑定 `127.0.0.1` 动态端口 + 随机 Bearer token + 发现文件）；正式打包默认关闭，可在需要本机 AI 调试时按需开启。

## 协议草案（HTTP JSON，传输无关）

```text
GET  /agent/manifest                 应用信息、能力位、全部动作清单
GET  /agent/state                    当前页面、选中提交、工具栏、缩放、忙闲、state_version、控件树
POST /agent/invoke                   调用语义动作（支持 dry_run 与 wait_stable）
GET  /agent/screenshot               抓取应用自身渲染帧并完成解码/转码/像素输出
GET  /agent/image/:id                通过临时本机 token URL 获取已生成图片
POST /agent/wait                     等待条件满足（state_version / stable / text / idle）
GET  /agent/audit                    最近调用审计记录
```

## 截图与自动解码

截图来源默认是 `own_surface`（Electron `webContents.capturePage()`，遮挡无关、后台可拍），内部通过 `NativeImage` 直接完成裁剪、缩放、转码与像素解码，无需外部重依赖：

- **格式 `format`**：`png` | `jpeg` | `webp`（以及 `raw` 原始像素）
- **返回形态 `as`**：
  - `path`（默认，写盘并返回绝对路径，最省 token）
  - `url`（本机临时 URL，带 token）
  - `binary`（直接返回图片二进制流）
  - `base64` / `data_uri`
  - `raw`（已解码 `bgra` / `rgba` / `rgb` / `gray` 原始像素字节，响应头携带宽高、stride、像素格式与 scaleFactor）
  - `hash`（sha256 + 64 位感知哈希 + 尺寸 + 主色）
  - `diff`（与上一帧或指定基准帧的像素差异占比与包围盒）
  - `palette`（平均色与代表调色板）
  - `tree`（当前页面结构化控件树）
- **范围 `scope`**：`window` | `client` | `element`（按控件 `selector` 自动换算 DPI 裁剪） | `region`（`x,y,w,h`）

默认优先级：`state` JSON / `tree` / `hash` / `diff` → `path` / `url` → `binary` / `base64` / `data_uri` / `raw`。
