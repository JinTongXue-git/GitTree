import { lstat, stat } from 'node:fs/promises'
import { basename, isAbsolute, join, normalize } from 'node:path'
import { GitCommandRunner, GitFailure } from './git-client'
import {
  LOG_FORMAT,
  REF_FORMAT,
  STASH_FORMAT,
  STATUS_ARGS,
  parseLog,
  parseRefs,
  parseRemotes,
  parseStashes,
  parseStatus
} from './git-parsers'
import type { ChangedFile, CommitDto, RepositorySnapshot } from '../shared/repository-types'

const PAGE_SIZE = 500
// runner 按 UTF-8 解码；不让终端用的 i18n.logOutputEncoding 改变提交和 Stash 的文本编码。
const logOptions = ['--encoding=UTF-8', '--no-show-signature', '--no-color', '-z']
// 图依赖 %D 区分挂接和游离 HEAD；显式选择 Git 常规装饰范围，避免 log.excludeDecoration 隐去分支。
const logArgs = [
  'log', ...logOptions, '--decorate=short',
  '--decorate-refs=HEAD', '--decorate-refs=refs/heads/*', '--decorate-refs=refs/remotes/*',
  '--decorate-refs=refs/tags/*', '--decorate-refs=refs/stash', LOG_FORMAT
]
// 游标只在主进程持有，刷新或切库后随原快照失效。offset 不包含额外置顶的 HEAD。
const cursors = new WeakMap<RepositorySnapshot, { offset: number; refs: string }>()

async function historyRefs(git: GitCommandRunner, failure?: GitFailure): Promise<string> {
  // show-ref 保留分支和标签名，但不含其他工作树的游离 HEAD。按 log --all 的范围另取起点，
  // 不遍历祖先，不读取工作树路径，也不把游标交给窗口。
  const [refs, tips] = await Promise.all([
    git.run(['show-ref', '--head'], { failure }),
    git.run(['rev-list', '--all', '--no-walk=unsorted'], { failure })
  ])
  return `${refs}\0${tips}`
}

export async function loadMoreCommits(repo: RepositorySnapshot, signal?: AbortSignal): Promise<CommitDto[]> {
  if (repo.loadedCommitCount >= repo.commitCount) return []
  const cursor = cursors.get(repo)
  const stale = new GitFailure('STALE', '提交历史已变化，请刷新仓库后再加载。')
  if (!cursor) throw stale
  const git = new GitCommandRunner(repo.path, signal)
  const log = await git.run([...logArgs, '--all', `--skip=${cursor.offset}`, `-n${PAGE_SIZE}`])
  // show-ref 只给出 HEAD 的对象 ID；同一提交上换分支或游离也会使图中的 HEAD 标记过时。
  // 已挂接时用完整符号引用，兼容当前分支尚无提交、但其他分支可分页的仓库。
  const headArgs = repo.detachedHead ? ['rev-parse', '--symbolic-full-name', 'HEAD'] : ['symbolic-ref', 'HEAD']
  const head = (await git.run(headArgs, { failure: stale })).replace(/\r?\n$/, '')
  if (head !== (repo.detachedHead ? 'HEAD' : `refs/heads/${repo.currentBranch}`)) throw stale
  if ((await historyRefs(git, stale)) !== cursor.refs) throw stale
  const page = parseLog(log, repo.commits)
  const start = cursor.offset
  const end = start + page.length
  if (!page.length || end > repo.commitCount || (page.length < PAGE_SIZE && end !== repo.commitCount)) {
    throw stale
  }
  const pinned = start < repo.loadedCommitCount
  const added = pinned ? page.filter((item) => item.hash !== repo.headHash) : page
  const known = new Set(repo.commits.map((item) => item.hash))
  if (!added.length || added.some((item) => known.has(item.hash)) || repo.loadedCommitCount + added.length > repo.commitCount) {
    throw stale
  }
  // 保持快照引用不变，现有单文件 diff 会话仍然有效；只把增量传回窗口。
  repo.commits.push(...added)
  repo.loadedCommitCount = repo.commits.length
  cursor.offset = end
  if (repo.loadedCommitCount === repo.commitCount) cursors.delete(repo)
  return added
}

export async function loadStashes(git: GitCommandRunner): Promise<RepositorySnapshot['stashes']> {
  return parseStashes(await git.run(['stash', 'list', ...logOptions, STASH_FORMAT]))
}

