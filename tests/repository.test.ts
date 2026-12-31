import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import { CommitDiff } from '../src/main/commit-diff'
import { GitCommandRunner } from '../src/main/git-client'
import { RecentRepositories } from '../src/main/recent-repositories'
import { executeAction, indexWarning } from '../src/main/repository-actions'
import { loadMoreCommits, loadRepository } from '../src/main/repository-service'
import { WorkspaceDiff } from '../src/main/workspace-diff'
import { filterCommits } from '../src/shared/commit-search'
import type { RepositoryAction, RepositorySnapshot } from '../src/shared/repository-types'

// 在项目的构建目录下创建独立工作树。不使用网络协议、个人身份、全局 Git 配置或 hook。
process.env.GIT_ALLOW_PROTOCOL = 'file'
process.env.GIT_CONFIG_NOSYSTEM = '1'
process.env.GIT_CONFIG_GLOBAL = resolve('out/tests/empty-config')
process.env.GIT_AUTHOR_NAME = process.env.GIT_COMMITTER_NAME = 'Fixture'
process.env.GIT_AUTHOR_EMAIL = process.env.GIT_COMMITTER_EMAIL = 'fixture@example.invalid'

async function fixture(t: TestContext): Promise<{ root: string; path: string; git: GitCommandRunner }> {
  const parent = await realpath(resolve('out/tests'))
  const root = await mkdtemp(join(parent, 'gittree-'))
  t.after(async () => {
    assert.equal(dirname(await realpath(root)), parent)
    assert.match(basename(root), /^gittree-[a-zA-Z0-9]{6}$/)
    await rm(root, { recursive: true, force: true, maxRetries: 3 })
  })
  const path = join(root, '仓库 A')
  await mkdir(path)
  const git = new GitCommandRunner(path)
  await git.run(['init', '-b', 'main'])
  return { root, path, git }
}

async function commit(path: string, git: GitCommandRunner, text: string): Promise<string> {
  await mkdir(join(path, '子目录'), { recursive: true })
  await writeFile(join(path, '子目录', '[a] b.txt'), text + '\n')
  await git.run(['add', '--', '子目录'])
  await git.run(['commit', '-m', text])
  return (await git.run(['rev-parse', 'HEAD'])).trim()
}

function act(
  repo: RepositorySnapshot,
  action: RepositoryAction,
  confirm = async (): Promise<boolean> => true
): Promise<boolean> {
  return executeAction(repo, action, new AbortController().signal, confirm)
}

test('runner: cancellation, timeout and output ceiling', async (t) => {
  const { path, git: runner } = await fixture(t)
  const controller = new AbortController()
  const git = new GitCommandRunner(path, controller.signal)
  const pending = git.run(['hash-object', '--stdin'])
  controller.abort()
  await assert.rejects(pending, { code: 'CANCELLED' })
  await assert.rejects(git.run(['--version']), { code: 'CANCELLED' })
  await assert.rejects(runner.run(['hash-object', '--stdin'], { timeoutMs: 100 }), { code: 'TIMEOUT' })
  await assert.rejects(runner.run(['--version'], { maxBuffer: 1 }), { code: 'OUTPUT_LIMIT' })
})

test('workspace: partial staging, literal paths, renamed files and stale selections', async (t) => {
  const { path, git } = await fixture(t)
  await commit(path, git, 'base')
  const name = '子目录/[a] b.txt'
  const diff = new WorkspaceDiff()
  await writeFile(join(path, name), 'indexed\n')
  await git.run(['add', '--', name])
  await writeFile(join(path, name), 'working\n')
  const repo = await loadRepository(path)
  assert.deepEqual(repo.workspace.staged, [{ status: 'M', path: name }])
  assert.deepEqual(repo.workspace.modified, [{ status: 'M', path: name }])
  const staged = await diff.read(repo, 'staged', name)
  assert.ok(staged.ok && staged.value.kind === 'text')
  assert.match(staged.value.text, /-base\r?\n\+indexed/)
  assert.doesNotMatch(staged.value.text, /working/)
  const modified = await diff.read(repo, 'modified', name)
  assert.ok(modified.ok && modified.value.kind === 'text')
  assert.match(modified.value.text, /-indexed\r?\n\+working/)
  for (const [group, file] of [['staged', '../other'], ['untracked', name], ['bad', name]]) {
    const result = await diff.read(repo, group, file)
    assert.ok(!result.ok && result.error.code === 'INVALID_TARGET')
  }
  await git.run(['commit', '-m', 'index'])
  await git.run(['mv', '--', name, 'renamed.txt'])
  await git.run(['config', '--local', 'status.renames', 'false'])
  const renamed = await loadRepository(path)
  assert.deepEqual(renamed.workspace.staged, [{ status: 'R', oldPath: name, path: 'renamed.txt' }])
  const rename = await diff.read(renamed, 'staged', 'renamed.txt')
  assert.ok(rename.ok && rename.value.kind === 'empty')
  assert.match(rename.value.text, /rename to renamed.txt/)
  const after = await diff.read(renamed, 'modified', 'renamed.txt')
  assert.ok(after.ok && after.value.text.includes('+working'))
  assert.equal((await diff.read(renamed, 'modified', name)).ok, false)
})

test('workspace: unborn HEAD, nested untracked, binary and empty diffs leave the index unchanged', async (t) => {
  const { path, git } = await fixture(t)
  await writeFile(join(path, 'initial'), 'first\n')
  await writeFile(join(path, 'blob'), Buffer.from([0, 1, 2]))
  await git.run(['add', '--', 'initial', 'blob'])
  await mkdir(join(path, 'new'))
  await writeFile(join(path, 'new', '未跟踪 [x]'), 'new content\n')
  await writeFile(join(path, 'new', 'empty'), '')
  await writeFile(join(path, 'new', 'bin'), Buffer.from([0, 1, 2]))
  await git.run(['config', '--local', 'status.showUntrackedFiles', 'no'])
  const index = await git.run(['ls-files', '--stage', '-z'])
  const repo = await loadRepository(path)
  assert.equal(repo.headHash, null)
  assert.equal(repo.workspace.untracked.length, 3)
  const diff = new WorkspaceDiff()
  const first = await diff.read(repo, 'staged', 'initial')
  assert.ok(first.ok && first.value.text.includes('+first'))
  const added = await diff.read(repo, 'untracked', 'new/未跟踪 [x]')
  assert.ok(added.ok && added.value.kind === 'text' && added.value.text.includes('+new content'))
  const empty = await diff.read(repo, 'untracked', 'new/empty')
  assert.ok(empty.ok && empty.value.kind === 'empty')
  for (const [group, file] of [['staged', 'blob'], ['untracked', 'new/bin']]) {
    const binary = await diff.read(repo, group, file)
    assert.deepEqual(binary, { ok: true, value: { kind: 'binary', text: '' } })
  }
  assert.equal(await git.run(['ls-files', '--stage', '-z']), index)
  assert.deepEqual((await loadRepository(path)).workspace, repo.workspace)
})

test('index: stage and unstage literal files before the first commit without changing the worktree', async (t) => {
  const { path, git } = await fixture(t)
  const file = '-新 [a].txt'
  await writeFile(join(path, file), 'first\n')
  await writeFile(join(path, '-新 a.txt'), 'other\n')
  const repo = await loadRepository(path)
  const stage = { kind: 'stage', group: 'untracked', path: file } as const
  assert.equal(await act(repo, stage, async () => false), false)
  assert.equal(await git.run(['ls-files', '-z']), '')
  await act(repo, stage)
  assert.equal(await git.run(['ls-files', '-z']), file + '\0')
  await writeFile(join(path, file), 'later\n')
  const staged = await loadRepository(path)
  assert.equal(staged.headHash, null)
  assert.equal(staged.workspace.modified[0].path, file)
  const unstage = { kind: 'unstage', path: file } as const
  assert.equal(await act(staged, unstage, async () => false), false)
  assert.equal(await git.run(['show', `:${file}`]), 'first\n')
  await act(staged, unstage)
  assert.equal(await git.run(['ls-files', '-z']), '')
  assert.equal(await readFile(join(path, file), 'utf8'), 'later\n')
  assert.equal((await loadRepository(path)).workspace.untracked.length, 2)
})

