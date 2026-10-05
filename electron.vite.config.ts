import { resolve } from 'path'
import { defineConfig } from 'electron-vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src'),
        // 指向项目 src 根目录，方便页面引用共享代码（与 tsconfig.web.json 的 paths 对应）
        '@src': resolve('src')
      }
    },
    plugins: [vue()]
  }
})
