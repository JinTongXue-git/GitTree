import { normalize } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { commitProblem } from '../shared/commit-validation'
import { stashProblem } from '../shared/stash-validation'
import { GitCommandRunner, GitFailure } from './git-client'
import { isHash, parseRemotes, parseStatus, STATUS_ARGS } from './git-parsers'
import { loadStashes, sequenceProblem, stashPathOccupied } from './repository-service'
import type {
  ChangedFile,
  IndexAction,
  RepositoryAction,
  RepositorySnapshot,
  WorkspaceChanges
} from '../shared/repository-types'

type Confirm = (title: string, detail: string) => Promise<boolean>
const invalid = new GitFailure('INVALID_TARGET', '请选择有效的提交、分支或远端。')
const stale = new GitFailure('STALE', '仓库或引用已在外部改变，请刷新后重试。')
const dirty = new GitFailure('DIRTY', '工作区有未提交改动，已拦截操作。请先提交或暂存到 stash，再刷新。')

async function checkName(git: GitCommandRunner, name: string, tag = false): Promise<void> {
  const failure = new GitFailure('INVALID_TARGET', '名称无效，请检查空格、特殊字符和开头的短横线。')
  if (typeof name !== 'string' || !name || name.startsWith('-') || name === 'HEAD' || name.includes('\0'))
    throw failure
  await git.run(['check-ref-format', `refs/${tag ? 'tags' : 'heads'}/${name}`], { failure })
}

async function checkState(
  git: GitCommandRunner,
  repo: RepositorySnapshot,
  clean: boolean
): Promise<ReturnType<typeof parseStatus>> {
  const path = await git.run(['rev-parse', '--show-toplevel'], { failure: stale })
  if (normalize(path.replace(/\r?\n$/, '')) !== repo.path) throw stale
  const status = parseStatus(await git.run(STATUS_ARGS))
  if (clean && status.isDirty) throw dirty
  if (repo.currentBranch !== status.currentBranch || repo.headHash !== status.headHash) throw stale
  return status
}

function indexPaths(file: ChangedFile): string[] {
  // 重命名需要同时处理旧、新路径；复制的源文件不能随目标一起变动。
  return file.status === 'R' && file.oldPath ? [file.oldPath, file.path] : [file.path]
}