test('index: partially staged files use only the chosen group and keep other staged content', async (t) => {
  const { path, git } = await fixture(t)
  const head = await commit(path, git, 'base')
  const file = '子目录/[a] b.txt'
  await writeFile(join(path, file), 'indexed\n')
  await writeFile(join(path, 'other'), 'keep')
  await git.run(['add', '--', file, 'other'])
  await writeFile(join(path, file), 'latest\n')
  const stage = { kind: 'stage', group: 'modified', path: file } as const
  const unstage = { kind: 'unstage', path: file } as const
  const partial = await loadRepository(path)
  assert.ok(indexWarning(stage, partial.workspace))
  await act(partial, stage)
  assert.equal(await git.run(['show', `:${file}`]), 'latest\n')
  const staged = await loadRepository(path)
  assert.equal(indexWarning(stage, staged.workspace), undefined)
  await writeFile(join(path, file), 'still working\n')
  await act(await loadRepository(path), unstage)
  const after = await loadRepository(path)
  assert.equal(indexWarning(unstage, after.workspace), undefined)
  assert.equal(after.headHash, head)
  assert.deepEqual(after.workspace.staged, [{ status: 'A', path: 'other' }])
  assert.equal(await git.run(['show', `:${file}`]), 'base\n')
  assert.equal(await readFile(join(path, file), 'utf8'), 'still working\n')
})

test('index: undo both sides of a rename and stage a deletion without recreating files', async (t) => {
  const { path, git } = await fixture(t)
  await commit(path, git, 'base')
  const old = '子目录/[a] b.txt'
  const next = '移动后.txt'
  await git.run(['mv', '--', old, next])
  await writeFile(join(path, next), 'after move')
  const repo = await loadRepository(path)
  assert.equal(repo.workspace.staged[0].status, 'R')
  await act(repo, { kind: 'unstage', path: next })
  const restored = await loadRepository(path)
  assert.deepEqual(restored.workspace.staged, [])
  assert.deepEqual(restored.workspace.modified, [{ status: 'D', path: old }])
  assert.deepEqual(restored.workspace.untracked, [{ status: '?', path: next }])
  await act(restored, { kind: 'stage', group: 'modified', path: old })
  const removed = await loadRepository(path)
  assert.deepEqual(removed.workspace.staged, [{ status: 'D', path: old }])
  await act(removed, { kind: 'unstage', path: old })
  assert.equal(await git.run(['ls-files', '-z']), old + '\0')
  await assert.rejects(readFile(join(path, old)), { code: 'ENOENT' })
  assert.equal(await readFile(join(path, next), 'utf8'), 'after move')
})

test('index: stage all handles deletions, partial edits and a long NUL list, not ignored files', async (t) => {
  const { path, git } = await fixture(t)
  await commit(path, git, 'base')
  const old = '子目录/[a] b.txt'
  await rename(join(path, old), join(path, 'moved.txt'))
  await writeFile(join(path, '.gitignore'), 'ignored\n')
  await writeFile(join(path, 'ignored'), 'private')
  await writeFile(join(path, 'partial'), 'first')
  await git.run(['add', '--', 'partial'])
  await writeFile(join(path, 'partial'), 'second')
  const names = Array.from({ length: 400 }, (_, i) => `file ${i} [x] ${'a'.repeat(75)}`)
  for (const name of names) await writeFile(join(path, name), 'x')
  const repo = await loadRepository(path)
  const before = await git.run(['ls-files', '--stage', '-z'])
  assert.equal(await act(repo, { kind: 'stageAll' }, async () => false), false)
  assert.equal(await git.run(['ls-files', '--stage', '-z']), before)
  await act(repo, { kind: 'stageAll' })
  const after = await loadRepository(path)
  assert.deepEqual(after.workspace.modified, [])
  assert.deepEqual(after.workspace.untracked, [])
  const indexed = (await git.run(['ls-files', '-z'])).split('\0').filter(Boolean)
  assert.deepEqual(indexed.sort(), [...names, '.gitignore', 'moved.txt', 'partial'].sort())
  assert.equal(await git.run(['show', ':partial']), 'second')
  assert.equal(await readFile(join(path, 'ignored'), 'utf8'), 'private')
  await assert.rejects(act(after, { kind: 'stageAll' }), { code: 'INVALID_TARGET' })
})

test('index: reject forged selections and revalidate the file list after confirmation', async (t) => {
  const { path, git } = await fixture(t)
  await writeFile(join(path, 'one'), '1')
  const repo = await loadRepository(path)
  const stage = { kind: 'stage', group: 'untracked', path: 'one' } as const
  for (const action of [
    { ...stage, path: '../outside' },
    { ...stage, path: '.' },
    { ...stage, path: '--all' },
    { ...stage, group: 'modified' },
    { ...stage, group: 'staged' },
    { kind: 'unstage', path: 'one' }
  ]) {
    await assert.rejects(act(repo, action as RepositoryAction), { code: 'INVALID_TARGET' })
  }
  await assert.rejects(act(repo, { kind: 'stageAll' }, async () => {
    await writeFile(join(path, 'two'), '2')
    return true
  }), { code: 'STALE' })
  assert.equal(await git.run(['ls-files', '-z']), '')
  const updated = await loadRepository(path)
  await assert.rejects(act(updated, stage, async () => {
    await git.run(['add', '--', 'one'])
    await writeFile(join(path, 'one'), 'changed')
    return true
  }), { code: 'STALE' })
  assert.equal(await git.run(['show', ':one']), '1')
  assert.equal(await readFile(join(path, 'one'), 'utf8'), 'changed')
})

test('index: unresolved conflicts cannot be silently marked resolved', async (t) => {
  const { path, git } = await fixture(t)
  await commit(path, git, 'base')
  await git.run(['switch', '-c', 'topic'])
  await commit(path, git, 'theirs')
  await git.run(['switch', 'main'])
  await commit(path, git, 'ours')
  await assert.rejects(git.run(['merge', '--no-edit', 'topic']), { code: 'READ_FAILED' })
  const repo = await loadRepository(path)
  const file = repo.workspace.modified[0]
  assert.equal(file.status, 'U')
  const before = await git.run(['ls-files', '-u', '-z'])
  assert.ok(before)
  await assert.rejects(act(repo, { kind: 'stage', group: 'modified', path: file.path }), {
    code: 'INVALID_TARGET'
  })
  await assert.rejects(act(repo, { kind: 'stageAll' }), { code: 'INVALID_TARGET' })
  await assert.rejects(act(repo, { kind: 'commit', message: 'unresolved' }), { message: /冲突/ })
  await assert.rejects(act(repo, { kind: 'stashPush', message: '', includeUntracked: true }), { message: /冲突/ })
  assert.equal(await git.run(['ls-files', '-u', '-z']), before)
})

test('commit: reject blank or invalid messages and missing staged changes before confirmation', async (t) => {
  const { path, git } = await fixture(t)
  await writeFile(join(path, 'new.txt'), 'staged')
  const unexpected = async (): Promise<boolean> => assert.fail('unexpected confirmation')
  await assert.rejects(act(await loadRepository(path), { kind: 'commit', message: 'nothing' }, unexpected), {
    code: 'INVALID_TARGET', message: /没有已暂存/
  })
  await git.run(['add', '--', 'new.txt'])
  const repo = await loadRepository(path)
  for (const message of ['', '  \r\n\t　', 'bad\0value']) {
    await assert.rejects(act(repo, { kind: 'commit', message }, unexpected), {
      code: 'INVALID_TARGET', message: /提交信息/
    })
  }
  assert.equal(await act(repo, { kind: 'commit', message: 'cancel' }, async () => false), false)
  const after = await loadRepository(path)
  assert.equal(after.headHash, null)
  assert.equal(after.stagedVersion, repo.stagedVersion)
})

test('commit: first commit preserves literal multiline message and excludes later edits and untracked files', async (t) => {
  const { path, git } = await fixture(t)
  await writeFile(join(path, 'only.txt'), 'indexed')
  await git.run(['add', '--', 'only.txt'])
  const repo = await loadRepository(path)
  const message = '--amend 首次提交 "A & B"\n\n保留正文'
  await act(repo, { kind: 'commit', message }, async () => {
    await writeFile(join(path, 'only.txt'), 'working')
    await writeFile(join(path, 'extra.txt'), 'untracked')
    return true
  })
  const after = await loadRepository(path)
  assert.equal(after.commitCount, 1)
  assert.ok(after.commits[0].isRoot && after.commits[0].isHead)
  assert.equal(after.commits[0].hash, after.headHash)
  assert.equal((await git.run(['log', '-1', '--format=%B'])).trim(), message)
  assert.equal(await git.run(['show', 'HEAD:only.txt']), 'indexed')
  assert.equal(await git.run(['ls-tree', '-z', '--name-only', 'HEAD']), 'only.txt\0')
  assert.equal(after.workspace.staged.length, 0)
  assert.equal(after.workspace.modified[0].path, 'only.txt')
  assert.equal(after.workspace.untracked[0].path, 'extra.txt')
  assert.equal(await readFile(join(path, 'only.txt'), 'utf8'), 'working')
})

