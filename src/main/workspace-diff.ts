import { lstat, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import type { DetailResult, RepositorySnapshot, WorkspacePatch } from '../shared/repository-types'
import { GitCommandRunner, GitFailure, safeError } from './git-client'
import { parseWorkspacePatch } from './git-parsers'

export class WorkspaceDiff {
  private task?: AbortController

  close(): void {
    this.task?.abort()
    this.task = undefined
  }

  async read(
    repo: RepositorySnapshot | null,
    group: unknown,
    path: unknown
  ): Promise<DetailResult<WorkspacePatch>> {
    this.close()
    const task = new AbortController()
    this.task = task
    try {
      const invalid = new GitFailure('INVALID_TARGET', '工作区文件已失效，请刷新后重新选择。')
      if (!repo || (group !== 'staged' && group !== 'modified' && group !== 'untracked')) throw invalid
      const file = repo.workspace[group].find((item) => item.path === path)
      if (!file) throw invalid
      const git = new GitCommandRunner(repo.path, task.signal)
      const args = ['diff']
      let paths = [file.path]
      if (group === 'untracked') {
        // 普通 diff 看不到未跟踪文件。只将工作树内的普通文件与空文件比较，绝不写索引。
        const root = await realpath(repo.path)
        const target = join(root, file.path)
        const info = await lstat(target).catch(() => null)
        if (!info) throw invalid
        if (!info.isFile()) return { ok: true, value: { kind: 'empty', text: '' } }
        if ((await realpath(target)) !== target) throw invalid
        args.push('--no-index')
        paths = ['/dev/null', `./${file.path}`]
      } else {
        if (group === 'staged') args.push('--cached')
        args.push('--ignore-submodules=none', '--submodule=short', '-M')
        if (file.status === 'R' && file.oldPath) paths.unshift(file.oldPath)
      }
      args.push('--no-color', '--no-ext-diff', '--no-textconv', '--numstat', '--patch', '--', ...paths)
      const output = await git.run(args, { maxBuffer: 1024 * 1024, allowDiffExitCode: group === 'untracked' })
      return { ok: true, value: parseWorkspacePatch(output) }
    } catch (error) {
      return { ok: false, error: safeError(error) }
    } finally {
      if (this.task === task) this.task = undefined
    }
  }
}
