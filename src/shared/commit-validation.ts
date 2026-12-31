import type { WorkspaceChanges } from './repository-types'

export function commitProblem(message: unknown, changes: WorkspaceChanges): string | null {
  if (typeof message !== 'string' || !message.trim()) return '请输入提交信息，不能只填写空白字符。'
  if (message.includes('\0')) return '提交信息包含无效字符。'
  if (changes.modified.some((file) => file.status === 'U')) return '仍有未解决的冲突，请先处理并刷新。'
  if (!changes.staged.length) return '没有已暂存的改动，请先暂存文件。'
  return null
}