test('commit: recheck the index, even when paths and status letters are unchanged', async (t) => {
  const { path, git } = await fixture(t)
  const head = await commit(path, git, 'original')
  const file = '子目录/[a] b.txt'
  await writeFile(join(path, file), 'version one')
  await git.run(['add', '--', file])
  const snapshot = await loadRepository(path)
  const action = { kind: 'commit', message: 'stale' } as const
  await assert.rejects(act(snapshot, action, async () => {
    await writeFile(join(path, file), 'different version')
    await git.run(['add', '--', file])
    return true
  }), { code: 'STALE', message: /暂存内容已改变/ })
  const updated = await loadRepository(path)
  assert.deepEqual(updated.workspace, snapshot.workspace)
  assert.notEqual(updated.stagedVersion, snapshot.stagedVersion)
  await assert.rejects(act(updated, action, async () => {
    await git.run(['restore', '--staged', '--', file])
    return true
  }), { code: 'STALE', message: /没有已暂存/ })
  assert.equal((await loadRepository(path)).headHash, head)
})

test('commit: keep the new HEAD in a capped graph with newer dates on another branch', async (t) => {
  const { path, git } = await fixture(t)
  const history = Array.from({ length: 501 }, (_, i) =>
    `commit refs/heads/future\ncommitter Fixture <fixture@example.invalid> ${2140000000 + i} +0000\ndata 1\nx\n\n`
  )
  await git.run(['fast-import', '--quiet'], { input: history.join('') + 'done\n' })
  await writeFile(join(path, 'initial'), 'head')
  await git.run(['add', '--', 'initial'])
  await act(await loadRepository(path), { kind: 'commit', message: 'current' })
  const after = await loadRepository(path)
  assert.equal(after.commitCount, 502)
  assert.equal(after.loadedCommitCount, 500)
  assert.equal(after.commits.find((item) => item.hash === after.headHash)?.subject, 'current')
  const remaining = await loadMoreCommits(after)
  assert.equal(remaining.length, 2)
  assert.ok(remaining.every((item) => item.hash !== after.headHash && item.ownerBranchName === 'future'))
  assert.equal(after.loadedCommitCount, 502)
  assert.equal(new Set(after.commits.map((item) => item.hash)).size, 502)
})

test('history pages: return only bounded deltas, keep graph continuity and allow details on older commits', async (t) => {
  const { path, git } = await fixture(t)
  const history = Array.from({ length: 1003 }, (_, i) => {
    const title = `change-${i}`
    return `commit refs/heads/main\ncommitter Fixture <fixture@example.invalid> ${1600000000 + i} +0000\ndata ${title.length}\n${title}\n\n`
  })
  await git.run(['fast-import', '--quiet'], { input: history.join('') + 'done\n' })
  const repo = await loadRepository(path)
  assert.equal(repo.commitCount, 1003)
  assert.equal(repo.loadedCommitCount, 500)
  const selected = repo.commits[10]
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(loadMoreCommits(repo, controller.signal), { code: 'CANCELLED' })
  assert.equal(repo.commits.length, 500)
  const page = await loadMoreCommits(repo)
  assert.equal(page.length, 500)
  assert.equal(page[0].subject, 'change-502')
  assert.equal(repo.commits[499].firstParentHash, page[0].hash)
  assert.equal(repo.loadedCommitCount, 1000)
  assert.equal(repo.commits[10], selected)
  const tail = await loadMoreCommits(repo)
  assert.deepEqual(tail.map((item) => item.subject), ['change-2', 'change-1', 'change-0'])
  assert.equal(repo.loadedCommitCount, 1003)
  assert.equal(new Set(repo.commits.map((item) => item.hash)).size, 1003)
  assert.ok(repo.commits.every((item) => item.ownerBranchName === 'main'))
  assert.deepEqual(await loadMoreCommits(repo), [])
  assert.ok((await new CommitDiff().read(repo, tail[2].hash)).ok)
  assert.equal((await loadRepository(path)).loadedCommitCount, 500)
})

test('history pages: UTF-8 messages, search and stash labels survive GBK log output settings', async (t) => {
  const { path, git } = await fixture(t)
  const history = Array.from({ length: 501 }, (_, i) => {
    const message = i === 0 ? '早期提交\n\n跨页检索' : `entry-${i}`
    return `commit refs/heads/old\ncommitter Fixture <fixture@example.invalid> ${1600000000 + i} +0000\ndata ${Buffer.byteLength(message)}\n${message}\n\n`
  })
  await git.run(['fast-import', '--quiet'], { input: history.join('') + 'done\n' })
  const head = await commit(path, git, '近期提交\n\n当前正文')
  await writeFile(join(path, '子目录/[a] b.txt'), 'worktree\n')
  await git.run(['stash', 'push', '-m', '本地暂存说明'])
  await git.run(['config', '--local', 'i18n.logOutputEncoding', 'GBK'])

  const repo = await loadRepository(path)
  assert.equal(repo.loadedCommitCount, 500)
  const latest = repo.commits.find((item) => item.hash === head)
  assert.equal(latest?.subject, '近期提交')
  assert.equal(latest.body.trim(), '当前正文')
  assert.deepEqual(filterCommits(repo.commits, '当前正文'), [latest])
  assert.equal(repo.stashes[0].message, 'On main: 本地暂存说明')
  assert.deepEqual(filterCommits(repo.commits, '跨页检索'), [])
  const page = await loadMoreCommits(repo)
  const oldest = page.at(-1)
  assert.equal(oldest?.subject, '早期提交')
  assert.equal(oldest.body.trim(), '跨页检索')
  assert.deepEqual(filterCommits(repo.commits, '跨页检索'), [oldest])
  assert.equal((await git.run(['config', '--local', 'i18n.logOutputEncoding'])).trim(), 'GBK')
})

test('history pages: log decoration exclusions cannot hide HEAD, branch lanes or older tags', async (t) => {
  const { path, git } = await fixture(t)
  const history = Array.from({ length: 503 }, (_, i) =>
    `commit refs/heads/main\ncommitter Fixture <fixture@example.invalid> ${1600000000 + i} +0000\ndata 1\nx\n\n`
  )
  await git.run(['fast-import', '--quiet'], { input: history.join('') + 'done\n' })
  await git.run(['tag', '版本/首个', 'HEAD~502'])
  await git.run(['branch', 'feature/early', 'HEAD~501'])
  const exclusions = ['HEAD', 'refs/heads/*', 'refs/tags/*']
  for (const pattern of exclusions) await git.run(['config', '--local', '--add', 'log.excludeDecoration', pattern])
  for (const branch of ['main', 'feature/early', null]) {
    if (branch === 'feature/early') await git.run(['switch', branch])
    if (branch === null) await git.run(['switch', '--detach', 'HEAD'])
    const repo = await loadRepository(path)
    assert.equal(repo.currentBranch, branch)
    const head = repo.commits[0]
    assert.equal(head.hash, repo.headHash)
    assert.equal(head.isHead, true)
    assert.equal(head.isDetachedHead, branch === null)
    assert.equal(head.headBranchName, branch)
    if (branch) assert.equal(head.ownerBranchName, branch)
    assert.equal((await loadMoreCommits(repo)).length, 3)
    assert.equal(repo.commits.filter((item) => item.isHead).length, 1)
    const tag = repo.tags.find((item) => item.name === '版本/首个')!
    assert.deepEqual(repo.commits.find((item) => item.hash === tag.targetHash)?.tagNames, [tag.name])
    assert.equal(new Set(repo.commits.map((item) => item.hash)).size, 503)
  }
  assert.deepEqual((await git.run(['config', '--local', '--get-all', 'log.excludeDecoration'])).trim().split(/\r?\n/), exclusions)
})

test('history pages: do not append when another ref moves while HEAD stays the same', async (t) => {
  const { path, git } = await fixture(t)
  const history = Array.from({ length: 501 }, (_, i) =>
    `commit refs/heads/main\ncommitter Fixture <fixture@example.invalid> ${1600000000 + i} +0000\ndata 1\nx\n\n`
  )
  await git.run(['fast-import', '--quiet'], { input: history.join('') + 'done\n' })
  const repo = await loadRepository(path)
  await git.run(['branch', 'new-ref', 'HEAD^'])
  await assert.rejects(loadMoreCommits(repo), { code: 'STALE', message: /刷新/ })
  assert.equal(repo.loadedCommitCount, 500)
  assert.equal(repo.commits.length, 500)
  assert.equal((await loadMoreCommits(await loadRepository(path))).length, 1)
})