// 空搬运或把冲突处理成与 HEAD 一致时，porcelain 可能完全干净，Git 的操作却尚未结束。
// 关联工作树的 .git 是文件，使用其独立的 Git 目录，不读取标记内容或按普通分支名解析。
export async function sequenceProblem(git: GitCommandRunner): Promise<string | null> {
  const dir = (await git.run(['rev-parse', '--absolute-git-dir'])).replace(/\r?\n$/, '')
  if (!isAbsolute(dir)) throw new GitFailure('READ_FAILED', '无法确定工作树的 Git 目录。')
  for (const marker of ['CHERRY_PICK_HEAD', 'REVERT_HEAD', 'sequencer']) {
    try {
      await lstat(join(dir, marker))
      return '上一次 Cherry-pick 或 Revert 尚未结束，请在外部处理后刷新。'
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return '无法确认 Git 操作状态，请检查权限后刷新。'
    }
  }
  return null
}

// 即使不传 -u，Git 也会收走已从索引移除的原路径上的新文件，包含 status 不列出的忽略文件。
// 只检查这些路径的元数据，不遍历忽略目录，不跟随中间的符号链接。
export async function stashPathOccupied(root: string, staged: ChangedFile[]): Promise<boolean> {
  async function occupied(name: string): Promise<boolean> {
    let path = root
    for (const part of name.split('/')) {
      if (!part || part === '.' || part === '..' || (process.platform === 'win32' && /[\\:]/.test(part))) return true
      path = join(path, part)
      try {
        if (!(await lstat(path)).isDirectory()) return true
      } catch (error) {
        return (error as NodeJS.ErrnoException).code !== 'ENOENT'
      }
    }
    return true // 文件被目录替代，也不能安全还原原路径。
  }
  const sources = staged.flatMap((file) => {
    if (file.status === 'D') return [file.path]
    return file.status === 'R' && file.oldPath ? [file.oldPath] : []
  })
  for (let i = 0; i < sources.length; i += 32) {
    if ((await Promise.all(sources.slice(i, i + 32).map(occupied))).some(Boolean)) return true
  }
  return false
}

export async function loadRepository(inputPath: string, signal?: AbortSignal): Promise<RepositorySnapshot> {
  if (!isAbsolute(inputPath) || !(await stat(inputPath).catch(() => null))?.isDirectory()) {
    throw new GitFailure('INVALID_PATH', '目录不存在或不可访问，请重新选择仓库。')
  }
  const root = await new GitCommandRunner(inputPath, signal).run(['rev-parse', '--show-toplevel'], {
    failure: new GitFailure('NOT_REPOSITORY', '无法打开工作树，请选择有效且受信任的 Git 仓库。')
  })
  const path = normalize(root.replace(/\r?\n$/, ''))
  const git = new GitCommandRunner(path, signal)
  const [statusText, log, refs, remotes, pendingSequence] = await Promise.all([
    git.run(STATUS_ARGS),
    git.run([...logArgs, '--all', `-n${PAGE_SIZE}`]),
    git.run(['for-each-ref', REF_FORMAT, 'refs/heads', 'refs/remotes', 'refs/tags']),
    git.run(['remote']),
    sequenceProblem(git)
  ])
  const status = parseStatus(statusText)
  const commits = parseLog(log)
  let commitCount = commits.length
  let mergeCount = commits.filter((commit) => commit.isMerge).length
  let offset = commits.length
  if (commits.length === PAGE_SIZE) {
    // 其他分支的提交日期可能更晚。即使触及加载上限，也要给当前 HEAD 保留一个节点。
    if (status.headHash && !commits.some((commit) => commit.hash === status.headHash)) {
      const [head] = parseLog(await git.run([...logArgs, '-1', status.headHash]))
      if (head) {
        commits.pop()
        commits.unshift(head)
        offset--
      }
    }
    const counts = await Promise.all([
      git.run(['rev-list', '--all', '--count']),
      git.run(['rev-list', '--all', '--merges', '--count'])
    ])
    commitCount = Number(counts[0])
    mergeCount = Number(counts[1])
  }
  const repo: RepositorySnapshot = {
    path,
    name: basename(path) || path,
    ...status,
    sequenceProblem: pendingSequence,
    stashPathOccupied: await stashPathOccupied(path, status.workspace.staged),
    stashes: await loadStashes(git),
    commits,
    commitCount,
    mergeCount,
    loadedCommitCount: commits.length,
    ...parseRefs(refs, status.currentBranch),
    remotes: parseRemotes(remotes)
  }
  if (commitCount > commits.length) {
    cursors.set(repo, { offset, refs: await historyRefs(git) })
  }
  return repo
}
