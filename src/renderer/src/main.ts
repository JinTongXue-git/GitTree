import { createApp } from 'vue'

import './assets/base.css'
// 主题变量表（暗色默认 / 亮色 data-theme 切换），全 app 的颜色都从这里取
import './assets/theme.css'

import App from './App.vue'
import { installRendererAgentBridge } from './agent/bridge'

installRendererAgentBridge()
createApp(App).mount('#app')