test('history pages: reject a changed detached tip in a linked worktree with unchanged local refs', async (t) => {
  const { root, path, git } = await fixture(t)
  const history = Array.from({ length: 503 }, (_, i) =>
    `commit refs/heads/main\ncommitter Fixture <fixture@example.invalid> ${1600000000 + i} +0000\ndata 1\nx\n\n`
  )
  await git.run(['fast-import', '--quiet'], { input: history.join('') + 'done\n' })
  const linked = join(root, '关联工作树 B')
  await git.run(['worktree', 'add', '--detach', linked, 'HEAD'])
  const other = new GitCommandRunner(linked)
  const create = async (subject: string): Promise<string> =>
    (await git.run(['commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', subject])).trim()
  const first = await create('only in previous snapshot')
  const second = await create('only after refresh')
  await other.run(['switch', '--detach', first])
  const repo = await loadRepository(path)
  const original = repo.commits.slice()
  const refs = await git.run(['show-ref', '--head'])
  assert.equal(repo.commitCount, 504)
  assert.ok(original.some((item) => item.hash === first))
  await other.run(['switch', '--detach', second])
  assert.equal(await git.run(['show-ref', '--head']), refs)
  await assert.rejects(loadMoreCommits(repo), { code: 'STALE', message: /刷新/ })
  assert.equal(repo.loadedCommitCount, 500)
  assert.deepEqual(repo.commits, original)
  const fresh = await loadRepository(path)
  assert.equal(fresh.headHash, repo.headHash)
  assert.equal(fresh.commitCount, repo.commitCount)
  assert.equal((await loadMoreCommits(fresh)).length, 4)
  assert.equal(new Set(fresh.commits.map((item) => item.hash)).size, 504)
  assert.ok(fresh.commits.some((item) => item.hash === second))
  assert.ok(!fresh.commits.some((item) => item.hash === first))
  assert.doesNotMatch(JSON.stringify(fresh), /关联工作树 B/)
})

test('history pages: reject a different branch or detached HEAD at the same commit', async (t) => {
  const { path, git } = await fixture(t)
  const history = Array.from({ length: 503 }, (_, i) =>
    `commit refs/heads/main\ncommitter Fixture <fixture@example.invalid> ${1600000000 + i} +0000\ndata 1\nx\n\n`
  )
  await git.run(['fast-import', '--quiet'], { input: history.join('') + 'done\n' })
  await git.run(['branch', 'same-tip'])
  for (const args of [['same-tip'], ['--detach', 'HEAD'], ['main']]) {
    const repo = await loadRepository(path)
    const original = repo.commits.slice()
    await git.run(['switch', ...args])
    await assert.rejects(loadMoreCommits(repo), { code: 'STALE', message: /刷新/ })
    assert.equal(repo.loadedCommitCount, 500)
    assert.deepEqual(repo.commits, original)
    const fresh = await loadRepository(path)
    assert.equal(fresh.headHash, repo.headHash)
    assert.notEqual(fresh.currentBranch, repo.currentBranch)
    assert.equal((await loadMoreCommits(fresh)).length, 3)
    assert.equal(fresh.loadedCommitCount, 503)
  }
  // 当前分支没有首个提交时，其他分支的历史仍然可以分页。
  await git.run(['switch', '--orphan', 'unborn'])
  const unborn = await loadRepository(path)
  assert.equal(unborn.headHash, null)
  assert.equal((await loadMoreCommits(unborn)).length, 3)
})

test('history migrates without opening, persists, deduplicates and removes only records', async (t) => {
  const { root, path } = await fixture(t)
  const store = new RecentRepositories(root)
  const other = join(root, 'B')
  assert.equal((await store.list(other))[0].openedAt, null)
  await Promise.all([store.remember(path), store.remember(other), store.remember(path)])
  const rows = await new RecentRepositories(root).list()
  assert.equal(rows[0].name, '仓库 A')
  assert.ok(rows[0].openedAt)
  assert.deepEqual(
    rows.map((r) => r.path),
    [path, other]
  )
  assert.equal((await store.remove(path)).length, 1)
  assert.equal((await loadRepository(path)).commitCount, 0)
  await assert.rejects(loadRepository(other), { code: 'INVALID_PATH' })
})

test('real Git: root, per-file diff, rename, merge against first parent, invalid selections', async (t) => {
  const { path, git } = await fixture(t)
  const first = await commit(path, git, '初次')
  const second = await commit(path, git, '第二次')
  await git.run(['switch', '-c', 'topic'])
  await git.run(['mv', '子目录/[a] b.txt', 'moved.txt'])
  await git.run(['commit', '-m', 'rename'])
  await git.run(['switch', 'main'])
  await git.run(['merge', '--no-ff', '-m', 'merge', 'topic'])
  const repo = await loadRepository(path)
  const diff = new CommitDiff()
  assert.equal(repo.mergeCount, 1)
  for (const hash of [first, second]) {
    const files = await diff.read(repo, hash)
    assert.ok(files.ok && Array.isArray(files.value))
    assert.equal(files.value[0].path, '子目录/[a] b.txt')
    const patch = await diff.read(repo, hash, files.value[0].path)
    assert.ok(patch.ok && typeof patch.value === 'string')
    assert.match(patch.value, hash === first ? /\+初次/ : /-初次\r?\n\+第二次/)
  }
  const changed = await diff.read(repo, repo.headHash)
  assert.ok(changed.ok && Array.isArray(changed.value))
  assert.equal(changed.value[0].status, 'R')
  const renamed = await diff.read(repo, repo.headHash, 'moved.txt')
  assert.ok(renamed.ok && typeof renamed.value === 'string' && renamed.value.includes('rename to'))
  assert.equal((await diff.read(repo, repo.headHash, '../other')).ok, false)
  assert.equal((await diff.read(repo, '--help')).ok, false)
})

test('node and local branch actions use exact targets, no overwrite or force delete', async (t) => {
  const { path, git } = await fixture(t)
  const hash = await commit(path, git, 'base')
  await commit(path, git, 'tip')
  const repo = await loadRepository(path)
  await assert.rejects(act(repo, { kind: 'tag', hash, name: '--force' }), { code: 'INVALID_TARGET' })
  await assert.rejects(act(repo, { kind: 'checkout', hash: 'HEAD' }), { code: 'INVALID_TARGET' })
  await act(repo, { kind: 'createBranch', hash, name: 'feature/新' })
  await act(repo, { kind: 'tag', hash, name: 'v1' })
  await assert.rejects(act(repo, { kind: 'tag', hash, name: 'v1' }), { code: 'WRITE_FAILED' })
  assert.equal((await loadRepository(path)).tags[0].targetHash, hash)
  assert.equal(await act(repo, { kind: 'checkout', hash }, async () => false), false)
  assert.equal((await loadRepository(path)).currentBranch, 'main')
  await act(repo, { kind: 'checkout', hash })
  const detached = await loadRepository(path)
  assert.ok(detached.detachedHead && detached.headHash === hash)
  await act(detached, { kind: 'switch', branch: 'feature/新' })
  await act(await loadRepository(path), { kind: 'renameBranch', branch: 'feature/新', name: 'topic' })
  const renamed = await loadRepository(path)
  assert.equal(renamed.currentBranch, 'topic')
  await assert.rejects(act(renamed, { kind: 'deleteBranch', branch: 'topic' }), { code: 'INVALID_TARGET' })
  await act(renamed, { kind: 'switch', branch: 'main' })
  await act(await loadRepository(path), { kind: 'deleteBranch', branch: 'topic' })
  assert.equal((await loadRepository(path)).branches.length, 1)
  await git.run(['switch', '-c', 'unmerged'])
  await commit(path, git, 'do not lose')
  await git.run(['switch', 'main'])
  await assert.rejects(act(await loadRepository(path), { kind: 'deleteBranch', branch: 'unmerged' }), {
    code: 'WRITE_FAILED'
  })
})

