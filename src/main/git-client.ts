import { execFile } from 'node:child_process'
import type { RepositoryError } from '../shared/repository-types'

export class GitFailure extends Error {
  readonly code: RepositoryError['code']

  constructor(code: RepositoryError['code'], message: string) {
    super(message)
    this.code = code
  }
}

export function safeError(error: unknown): RepositoryError {
  return error instanceof GitFailure
    ? { code: error.code, message: error.message }
    : { code: 'READ_FAILED', message: '无法解析仓库数据，请检查 Git 版本和仓库状态。' }
}

interface Options {
  timeoutMs?: number
  maxBuffer?: number
  failure?: GitFailure
  allowDiffExitCode?: boolean
  input?: string
}

function gitEnvironment(): NodeJS.ProcessEnv {
  const env = { ...process.env }
  // 从其他仓库的终端或 hook 启动也必须使用用户所选的工作树与索引。
  for (const key of Object.keys(env)) {
    if (
      /^(GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|CURL_VERBOSE|TRACE.*)|GCM_TRACE.*)$/i.test(
        key
      )
    ) {
      delete env[key]
    }
  }
  return { ...env, GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1', GIT_OPTIONAL_LOCKS: '0' }
}

export class GitCommandRunner {
  private readonly cwd: string
  private readonly signal?: AbortSignal

  constructor(cwd: string, signal?: AbortSignal) {
    this.cwd = cwd
    this.signal = signal
  }

  run(args: string[], options: Options = {}): Promise<string> {
    const signal = this.signal
    const cancelled = new GitFailure('CANCELLED', '已中止 Git 命令。如有写入，请刷新核对结果。')
    if (signal?.aborted) return Promise.reject(cancelled)
    return new Promise((resolve, reject) => {
      let inputFailed = false
      // 不拼命令行，不向 IPC 转发命令、原始错误或 stderr（可能包含远端地址）。
      const child = execFile(
        'git',
        ['--no-pager', '--literal-pathspecs', ...args],
        {
          cwd: this.cwd,
          windowsHide: true,
          encoding: 'utf8',
          shell: false,
          timeout: options.timeoutMs ?? 30_000,
          maxBuffer: options.maxBuffer ?? 32 * 1024 * 1024,
          env: gitEnvironment()
        },
        (error, stdout) => {
          signal?.removeEventListener('abort', abort)
          if (!error && inputFailed) {
            return reject(new GitFailure('STALE', 'Git 未完整接收输入，请刷新核对结果。'))
          }
          if (!error) return resolve(stdout)
          if (signal?.aborted) return reject(cancelled)
          if (error.code === 'ENOENT')
            return reject(new GitFailure('GIT_UNAVAILABLE', '找不到 Git，请确认已安装并加入 PATH。'))
          if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
            return reject(new GitFailure('OUTPUT_LIMIT', 'Git 输出过大，已停止加载。'))
          }
          if (error.killed) return reject(new GitFailure('TIMEOUT', 'Git 执行超时，请刷新核对仓库状态。'))
          // diff --no-index 在存在差异时返回 1；不要把其他命令的非零退出当作成功。
          if (options.allowDiffExitCode && error.code === 1 && stdout) return resolve(stdout)
          reject(options.failure ?? new GitFailure('READ_FAILED', 'Git 读取失败，请检查仓库状态和访问权限。'))
        }
      )
      // 等待 Git 退出才释放操作锁，避免取消与下一次写入并发。
      function abort(): void {
        child.kill()
      }
      signal?.addEventListener('abort', abort, { once: true })
      if (options.input !== undefined) {
        // Git 提前退出时 stdin 可能触发 EPIPE，仍等进程退出才释放锁。
        child.stdin?.on('error', () => {
          inputFailed = true
        })
        child.stdin?.end(options.input)
      }
    })
  }
}
