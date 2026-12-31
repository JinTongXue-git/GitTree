import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import electron from 'electron'
import { GitCommandRunner } from '../src/main/git-client'
import { RecentRepositories } from '../src/main/recent-repositories'

// 仅对刚创建的本地仓库测试。Electron 进程不继承开发服务器或默认用户数据目录。
async function smoke(): Promise<void> {
  const parent = await realpath(resolve('out/tests'))
  const root = await mkdtemp(join(parent, 'smoke-'))
  try {
    const profile = join(root, 'profile')
    const path = join(root, '仓库 A')
    const peer = join(root, 'peer')
    await mkdir(profile)
    await mkdir(path)
    delete process.env.ELECTRON_RUN_AS_NODE
    delete process.env.ELECTRON_RENDERER_URL
    Object.assign(process.env, {
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: join(root, 'empty-config'),
      GIT_ALLOW_PROTOCOL: 'file',
      GIT_AUTHOR_NAME: 'Fixture',
      GIT_COMMITTER_NAME: 'Fixture',
      GIT_AUTHOR_EMAIL: 'test@example.invalid',
      GIT_COMMITTER_EMAIL: 'test@example.invalid',
      TEMP: root,
      TMP: root,
      TMPDIR: root
    })
    const git = new GitCommandRunner(path)
    await git.run(['init', '-b', 'main'])
    await mkdir(join(path, 'src'))
    for (const text of ['first', 'second']) {
      await writeFile(join(path, 'src', 'test.txt'), text + '\n')
      await writeFile(join(path, 'notes.txt'), 'notes ' + text + '\n')
      await git.run(['add', '--', 'src', 'notes.txt'])
      await git.run(['commit', '-m', text])
    }
    await git.run(['clone', '--local', '--no-hardlinks', path, peer])
    await git.run(['remote', 'add', 'local', peer])
    const recent = new RecentRepositories(profile)
    await recent.remember(peer)
    await recent.remember(path)
    const code = await new Promise<number | null>((done, reject) => {
      const test = spawn(
        electron as unknown as string,
        [
          join(__dirname, 'smoke-electron.js'),
          `--user-data-dir=${profile}`,
          '--disable-background-networking'
        ],
        {
          cwd: process.cwd(),
          stdio: 'inherit',
          windowsHide: true,
          timeout: 45_000
        }
      )
      test.once('error', reject)
      test.once('close', done)
    })
    assert.equal(code, 0)
    assert.equal((await recent.list()).length, 1)
    assert.equal((await git.run(['branch', '--show-current'])).trim(), 'main')
    assert.equal(await git.run(['diff', '--name-only', '-z', 'HEAD^', 'HEAD']), 'binary.bin\0notes.txt\0untracked.txt\0')
    assert.equal((await git.run(['log', '-1', '--format=%B'])).trim(), '工作区提交\n\n多行正文')
    assert.equal(await git.run(['diff', '--cached', '--name-only', '-z']), '')
    assert.equal(await git.run(['show', ':notes.txt']), 'working\n')
    assert.equal(await git.run(['diff', '--name-only', '-z']), '')
    for (const ref of ['refs/heads/test-branch', 'refs/tags/test-tag', 'refs/remotes/local/main']) {
      await git.run(['show-ref', '--verify', '--quiet', ref])
    }
    console.log(
      'PASS: Electron split picker, history, zoom, graph, diff, branch, tag, checkout, local Fetch, switch, dirty guards, staging, commit, search, Stash, Cherry-pick, Revert and paging'
    )
  } finally {
    assert.equal(dirname(await realpath(root)), parent)
    assert.match(basename(root), /^smoke-[a-zA-Z0-9]{6}$/)
    await rm(root, { recursive: true, force: true, maxRetries: 5 })
  }
}

void smoke().catch(() => {
  console.error('Electron smoke failed')
  process.exitCode = 1
})