test('fresh dirty check rejects checkout, switch and pull even with an old clean snapshot', async (t) => {
  const { path, git } = await fixture(t)
  const hash = await commit(path, git, 'base')
  await git.run(['branch', 'other'])
  await git.run(['remote', 'add', 'local', path])
  await git.run(['config', '--local', 'status.showUntrackedFiles', 'no'])
  const repo = await loadRepository(path)
  const file = join(path, 'work.txt')
  await writeFile(file, 'keep')
  for (const staged of [false, true]) {
    if (staged) await git.run(['add', '--', 'work.txt'])
    assert.equal((await loadRepository(path)).isDirty, true)
    await assert.rejects(act(repo, { kind: 'checkout', hash }), { code: 'DIRTY' })
    await assert.rejects(act(repo, { kind: 'switch', branch: 'other' }), { code: 'DIRTY' })
    await assert.rejects(act(repo, { kind: 'pull', remote: 'local' }), { code: 'DIRTY' })
    assert.equal(await readFile(file, 'utf8'), 'keep')
    assert.equal((await loadRepository(path)).currentBranch, 'main')
  }
})

test('local-only Fetch and fast-forward Pull require confirmation; Push is cancelled before execution', async (t) => {
  const { path, root, git } = await fixture(t)
  await commit(path, git, 'base')
  const peer = join(root, 'peer')
  await git.run(['clone', '--local', '--no-hardlinks', path, peer])
  const tip = await commit(peer, new GitCommandRunner(peer), 'new')
  await git.run(['remote', 'add', 'local', peer])
  const repo = await loadRepository(path)
  assert.deepEqual(repo.remotes, [{ name: 'local' }])
  for (const kind of ['fetch', 'pull', 'push'] as const) {
    assert.equal(await act(repo, { kind, remote: 'local' }, async () => false), false)
  }
  await assert.rejects(act(repo, { kind: 'fetch', remote: '../peer' }), { code: 'INVALID_TARGET' })
  assert.equal((await loadRepository(path)).branches.length, 1)
  await act(repo, { kind: 'fetch', remote: 'local' })
  assert.equal((await loadRepository(path)).branches.find((b) => b.remote)?.targetHash, tip)
  await act(repo, { kind: 'pull', remote: 'local' })
  assert.equal((await loadRepository(path)).headHash, tip)
})

test('stash: empty list, unborn HEAD, clean tree and untracked-only guards precede confirmation', async (t) => {
  const { path, git } = await fixture(t)
  const action = { kind: 'stashPush', message: '', includeUntracked: false } as const
  const unexpected = async (): Promise<boolean> => assert.fail('unexpected confirmation')
  const unborn = await loadRepository(path)
  assert.deepEqual(unborn.stashes, [])
  await assert.rejects(act(unborn, action, unexpected), { message: /首次提交/ })
  await commit(path, git, 'first')
  const clean = await loadRepository(path)
  await assert.rejects(act(clean, { ...action, includeUntracked: true }, unexpected), { message: /没有可 Stash/ })
  await writeFile(join(path, 'only'), 'keep')
  const repo = await loadRepository(path)
  await assert.rejects(act(repo, action, unexpected), { message: /勾选/ })
  for (const input of [{ includeUntracked: 'yes' }, { message: null }, { message: 'bad\0text' }, { message: 'a\nb' }]) {
    await assert.rejects(act(repo, { ...action, includeUntracked: true, ...input } as RepositoryAction, unexpected), {
      code: 'INVALID_TARGET'
    })
  }
  assert.equal(await readFile(join(path, 'only'), 'utf8'), 'keep')
  assert.equal(await git.run(['stash', 'list']), '')
})

test('stash: intent-to-add blocks confirmation, even alongside other changes, until staged', async (t) => {
  const { path, git } = await fixture(t)
  const head = await commit(path, git, 'base')
  const tracked = join(path, '子目录/[a] b.txt')
  await writeFile(tracked, 'earlier\n')
  await git.run(['stash', 'push'])
  const original = (await loadRepository(path)).stashes
  const name = '待添加 [a].txt'
  await writeFile(join(path, name), 'pending\n')
  await git.run(['add', '-N', '--', name])
  const index = await git.run(['ls-files', '--stage', '-z'])
  const action = { kind: 'stashPush', message: '', includeUntracked: true } as const
  for (const mixed of [false, true]) {
    if (mixed) {
      await writeFile(tracked, 'changed\n')
      await writeFile(join(path, 'extra'), 'extra\n')
    }
    const repo = await loadRepository(path)
    assert.ok(repo.workspace.modified.some((item) => item.status === 'A' && item.path === name))
    await assert.rejects(act(repo, { ...action, includeUntracked: mixed }, async () => assert.fail('unexpected confirmation')), {
      code: 'INVALID_TARGET', message: /待添加.*暂存/
    })
    assert.equal(await git.run(['ls-files', '--stage', '-z']), index)
    assert.equal(await readFile(join(path, name), 'utf8'), 'pending\n')
    assert.equal(await readFile(tracked, 'utf8'), mixed ? 'changed\n' : 'base\n')
    const after = await loadRepository(path)
    assert.equal(after.headHash, head)
    assert.deepEqual(after.stashes, original)
    assert.deepEqual(after.workspace, repo.workspace)
  }
  await act(await loadRepository(path), { kind: 'stage', group: 'modified', path: name })
  assert.equal(await act(await loadRepository(path), action), true)
  assert.equal(await git.run(['show', `stash@{0}^2:${name}`]), 'pending\n')
  assert.equal(await git.run(['show', 'stash@{0}^3:extra']), 'extra\n')
  assert.equal((await loadRepository(path)).stashes[1].hash, original[0].hash)
})

test('stash: intent-to-add rename is blocked but a staged rename is saved', async (t) => {
  const { path, git } = await fixture(t)
  await commit(path, git, 'base')
  await rename(join(path, '子目录/[a] b.txt'), join(path, 'moved'))
  await git.run(['add', '-N', '--', 'moved'])
  const repo = await loadRepository(path)
  assert.equal(repo.workspace.modified[0].status, 'R')
  const action = { kind: 'stashPush', message: '', includeUntracked: false } as const
  await assert.rejects(act(repo, action, async () => assert.fail('unexpected confirmation')), {
    code: 'INVALID_TARGET', message: /待添加.*暂存/
  })
  await act(repo, { kind: 'stage', group: 'modified', path: 'moved' })
  const staged = await loadRepository(path)
  assert.equal(staged.workspace.staged[0].status, 'R')
  assert.equal(await act(staged, action), true)
  assert.equal(await git.run(['show', 'stash@{0}:moved']), 'base\n')
})

test('stash: protect replacements at staged deletion and rename sources, even with -u', async (t) => {
  for (const renameSource of [false, true]) {
    const { path, git } = await fixture(t)
    const head = await commit(path, git, 'base')
    const source = '子目录/[a] b.txt'
    await writeFile(join(path, source), 'earlier\n')
    await git.run(['stash', 'push'])
    const original = (await loadRepository(path)).stashes
    await git.run(renameSource ? ['mv', '--', source, 'moved'] : ['rm', '--cached', '--', source])
    await writeFile(join(path, source), 'replacement\n')
    const index = await git.run(['ls-files', '--stage', '-z'])
    const repo = await loadRepository(path)
    assert.equal(repo.workspace.staged[0].status, renameSource ? 'R' : 'D')
    assert.equal(repo.workspace.untracked[0].path, source)
    for (const includeUntracked of [false, true]) {
      const action = { kind: 'stashPush', message: 'keep', includeUntracked } as const
      await assert.rejects(act(repo, action, async () => assert.fail('unexpected confirmation')), {
        code: 'INVALID_TARGET', message: /原路径.*Stash/
      })
    }
    assert.equal(await readFile(join(path, source), 'utf8'), 'replacement\n')
    assert.equal(await git.run(['ls-files', '--stage', '-z']), index)
    const after = await loadRepository(path)
    assert.equal(after.headHash, head)
    assert.deepEqual(after.stashes, original)
    assert.deepEqual(after.workspace, repo.workspace)
  }
})