async function changeIndex(
  git: GitCommandRunner,
  repo: RepositorySnapshot,
  action: IndexAction,
  confirm: Confirm
): Promise<boolean> {
  const { staged, modified, untracked } = repo.workspace
  const pending = [...modified, ...untracked]
  const invalidFile = new GitFailure('INVALID_TARGET', '请选择当前分组中可操作的文件。')
  let files: ChangedFile[]
  if (action.kind === 'stageAll') {
    if (!pending.length) throw new GitFailure('INVALID_TARGET', '没有可暂存的改动。')
    files = pending
  } else {
    if (action.kind === 'stage' && action.group !== 'modified' && action.group !== 'untracked') throw invalidFile
    const group = action.kind === 'unstage' ? staged : repo.workspace[action.group]
    const file = group.find((item) => item.path === action.path)
    if (!file) throw invalidFile
    files = [file]
  }
  if (files.some((file) => file.status === 'U')) {
    throw new GitFailure('INVALID_TARGET', '请先在外部解决冲突并刷新，避免误将冲突标为已解决。')
  }
  const paths = [...new Set(files.flatMap(indexPaths))]
  if (paths.some((path) => path.endsWith('/'))) {
    throw new GitFailure('INVALID_TARGET', '包含嵌套仓库，请先在外部处理该目录并刷新。')
  }
  // 即便启用 literal-pathspecs，Git 也会递归处理目录；单文件操作不能连带其他文件。
  if (
    action.kind !== 'stageAll' &&
    [...staged, ...pending].some((item) =>
      paths.some((path) => item.path.startsWith(path + '/') || path.startsWith(item.path + '/'))
    )
  ) {
    throw new GitFailure('INVALID_TARGET', '此路径涉及文件和目录互换，请先在外部处理并刷新。')
  }

  const title = { stage: '暂存', unstage: '取消暂存', stageAll: '全部暂存' }[action.kind]
  const target =
    action.kind === 'stageAll'
      ? `共 ${modified.length} 项未暂存改动、${untracked.length} 个未跟踪文件`
      : paths.map((path) => JSON.stringify(path)).join(' → ')
  const detail =
    action.kind === 'unstage'
      ? '不会修改工作区文件。如果某个版本只在暂存区中，取消后将失去该版本。'
      : '将当前工作区版本写入暂存区，覆盖对应文件已暂存的版本，不会提交。'
  if (!(await confirm(title, `${target}\n${detail}`))) return false

  // 首次提交前没有 HEAD。使用本仓库对象格式的空树，仍然只还原索引。
  const source: string[] = []
  if (action.kind === 'unstage' && !repo.headHash) {
    const tree = (await git.run(['hash-object', '-t', 'tree', '--stdin'], { input: '' })).trim()
    if (!isHash(tree)) throw stale
    source.push(`--source=${tree}`)
  }
  const fresh = await checkState(git, repo, false)
  if (!isDeepStrictEqual(fresh.workspace, repo.workspace) || fresh.stagedVersion !== repo.stagedVersion) {
    throw new GitFailure('STALE', '工作区文件或分组已改变，请刷新核对后再操作。')
  }
  const failure = new GitFailure('WRITE_FAILED', `${title}失败，请刷新核对文件状态和索引权限。`)
  if (action.kind === 'stageAll') {
    // 一次性传入确认过的字面路径，不受 Windows 命令行长度限制，也不扫描新出现的其他文件。
    await git.run(['add', '--all', '--pathspec-from-file=-', '--pathspec-file-nul'], {
      input: paths.join('\0') + '\0',
      failure
    })
  } else if (action.kind === 'unstage') {
    await git.run(['restore', '--staged', ...source, '--', ...paths], { failure })
  } else {
    await git.run(['add', '--', ...paths], { failure })
  }
  return true
}

export function indexWarning(action: RepositoryAction, workspace: WorkspaceChanges): string | undefined {
  if (action.kind === 'unstage' && workspace.staged.some((file) => file.path === action.path)) {
    return '该文件仍有已暂存改动，请核对刷新后的列表。'
  }
  if (action.kind === 'stage' || action.kind === 'stageAll') {
    const pending = [...workspace.modified, ...workspace.untracked]
    if (pending.some((file) => action.kind === 'stageAll' || file.path === action.path)) {
      return '仍有未暂存改动，请核对刷新后的列表。子模块内的文件需在子模块中处理。'
    }
  }
  return undefined
}

