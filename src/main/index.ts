import { app, shell, BrowserWindow, ipcMain } from 'electron'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'

function createWindow(): void {
  /*
   * show：false 初始化时不显示窗口
   * frame: false 窗口无边框
   * transparent: true 窗口透明
   * autoHideMenuBar: true  自动隐藏菜单栏
   * contextIsolation: true preload上下文隔离（默认开启true）
   * nodeIntegration: true 开启node集成（默认关闭false）
   * sandbox: false 窗口沙箱，preload 脚本 能不能用完整 Node 能力（默认开启true）
   * minWidth / minHeight：窗口能缩到的最小尺寸（默认都是 0，不设会被拖到布局崩坏）
   */
  const mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    // 最小缩放：横向要容下侧边栏 + 提交图，纵向要容下顶栏 + 画布 + 详情面板
    minWidth: 1100,
    minHeight: 800,
    show: false,
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })
  //菜单栏
  mainWindow.setMenu(null)
  // 窗口加载完成后，显示窗口
  mainWindow.on('ready-to-show', () => {
    mainWindow.show()
  })
  // 点击链接在外部打开
  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  // 加载渲染进程的html文件
  // 开发环境下，从环境变量中获取渲染进程的url
  // 生产环境下，从当前目录加载index.html文件
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

// Electron 初始化完成、可以创建窗口时触发
// 部分 API 必须等这个事件之后才能使用
app.whenReady().then(() => {
  // 设置 Windows 的应用用户模型 ID
  electronApp.setAppUserModelId('com.electron')

  // 开发环境下 F12 开关调试工具，生产环境下忽略 CommandOrControl + R
  // 详见 https://github.com/alex8088/electron-toolkit/tree/master/packages/utils
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  createWindow()

  app.on('activate', function () {
    // macOS 常见行为：点击程序坞图标且没有窗口时，重新创建窗口
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

// 所有窗口关闭后退出应用（macOS 除外，那里即使没有窗口菜单栏也会保持活跃）
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

// 可以在这里编写主进程的其余代码，也可以拆分到其他文件后用 require 引入