test('stash: protect ignored replacements on refresh and recheck after confirmation', async (t) => {
  const { path, git } = await fixture(t)
  await commit(path, git, 'base')
  const source = '子目录/[a] b.txt'
  await writeFile(join(path, '.git', 'info', 'exclude'), '子目录/*.txt\n')
  await git.run(['mv', '--', source, 'moved'])
  await writeFile(join(path, '子目录/other'), 'unrelated')
  const repo = await loadRepository(path)
  const action = { kind: 'stashPush', message: '', includeUntracked: false } as const
  const index = await git.run(['ls-files', '--stage', '-z'])
  assert.equal(await act(repo, action, async () => false), false)
  await assert.rejects(act(repo, action, async () => {
    await writeFile(join(path, source), 'ignored replacement', { flag: 'wx' })
    return true
  }), { code: 'STALE', message: /原路径/ })
  const ignored = await loadRepository(path)
  assert.deepEqual(ignored.workspace, repo.workspace)
  await assert.rejects(act(ignored, { ...action, includeUntracked: true }, async () => assert.fail('unexpected confirmation')), {
    code: 'INVALID_TARGET', message: /原路径/
  })
  assert.equal(await readFile(join(path, source), 'utf8'), 'ignored replacement')
  assert.equal(await git.run(['ls-files', '--stage', '-z']), index)
  assert.deepEqual(ignored.stashes, [])
  await rename(join(path, source), join(path, '子目录/elsewhere.txt'))
  assert.equal(await act(await loadRepository(path), action), true)
  assert.equal(await readFile(join(path, '子目录/other'), 'utf8'), 'unrelated')
  assert.equal(await readFile(join(path, '子目录/elsewhere.txt'), 'utf8'), 'ignored replacement')
  await git.run(['rm', '--', source])
  assert.equal(await act(await loadRepository(path), action), true)
  assert.equal((await loadRepository(path)).stashes.length, 2)
})

test('stash: save both index and worktree, preserve literal message, opt in to untracked, newest first', async (t) => {
  const { path, git } = await fixture(t)
  const head = await commit(path, git, 'first')
  const file = '子目录/[a] b.txt'
  await writeFile(join(path, file), 'index\n')
  await git.run(['add', '--', file])
  await writeFile(join(path, file), 'worktree\n')
  await writeFile(join(path, '未跟踪 [x]'), 'extra')
  await writeFile(join(path, '.git', 'info', 'exclude'), 'ignored\n')
  await writeFile(join(path, 'ignored'), 'keep')
  const repo = await loadRepository(path)
  const message = '--all 中文: A & "B"'
  const action = { kind: 'stashPush', message, includeUntracked: false } as const
  assert.equal(await executeAction(repo, action, new AbortController().signal, async (title, detail) => {
    assert.equal(title, 'Stash 当前改动')
    assert.match(detail, /不含未跟踪/)
    assert.ok(detail.includes(message))
    return false
  }), false)
  assert.equal(await git.run(['stash', 'list']), '')
  assert.equal(await git.run(['show', `:${file}`]), 'index\n')
  assert.equal(await readFile(join(path, file), 'utf8'), 'worktree\n')
  assert.equal(await act(repo, action), true)
  const first = await loadRepository(path)
  assert.equal(first.headHash, head)
  assert.equal(first.stashes.length, 1)
  assert.equal(first.stashes[0].ref, 'stash@{0}')
  assert.equal(first.stashes[0].message, `On main: ${message}`)
  assert.ok(Number.isFinite(Date.parse(first.stashes[0].dateIso)))
  assert.equal(await git.run(['show', `stash@{0}^2:${file}`]), 'index\n')
  assert.equal(await git.run(['show', `stash@{0}:${file}`]), 'worktree\n')
  assert.deepEqual(first.workspace, { staged: [], modified: [], untracked: [{ path: '未跟踪 [x]', status: '?' }] })
  assert.equal(await readFile(join(path, '未跟踪 [x]'), 'utf8'), 'extra')
  assert.equal(await act(first, { ...action, message: '  ', includeUntracked: true }), true)
  const after = await loadRepository(path)
  assert.deepEqual(after.workspace, { staged: [], modified: [], untracked: [] })
  assert.equal(after.isDirty, false)
  assert.equal(after.headHash, head)
  assert.deepEqual(after.stashes.map((item) => item.ref), ['stash@{0}', 'stash@{1}'])
  assert.equal(after.stashes[1].hash, first.stashes[0].hash)
  assert.match(after.stashes[0].message, /WIP on main/)
  assert.equal(await git.run(['show', 'stash@{0}^3:未跟踪 [x]']), 'extra')
  assert.equal(await readFile(join(path, 'ignored'), 'utf8'), 'keep')
})

test('stash: recheck file groups and staged objects after confirmation without writing on stale state', async (t) => {
  const { path, git } = await fixture(t)
  await commit(path, git, 'base')
  const action = { kind: 'stashPush', message: 'stale', includeUntracked: true } as const
  await writeFile(join(path, 'one'), 'one')
  await git.run(['add', '--', 'one'])
  const repo = await loadRepository(path)
  await assert.rejects(act(repo, action, async () => {
    await writeFile(join(path, 'one'), 'replacement')
    await git.run(['add', '--', 'one'])
    return true
  }), { code: 'STALE' })
  await assert.rejects(act(await loadRepository(path), action, async () => {
    await writeFile(join(path, 'new'), 'keep')
    return true
  }), { code: 'STALE' })
  assert.equal(await git.run(['stash', 'list']), '')
  assert.equal(await git.run(['show', ':one']), 'replacement')
  assert.equal(await readFile(join(path, 'new'), 'utf8'), 'keep')
})

test('stash entries: confirm exact targets, pop an older stash and drop without applying', async (t) => {
  const { path, git } = await fixture(t)
  const head = await commit(path, git, 'base')
  const file = join(path, '子目录/[a] b.txt')
  for (const message of ['较早', '最新']) {
    await writeFile(file, `${message}\n`)
    await act(await loadRepository(path), { kind: 'stashPush', message, includeUntracked: false })
  }
  const repo = await loadRepository(path)
  const [latest, older] = repo.stashes
  const pop = { kind: 'stashPop', ref: older.ref, hash: older.hash } as const
  const drop = { kind: 'stashDrop', ref: latest.ref, hash: latest.hash } as const
  for (const action of [pop, drop]) {
    const result = await executeAction(repo, action, new AbortController().signal, async (title, detail) => {
      assert.equal(title, action === pop ? 'Pop Stash' : 'Drop Stash')
      assert.ok(detail.includes(action.ref) && detail.includes(action.hash.slice(0, 12)))
      assert.match(detail, action === pop ? /应用到当前工作区/ : /无法恢复/)
      return false
    })
    assert.equal(result, false)
  }
  assert.deepEqual((await loadRepository(path)).stashes, repo.stashes)
  assert.equal(await readFile(file, 'utf8'), 'base\n')
  assert.equal(await act(repo, pop), true)
  const popped = await loadRepository(path)
  assert.deepEqual(popped.stashes, [latest])
  assert.equal(await readFile(file, 'utf8'), '较早\n')
  assert.equal(await act(popped, drop), true)
  const after = await loadRepository(path)
  assert.deepEqual(after.stashes, [])
  assert.equal(after.headHash, head)
  assert.deepEqual(after.workspace, popped.workspace)
  assert.equal(await readFile(file, 'utf8'), '较早\n')
})

test('stash entries: reject forged targets and list renumbering during confirmation', async (t) => {
  const { path, git } = await fixture(t)
  await commit(path, git, 'base')
  const push = async (message: string): Promise<boolean> => {
    await writeFile(join(path, '子目录/[a] b.txt'), message)
    return act(await loadRepository(path), { kind: 'stashPush', message, includeUntracked: false })
  }
  await push('original')
  for (const kind of ['stashPop', 'stashDrop'] as const) {
    const repo = await loadRepository(path)
    const { ref, hash } = repo.stashes[0]
    const unexpected = async (): Promise<boolean> => assert.fail('unexpected confirmation')
    for (const target of [{ ref: '--all', hash }, { ref: 'HEAD', hash }, { ref, hash: repo.headHash! }]) {
      await assert.rejects(act(repo, { kind, ...target }, unexpected), { code: 'INVALID_TARGET' })
    }
    await assert.rejects(act(repo, { kind, ref, hash }, () => push(kind)), { code: 'STALE', message: /列表已改变/ })
    const after = await loadRepository(path)
    assert.equal(after.stashes.length, repo.stashes.length + 1)
    assert.equal(after.stashes[1].hash, hash)
    assert.equal(after.isDirty, false)
  }
})