// 只允许业务动作；不接收来自窗口的 argv、工作目录或任意 revision 表达式。
export async function executeAction(
  repo: RepositorySnapshot,
  action: RepositoryAction,
  signal: AbortSignal,
  confirm: Confirm
): Promise<boolean> {
  if (!action || typeof action !== 'object') throw invalid
  const git = new GitCommandRunner(repo.path, signal)
  const write = async (args: string[], message: string, clean = false): Promise<boolean> => {
    await checkState(git, repo, clean)
    if (action.kind === 'cherryPick' || action.kind === 'revert') {
      const problem = await sequenceProblem(git)
      if (problem) throw new GitFailure('STALE', problem)
    }
    await git.run(args, { failure: new GitFailure('WRITE_FAILED', message) })
    return true
  }
  switch (action.kind) {
    case 'stage':
    case 'unstage':
    case 'stageAll':
      return changeIndex(git, repo, action, confirm)
    case 'stashPop':
    case 'stashDrop': {
      const entry = repo.stashes.find((item) => item.ref === action.ref && item.hash === action.hash)
      if (!entry) throw new GitFailure('INVALID_TARGET', '请选择当前列表中的 Stash 记录。')
      const pop = action.kind === 'stashPop'
      if (pop && repo.workspace.modified.some((file) => file.status === 'U')) {
        throw new GitFailure('INVALID_TARGET', '请先解决已有冲突并刷新，再执行 Pop。')
      }
      const title = pop ? 'Pop Stash' : 'Drop Stash'
      const effect = pop
        ? '将改动应用到当前工作区，成功后删除此记录。若发生冲突，请手动处理。'
        : '仅删除此记录，不应用到工作区。删除后可能无法恢复。'
      const preview = entry.message.length > 160 ? `${entry.message.slice(0, 160)}…` : entry.message
      if (!(await confirm(title, `${entry.ref} · ${entry.hash.slice(0, 12)}\n${effect}\n${preview}`))) return false

      const fresh = await checkState(git, repo, false)
      if (pop && (!isDeepStrictEqual(fresh.workspace, repo.workspace) || fresh.stagedVersion !== repo.stagedVersion)) {
        throw new GitFailure('STALE', '工作区或暂存内容已改变，请刷新核对后再执行 Pop。')
      }
      // stash@{n} 是会移动的序号。确认之后、写入之前复查整个栈，绝不自动改选其他序号。
      if (!isDeepStrictEqual(await loadStashes(git), repo.stashes)) {
        throw new GitFailure('STALE', 'Stash 列表已改变，已停止操作。请重新核对目标记录。')
      }
      const message = pop
        ? 'Pop 失败，部分改动可能已应用。请核对 Stash 列表和工作区，若有冲突请手动解决，勿重复操作。'
        : 'Drop 失败，请核对 Stash 列表和仓库写入权限，勿重复操作。'
      // Pop 即使返回冲突，rerere 也可能已复用旧解法并暂存。只对本次 Pop 禁用它。
      const args = pop ? ['-c', 'rerere.enabled=false', 'stash', 'pop'] : ['stash', 'drop']
      await git.run([...args, '--', `refs/${entry.ref}`], {
        failure: new GitFailure('WRITE_FAILED', message)
      })
      return true
    }
    case 'stashPush': {
      const problem = stashProblem(repo, action)
      if (problem) throw new GitFailure('INVALID_TARGET', problem)
      const message = action.message.trim()
      const { staged, modified, untracked } = repo.workspace
      const scope = action.includeUntracked ? `包含 ${untracked.length} 个未跟踪文件` : '不含未跟踪文件'
      const detail = [
        `已暂存 ${staged.length} 项，未暂存 ${modified.length - repo.modifiedSubmodules} 项，${scope}。`,
        '将保存这些改动并从工作区和暂存区移除，不保存忽略文件或子模块内部改动。',
        `说明：${message || '由 Git 自动生成'}`
      ].join('\n')
      if (!(await confirm('Stash 当前改动', detail))) return false

      const fresh = await checkState(git, repo, false)
      if (
        !isDeepStrictEqual(fresh.workspace, repo.workspace) ||
        fresh.stagedVersion !== repo.stagedVersion ||
        fresh.modifiedSubmodules !== repo.modifiedSubmodules
      ) {
        throw new GitFailure('STALE', '工作区或暂存内容已改变，请刷新核对后再使用 Stash。')
      }
      if (await stashPathOccupied(repo.path, fresh.workspace.staged)) {
        throw new GitFailure('STALE', '原路径可能已被占用，已停止 Stash。请刷新核对替换文件。')
      }
      // 此命令不接收用户路径。Git 的 -u 内部使用 :/，不能继承 runner 的字面路径模式。
      const args = ['--no-literal-pathspecs', 'stash', 'push']
      if (action.includeUntracked) args.push('-u')
      if (message) args.push('-m', message)
      await git.run(args, {
        failure: new GitFailure('WRITE_FAILED', 'Stash 操作失败，请刷新核对列表和工作区，勿重复操作。')
      })
      return true
    }
    case 'commit': {
      const problem = commitProblem(action.message, repo.workspace)
      if (problem) throw new GitFailure('INVALID_TARGET', problem)
      const message = action.message.trim()
      const destination = repo.currentBranch ?? '游离 HEAD（不会更新任何分支）'
      const subject = message.split('\n', 1)[0]
      const preview = subject.length > 120 ? subject.slice(0, 120) + '…' : subject
      const detail = `${destination} · 仅提交 ${repo.workspace.staged.length} 项已暂存改动，不推送。\n${preview}`
      if (!(await confirm('提交', detail))) return false

      const fresh = await checkState(git, repo, false)
      const changed = commitProblem(message, fresh.workspace)
      if (changed) throw new GitFailure('STALE', changed)
      if (fresh.stagedVersion !== repo.stagedVersion) {
        throw new GitFailure('STALE', '暂存内容已改变，请刷新核对后再提交。')
      }
      await git.run(['commit', '-m', message], {
        failure: new GitFailure('WRITE_FAILED', '提交失败，请检查 Git 身份、签名和提交钩子，并刷新核对。')
      })
      return true
    }
    case 'revert':
    case 'cherryPick': {
      const { hash } = action
      const target = repo.commits.find((commit) => commit.hash === hash)
      if (!isHash(hash) || !target) throw invalid
      if (repo.sequenceProblem) throw new GitFailure('INVALID_TARGET', repo.sequenceProblem)
      if (repo.isDirty) throw dirty
      if (!repo.currentBranch) throw new GitFailure('INVALID_TARGET', '游离 HEAD 不能作为目标，请先切换到本地分支。')
      if (action.kind === 'revert') {
        if (!repo.headHash) throw new GitFailure('INVALID_TARGET', '当前分支还没有提交，无法 Revert。')
        if (target.parentHashes.length !== 1) {
          throw new GitFailure('INVALID_TARGET', 'Revert 仅支持单父提交，不能撤销根提交或合并提交。')
        }
        const detail = [
          `将在 ${repo.currentBranch} 上创建一个新提交，撤销 ${hash.slice(0, 12)} 的改动，不改写历史、不推送。`,
          '遇到冲突会停止并保留现场，请在外部处理。',
          target.subject.slice(0, 160)
        ].join('\n')
        if (!(await confirm('Revert 此提交', detail))) return false
        return write(
          ['-c', 'rerere.enabled=false', 'revert', '--no-edit', hash],
          'Revert 失败，已停止。请检查冲突、空提交或 Git 操作状态，在外部处理后刷新，勿重复操作。',
          true
        )
      }
      if (hash === repo.headHash) throw new GitFailure('INVALID_TARGET', '此提交已是当前分支的 HEAD。')

      const { mainline } = action
      const args = ['-c', 'rerere.enabled=false', 'cherry-pick', '--no-edit']
      let base = ''
      if (target.isMerge) {
        if (mainline === undefined || !Number.isInteger(mainline) || mainline < 1 || mainline > target.parentHashes.length) {
          throw new GitFailure('INVALID_TARGET', '请为合并提交选择一个有效的主线父提交。')
        }
        args.push('-m', String(mainline))
        base = `相对父提交 ${mainline}（${target.parentHashes[mainline - 1].slice(0, 12)}）的`
      } else if (mainline !== undefined) {
        throw new GitFailure('INVALID_TARGET', '普通提交不能指定主线父提交。')
      }
      const detail = [
        `将 ${hash.slice(0, 12)} ${base}改动应用到 ${repo.currentBranch} 并创建提交，不推送。`,
        '遇到冲突会停止并保留现场，请在外部处理。',
        target.subject.slice(0, 160)
      ].join('\n')
      if (!(await confirm('Cherry-pick 到当前分支', detail))) return false
      return write(
        [...args, hash],
        'Cherry-pick 失败，已停止。请检查冲突、空提交或 Git 操作状态，在外部处理后刷新，勿重复操作。',
        true
      )
    }
    case 'checkout':
    case 'createBranch':
    case 'tag': {
      const { hash } = action
      if (!isHash(hash) || !(repo.commits.some((c) => c.hash === hash) || hash === repo.headHash))
        throw invalid
      if (action.kind === 'checkout') {
        if (repo.isDirty) throw dirty
        if (!(await confirm('检出此提交', `检出 ${hash.slice(0, 12)} 后将进入游离 HEAD，不会移动分支。`)))
          return false
        return write(['switch', '--detach', hash], '无法检出该提交，请检查工作区状态。', true)
      }
      await checkName(git, action.name, action.kind === 'tag')
      if (action.kind === 'tag') {
        return write(
          ['-c', 'tag.gpgSign=false', 'tag', '--', action.name, hash],
          '标签创建失败，请检查名称是否重复。'
        )
      }
      return write(['branch', '--no-track', '--', action.name, hash], '新建分支失败，请检查名称是否重复。')
    }
    case 'switch':
    case 'renameBranch':
    case 'deleteBranch': {
      const branch = repo.branches.find((ref) => !ref.remote && ref.name === action.branch)
      if (!branch || (branch.current && action.kind !== 'renameBranch')) throw invalid
      await checkName(git, branch.name)
      if (action.kind === 'renameBranch') await checkName(git, action.name)
      if (
        action.kind === 'deleteBranch' &&
        !(await confirm('删除分支', `删除本地分支 ${branch.name}？不会强制删除。`))
      )
        return false
      const target = await git.run(['show-ref', '--verify', '--hash', `refs/heads/${branch.name}`], {
        failure: stale
      })
      if (target.trim() !== branch.targetHash) throw stale
      if (action.kind === 'switch') {
        return write(
          ['switch', '--no-guess', '--', branch.name],
          '切换失败，请检查分支是否已在其他工作树中检出。',
          true
        )
      }
      if (action.kind === 'renameBranch') {
        return write(
          ['branch', '-m', '--', branch.name, action.name],
          '重命名失败，请检查分支名称和其他工作树。'
        )
      }
      return write(['branch', '-d', '--', branch.name], '未删除：分支可能未合并或仍在使用中。')
    }
    case 'fetch':
    case 'pull':
    case 'push': {
      const { kind, remote } = action
      const branch = repo.currentBranch
      // 只接收已配置的名称，不接受 URL、路径、选项或手写 refspec。
      if (
        !repo.remotes.some((item) => item.name === remote) ||
        !/^[\p{L}\p{N}_][\p{L}\p{N}_.-]*$/u.test(remote)
      )
        throw invalid
      if (kind !== 'fetch') {
        if (!branch || !repo.headHash) throw new GitFailure('INVALID_TARGET', '请先切换到有提交的本地分支。')
        await checkName(git, branch)
      }
      if (kind === 'pull' && repo.isDirty) throw dirty
      const descriptions = {
        fetch: ['Fetch', `从 ${remote} 获取更新，不切换分支。`],
        pull: ['Pull', `将 ${remote}/${branch} 快进合入本地 ${branch}，不变基。`],
        push: ['Push', `将本地 ${branch} 推送到 ${remote}/${branch}。这会更新远端分支，不强制推送。`]
      }
      const [title, detail] = descriptions[kind]
      if (!(await confirm(title, detail))) return false
      const names = parseRemotes(await git.run(['remote']))
      if (!names.some((item) => item.name === remote)) throw stale
      await checkState(git, repo, kind === 'pull')
      const ref = `refs/heads/${branch}`
      const commands = {
        fetch: ['fetch', '--no-prune', '--no-recurse-submodules', '--', remote],
        pull: [
          'pull',
          '--ff-only',
          '--no-rebase',
          '--no-autostash',
          '--no-recurse-submodules',
          '--',
          remote,
          ref
        ],
        push: ['push', '--no-follow-tags', '--recurse-submodules=no', '--', remote, `${ref}:${ref}`]
      }
      await git.run(commands[kind], {
        timeoutMs: 120_000,
        failure: new GitFailure('REMOTE_FAILED', `${title} 失败。请检查系统 Git 认证、远端分支与快进条件。`)
      })
      return true
    }
    default:
      throw invalid
  }
}
