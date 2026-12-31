import { GitCommandRunner, GitFailure, safeError } from './git-client'
import { parseFiles } from './git-parsers'
import type { ChangedFile, DetailResult, RepositorySnapshot } from '../shared/repository-types'

// 文件和父提交都来自主进程快照；renderer 只传已选 hash 和 Git 返回过的相对路径。
export class CommitDiff {
  private task?: AbortController
  private selection?: { repository: RepositorySnapshot; hash: string; files: ChangedFile[] }

  close(): void {
    this.task?.abort()
    this.selection = undefined
  }

  async read(
    repository: RepositorySnapshot | null,
    hash: unknown,
    path?: unknown
  ): Promise<DetailResult<ChangedFile[] | string>> {
    this.task?.abort()
    const task = new AbortController()
    this.task = task
    try {
      const commit = repository?.commits.find((item) => item.hash === hash)
      const invalid = new GitFailure('INVALID_TARGET', '提交或文件已失效，请重新选择。')
      if (!repository || !commit) throw invalid
      const git = new GitCommandRunner(repository.path, task.signal)
      const args = [
        'diff-tree',
        '--no-commit-id',
        '-r',
        '-M',
        '--no-ext-diff',
        '--no-textconv',
        '--no-color',
        ...(commit.firstParentHash ? [commit.firstParentHash] : ['--root']),
        commit.hash
      ]
      if (path === undefined) {
        this.selection = undefined
        const files = parseFiles(await git.run([...args, '--name-status', '-z']))
        if (!task.signal.aborted) this.selection = { repository, hash: commit.hash, files }
        return { ok: true, value: files }
      }
      const selected = this.selection
      if (selected?.repository !== repository || selected.hash !== hash) throw invalid
      const file = selected.files.find((entry) => entry.path === path)
      if (!file) throw invalid
      const paths = file.oldPath ? [file.oldPath, file.path] : [file.path]
      const patch = await git.run([...args, '-p', '--', ...paths], { maxBuffer: 1024 * 1024 })
      return { ok: true, value: patch }
    } catch (error) {
      return { ok: false, error: safeError(error) }
    }
  }
}