test('stash pop: recheck worktree and keep conflicting changes and stash for manual resolution', async (t) => {
  const { path, git } = await fixture(t)
  await commit(path, git, 'base')
  await writeFile(join(path, '子目录/[a] b.txt'), 'stashed\n')
  await act(await loadRepository(path), { kind: 'stashPush', message: 'conflict', includeUntracked: false })
  const head = await commit(path, git, 'current')
  const repo = await loadRepository(path)
  const { ref, hash } = repo.stashes[0]
  const action = { kind: 'stashPop', ref, hash } as const
  await assert.rejects(act(repo, action, async () => {
    await writeFile(join(path, 'other'), 'untouched')
    return true
  }), { code: 'STALE', message: /工作区/ })
  await assert.rejects(act(await loadRepository(path), action), { code: 'WRITE_FAILED', message: /冲突请手动解决/ })
  const after = await loadRepository(path)
  assert.equal(after.headHash, head)
  assert.deepEqual(after.stashes, repo.stashes)
  assert.equal(after.workspace.modified[0].status, 'U')
  assert.equal(await readFile(join(path, 'other'), 'utf8'), 'untouched')
  await assert.rejects(act(after, action), { code: 'INVALID_TARGET', message: /已有冲突/ })
})

test('stash pop: do not reuse a recorded resolution even with rerere autoupdate', async (t) => {
  const { path, git } = await fixture(t)
  const name = '子目录/[a] b.txt'
  const file = join(path, name)
  await git.run(['config', '--local', 'rerere.enabled', 'true'])
  await git.run(['config', '--local', 'rerere.autoupdate', 'true'])
  await commit(path, git, 'base')
  await writeFile(file, 'stashed\n')
  await git.run(['stash', 'push'])
  const head = await commit(path, git, 'current')

  // 在临时仓库用同一个冲突教会 Git 一份旧解法，然后复原该测试文件。
  await assert.rejects(git.run(['stash', 'apply']), { code: 'READ_FAILED' })
  assert.match(await readFile(file, 'utf8'), /<<<<<<< /)
  await git.run(['rerere'])
  await writeFile(file, 'remembered\n')
  await git.run(['rerere'])
  await git.run(['restore', '--source=HEAD', '--staged', '--worktree', '--', name])
  const repo = await loadRepository(path)
  assert.equal(repo.isDirty, false)
  const { ref, hash } = repo.stashes[0]
  await assert.rejects(act(repo, { kind: 'stashPop', ref, hash }), { code: 'WRITE_FAILED', message: /手动解决/ })

  const after = await loadRepository(path)
  assert.equal(after.headHash, head)
  assert.deepEqual(after.stashes, repo.stashes)
  assert.deepEqual(after.workspace.staged, [])
  assert.deepEqual(after.workspace.modified, [{ status: 'U', path: name }])
  assert.match(await readFile(file, 'utf8'), /<<<<<<< /)
  assert.equal(await git.run(['show', `:2:${name}`]), 'current\n')
  assert.equal(await git.run(['show', `:3:${name}`]), 'stashed\n')
  assert.equal((await git.run(['config', '--local', 'rerere.enabled'])).trim(), 'true')
  assert.equal((await git.run(['config', '--local', 'rerere.autoupdate'])).trim(), 'true')
})

test('cherry-pick: exact loaded target, cancellation, confirmed single commit on the current branch', async (t) => {
  const { path, git } = await fixture(t)
  await commit(path, git, 'base')
  await git.run(['switch', '-c', 'topic'])
  const hash = await commit(path, git, 'topic change')
  await git.run(['switch', 'main'])
  await writeFile(join(path, 'local'), 'preserve')
  await git.run(['add', '--', 'local'])
  await git.run(['commit', '-m', 'local change'])
  const repo = await loadRepository(path)
  const action = { kind: 'cherryPick', hash } as const
  const unexpected = async (): Promise<boolean> => assert.fail('unexpected confirmation')
  for (const target of ['HEAD~1', '--abort', 'f'.repeat(40), repo.headHash!]) {
    await assert.rejects(act(repo, { ...action, hash: target }, unexpected), { code: 'INVALID_TARGET' })
  }
  await assert.rejects(act(repo, { ...action, mainline: 1 }, unexpected), { code: 'INVALID_TARGET' })
  const cancelled = await executeAction(repo, action, new AbortController().signal, async (title, detail) => {
    assert.equal(title, 'Cherry-pick 到当前分支')
    assert.ok(detail.includes(hash.slice(0, 12)) && detail.includes('main') && detail.includes('topic change'))
    return false
  })
  assert.equal(cancelled, false)
  assert.equal((await loadRepository(path)).headHash, repo.headHash)
  assert.equal(await act(repo, action), true)
  const after = await loadRepository(path)
  assert.equal(after.currentBranch, 'main')
  assert.equal(after.commitCount, repo.commitCount + 1)
  assert.equal(after.isDirty, false)
  assert.deepEqual(after.commits.find((item) => item.hash === after.headHash)?.parentHashes, [repo.headHash])
  assert.equal(await git.run(['show', 'HEAD:子目录/[a] b.txt']), 'topic change\n')
  assert.equal(await git.run(['show', 'HEAD:local']), 'preserve')
  assert.equal((await git.run(['rev-parse', 'topic'])).trim(), hash)
})

test('cherry-pick: reject detached HEAD, branch changes and dirty snapshots before or after confirmation', async (t) => {
  const { path, git } = await fixture(t)
  const base = await commit(path, git, 'base')
  await git.run(['switch', '-c', 'topic'])
  const hash = await commit(path, git, 'topic')
  const action = { kind: 'cherryPick', hash } as const
  const unexpected = async (): Promise<boolean> => assert.fail('unexpected confirmation')
  await git.run(['switch', '--detach', base])
  await assert.rejects(act(await loadRepository(path), action, unexpected), { message: /游离 HEAD/ })
  await git.run(['switch', 'main'])
  await assert.rejects(act(await loadRepository(path), action, async () => {
    await git.run(['switch', '-c', 'other'])
    return true
  }), { code: 'STALE' })
  await assert.rejects(act(await loadRepository(path), action, async () => {
    await writeFile(join(path, 'untracked'), 'keep')
    return true
  }), { code: 'DIRTY' })
  await assert.rejects(act(await loadRepository(path), action, unexpected), { code: 'DIRTY' })
  await git.run(['add', '--', 'untracked'])
  await assert.rejects(act(await loadRepository(path), action, unexpected), { code: 'DIRTY' })
  assert.equal(await git.run(['show', ':untracked']), 'keep')
  assert.equal((await loadRepository(path)).headHash, base)
})

test('sequencer: an empty pick blocks both actions before and after confirmation in its own worktree', async (t) => {
  const { root, path, git } = await fixture(t)
  await commit(path, git, 'base')
  const head = await commit(path, git, 'main change')
  const linked = join(root, 'other worktree')
  await git.run(['worktree', 'add', '-b', 'other', linked, head])
  const other = new GitCommandRunner(linked)
  const target = await commit(path, git, 'next change')
  const actions = [{ kind: 'cherryPick', hash: target }, { kind: 'revert', hash: head }] as const
  const clean = await loadRepository(linked)
  const index = await other.run(['ls-files', '--stage', '-z'])
  for (const action of actions) {
    await assert.rejects(act(clean, action, async () => {
      await assert.rejects(other.run(['cherry-pick', '--no-edit', head]), { code: 'READ_FAILED' })
      return true
    }), { code: 'STALE', message: /尚未结束/ })
    const pending = await loadRepository(linked)
    assert.equal(pending.isDirty, false)
    for (const next of actions) {
      await assert.rejects(act(pending, next, async () => assert.fail('unexpected confirmation')), {
        code: 'INVALID_TARGET', message: /尚未结束.*刷新/
      })
    }
    assert.equal((await other.run(['rev-parse', '--verify', 'CHERRY_PICK_HEAD'])).trim(), head)
    assert.equal((await other.run(['rev-parse', 'HEAD'])).trim(), head)
    assert.equal(await other.run(['ls-files', '--stage', '-z']), index)
    assert.equal(await act(await loadRepository(path), { kind: 'revert', hash: target }, async () => false), false)
    await other.run(['cherry-pick', '--quit'])
  }
  assert.equal(await act(await loadRepository(linked), actions[0]), true)
  assert.equal(await other.run(['show', 'HEAD:子目录/[a] b.txt']), 'next change\n')
})

