import type { RepositorySnapshot, StashPushAction } from './repository-types'

export const STASH_MESSAGE_LIMIT = 256

export function stashProblem(
  { headHash, workspace, modifiedSubmodules, stashPathOccupied }: Pick<
    RepositorySnapshot, 'headHash' | 'workspace' | 'modifiedSubmodules' | 'stashPathOccupied'
  >,
  { message, includeUntracked }: Pick<StashPushAction, 'message' | 'includeUntracked'>
): string | null {
  if (typeof includeUntracked !== 'boolean') return '请选择是否包含未跟踪文件。'
  if (typeof message !== 'string' || message.includes('\0') || /[\r\n]/.test(message) || message.length > STASH_MESSAGE_LIMIT) {
    return `Stash 说明须为单行文本，最多 ${STASH_MESSAGE_LIMIT} 个字符。`
  }
  if (!headHash) return '仓库还没有首次提交，暂时无法使用 Stash。'
  const { staged, modified, untracked } = workspace
  if (modified.some((file) => file.status === 'U')) return '请先解决工作区冲突并刷新，再使用 Stash。'
  // 只看工作树侧的新增目标（含识别为重命名或复制的路径）。已真正暂存的 A/R/C 不受影响。
  if (modified.some(({ status }) => status === 'A' || status === 'R' || status === 'C')) {
    return '有文件仅标记为待添加（git add -N）。请先在工作区暂存这些文件，再使用 Stash。'
  }
  if (stashPathOccupied) {
    return '已暂存删除或重命名的原路径可能被占用。请先移走替换文件并刷新，再使用 Stash。'
  }
  if (includeUntracked && untracked.some((file) => file.path.endsWith('/'))) {
    return '未跟踪文件中有嵌套仓库，请先单独处理或取消勾选。'
  }
  if (staged.length || modified.length > modifiedSubmodules || (includeUntracked && untracked.length)) return null
  if (untracked.length) return '没有可 Stash 的已跟踪改动。如需保存未跟踪文件，请勾选上方选项。'
  if (modifiedSubmodules) return '请进入子模块保存其内部改动，父仓库没有可 Stash 的改动。'
  return '工作区干净，没有可 Stash 的改动。'
}
