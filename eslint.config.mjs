import { defineConfig } from 'eslint/config'
import tseslint from '@electron-toolkit/eslint-config-ts'
import eslintConfigPrettier from '@electron-toolkit/eslint-config-prettier'
import eslintPluginVue from 'eslint-plugin-vue'
import vueParser from 'vue-eslint-parser'

export default defineConfig(
  { ignores: ['**/node_modules', '**/dist', '**/out'] },
  tseslint.configs.recommended,
  eslintPluginVue.configs['flat/recommended'],
  {
    files: ['**/*.vue'],
    languageOptions: {
      parser: vueParser,
      parserOptions: {
        ecmaFeatures: {
          jsx: true
        },
        extraFileExtensions: ['.vue'],
        parser: tseslint.parser
      }
    }
  },
  eslintConfigPrettier,
  {
    files: ['**/*.{ts,mts,tsx,vue}'],
    rules: {
      // 关掉"声明了却没用"的检查（核心规则 + TS 规则各一份，都要关）
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': 'off',
      // 不要限制行宽和换行（prettier 规则只在手动 npm run format 时生效）
      'max-len': 'off',
      'vue/max-len': 'off',
      'prettier/prettier': 'off',
      'vue/require-default-prop': 'off',
      'vue/multi-word-component-names': 'off',
      'vue/block-lang': [
        'error',
        {
          script: {
            lang: 'ts'
          }
        }
      ]
    }
  }
)