test('sequencer: resolving a revert to the current tree does not finish the pending revert', async (t) => {
  const { path, git } = await fixture(t)
  await commit(path, git, 'base')
  const target = await commit(path, git, 'target')
  const head = await commit(path, git, 'later')
  const file = '子目录/[a] b.txt'
  await assert.rejects(git.run(['revert', '--no-edit', target]), { code: 'READ_FAILED' })
  await git.run(['restore', '--source=HEAD', '--staged', '--worktree', '--', file])
  const pending = await loadRepository(path)
  assert.equal(pending.isDirty, false)
  assert.equal((await git.run(['rev-parse', '--verify', 'REVERT_HEAD'])).trim(), target)
  const index = await git.run(['ls-files', '--stage', '-z'])
  for (const kind of ['cherryPick', 'revert'] as const) {
    await assert.rejects(act(pending, { kind, hash: target }, async () => assert.fail('unexpected confirmation')), {
      code: 'INVALID_TARGET', message: /尚未结束/
    })
  }
  assert.equal((await git.run(['rev-parse', '--verify', 'REVERT_HEAD'])).trim(), target)
  assert.equal((await git.run(['rev-parse', 'HEAD'])).trim(), head)
  assert.equal(await git.run(['ls-files', '--stage', '-z']), index)
  await git.run(['revert', '--quit'])
  assert.equal(await act(await loadRepository(path), { kind: 'revert', hash: head }), true)
})

test('cherry-pick: conflict leaves HEAD, unmerged stages and CHERRY_PICK_HEAD intact', async (t) => {
  const { path, git } = await fixture(t)
  await commit(path, git, 'base')
  await git.run(['switch', '-c', 'topic'])
  const hash = await commit(path, git, 'theirs')
  await git.run(['switch', 'main'])
  const head = await commit(path, git, 'ours')
  await assert.rejects(act(await loadRepository(path), { kind: 'cherryPick', hash }), {
    code: 'WRITE_FAILED', message: /Cherry-pick 失败.*冲突/
  })
  const after = await loadRepository(path)
  assert.equal(after.headHash, head)
  assert.equal(after.workspace.modified[0].status, 'U')
  assert.equal((await git.run(['rev-parse', '--verify', 'CHERRY_PICK_HEAD'])).trim(), hash)
  assert.equal(await git.run(['show', ':2:子目录/[a] b.txt']), 'ours\n')
  assert.equal(await git.run(['show', ':3:子目录/[a] b.txt']), 'theirs\n')
})

test('cherry-pick: a merge requires an explicit valid parent and only applies the chosen delta', async (t) => {
  const { path, git } = await fixture(t)
  await commit(path, git, 'base')
  await git.run(['branch', 'destination'])
  await git.run(['switch', '-c', 'topic'])
  await commit(path, git, 'topic')
  await git.run(['switch', 'main'])
  await writeFile(join(path, 'main-only'), 'main')
  await git.run(['add', '--', 'main-only'])
  await git.run(['commit', '-m', 'main'])
  await git.run(['merge', '--no-ff', '-m', 'merge', 'topic'])
  const hash = (await git.run(['rev-parse', 'HEAD'])).trim()
  await git.run(['switch', 'destination'])
  const repo = await loadRepository(path)
  const action = { kind: 'cherryPick', hash } as const
  for (const mainline of [undefined, 0, 1.5, 3]) {
    await assert.rejects(act(repo, { ...action, mainline }, async () => assert.fail('unexpected confirmation')), {
      code: 'INVALID_TARGET', message: /主线父提交/
    })
  }
  await act(repo, { ...action, mainline: 2 })
  assert.equal(await git.run(['show', 'HEAD:main-only']), 'main')
  assert.equal(await git.run(['show', 'HEAD:子目录/[a] b.txt']), 'base\n')
})

test('revert: cancelling is inert; confirming undoes only the selected change without rewriting history', async (t) => {
  const { path, git } = await fixture(t)
  await commit(path, git, 'base')
  const hash = await commit(path, git, 'undo this')
  await writeFile(join(path, 'later'), 'keep')
  await git.run(['add', '--', 'later'])
  await git.run(['commit', '-m', 'later change'])
  const repo = await loadRepository(path)
  const action = { kind: 'revert', hash } as const
  const cancelled = await executeAction(repo, action, new AbortController().signal, async (title, detail) => {
    assert.equal(title, 'Revert 此提交')
    assert.ok(detail.includes('main') && detail.includes(hash.slice(0, 12)) && detail.includes('undo this'))
    assert.match(detail, /新提交.*不改写历史/)
    return false
  })
  assert.equal(cancelled, false)
  assert.equal((await loadRepository(path)).headHash, repo.headHash)
  assert.equal(await act(repo, action), true)
  const after = await loadRepository(path)
  assert.equal(after.currentBranch, 'main')
  assert.equal(after.commitCount, repo.commitCount + 1)
  assert.equal(after.isDirty, false)
  assert.deepEqual(after.commits.find((item) => item.hash === after.headHash)?.parentHashes, [repo.headHash])
  assert.equal((await git.run(['rev-parse', 'HEAD~2'])).trim(), hash)
  assert.equal(await git.run(['show', 'HEAD:子目录/[a] b.txt']), 'base\n')
  assert.equal(await git.run(['show', 'HEAD:later']), 'keep')
})

test('revert: reject root, merge, invalid or unloaded targets and detached HEAD before confirmation', async (t) => {
  const { path, git } = await fixture(t)
  const root = await commit(path, git, 'base')
  await git.run(['switch', '-c', 'topic'])
  const single = await commit(path, git, 'topic')
  await git.run(['switch', 'main'])
  await git.run(['merge', '--no-ff', '-m', 'merge', 'topic'])
  const repo = await loadRepository(path)
  const unexpected = async (): Promise<boolean> => assert.fail('unexpected confirmation')
  for (const hash of [root, repo.headHash!]) {
    await assert.rejects(act(repo, { kind: 'revert', hash }, unexpected), {
      code: 'INVALID_TARGET', message: /仅支持单父提交/
    })
  }
  for (const hash of ['--abort', 'HEAD^', single.slice(0, 12), 'f'.repeat(40)]) {
    await assert.rejects(act(repo, { kind: 'revert', hash }, unexpected), { code: 'INVALID_TARGET' })
  }
  await git.run(['switch', '--detach', single])
  await assert.rejects(act(await loadRepository(path), { kind: 'revert', hash: single }, unexpected), {
    code: 'INVALID_TARGET', message: /游离 HEAD/
  })
})

test('revert: recheck branch, HEAD and dirty worktree after confirmation; block dirty snapshots', async (t) => {
  const { path, git } = await fixture(t)
  await commit(path, git, 'base')
  const hash = await commit(path, git, 'target')
  const action = { kind: 'revert', hash } as const
  await assert.rejects(act(await loadRepository(path), action, async () => {
    await git.run(['switch', '-c', 'other'])
    return true
  }), { code: 'STALE' })
  await assert.rejects(act(await loadRepository(path), action, async () => {
    await git.run(['commit', '--allow-empty', '-m', 'external change'])
    return true
  }), { code: 'STALE' })
  const repo = await loadRepository(path)
  await assert.rejects(act(repo, action, async () => {
    await writeFile(join(path, 'untracked'), 'keep')
    return true
  }), { code: 'DIRTY', message: /未提交改动/ })
  const unexpected = async (): Promise<boolean> => assert.fail('unexpected confirmation')
  await assert.rejects(act(await loadRepository(path), action, unexpected), { code: 'DIRTY' })
  await git.run(['add', '--', 'untracked'])
  await assert.rejects(act(await loadRepository(path), action, unexpected), { code: 'DIRTY' })
  assert.equal(await git.run(['show', ':untracked']), 'keep')
  assert.equal((await loadRepository(path)).headHash, repo.headHash)
})

test('revert: stop on conflict and preserve REVERT_HEAD, unmerged index and working files', async (t) => {
  const { path, git } = await fixture(t)
  await commit(path, git, 'base')
  const hash = await commit(path, git, 'target')
  const head = await commit(path, git, 'later')
  await git.run(['config', '--local', 'rerere.enabled', 'true'])
  await assert.rejects(act(await loadRepository(path), { kind: 'revert', hash }), {
    code: 'WRITE_FAILED', message: /Revert 失败.*冲突/
  })
  const after = await loadRepository(path)
  assert.equal(after.headHash, head)
  assert.equal(after.workspace.modified[0].status, 'U')
  assert.equal((await git.run(['rev-parse', '--verify', 'REVERT_HEAD'])).trim(), hash)
  assert.equal(await git.run(['show', ':2:子目录/[a] b.txt']), 'later\n')
  assert.equal(await git.run(['show', ':3:子目录/[a] b.txt']), 'base\n')
  assert.match(await readFile(join(path, '子目录/[a] b.txt'), 'utf8'), /<<<<<<< HEAD/)
  assert.equal((await git.run(['config', '--local', 'rerere.enabled'])).trim(), 'true')
})
