import { readFile, rename, writeFile } from 'node:fs/promises'
import { basename, isAbsolute, join, normalize } from 'node:path'
import type { RecentRepository } from '../shared/repository-types'

function key(path: string): string {
  return process.platform === 'win32' ? normalize(path).toLowerCase() : normalize(path)
}

function entry(path: string, openedAt: number | null): RecentRepository {
  return { path, name: basename(path) || path, openedAt }
}

export class RecentRepositories {
  private readonly file: string
  private queue = Promise.resolve()

  constructor(userData: string) {
    this.file = join(userData, 'recent-repositories.json')
  }

  private async read(): Promise<RecentRepository[]> {
    try {
      const rows: unknown = JSON.parse(await readFile(this.file, 'utf8'))
      if (!Array.isArray(rows)) return []
      return rows
        .filter((row) => typeof row?.path === 'string' && isAbsolute(row.path))
        .slice(0, 20)
        .map((row) => entry(row.path, Number.isFinite(row.openedAt) ? row.openedAt : null))
    } catch (error) {
      if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
  }

  private update(change: (rows: RecentRepository[]) => RecentRepository[]): Promise<RecentRepository[]> {
    const result = this.queue.then(async () => {
      const before = await this.read()
      const rows = change(before)
      if (rows !== before) {
        await writeFile(this.file + '.tmp', JSON.stringify(rows), { mode: 0o600 })
        await rename(this.file + '.tmp', this.file)
      }
      return rows
    })
    this.queue = result.then(
      () => undefined,
      () => undefined
    )
    return result
  }

  list(legacy?: unknown): Promise<RecentRepository[]> {
    // 迁移旧路径不访问仓库，也不虚构上次打开时间。
    return this.update((rows) =>
      typeof legacy === 'string' && isAbsolute(legacy) && !rows.some((row) => key(row.path) === key(legacy))
        ? [...rows, entry(legacy, null)].slice(0, 20)
        : rows
    )
  }

  remember(path: string): Promise<RecentRepository[]> {
    return this.update((rows) =>
      [entry(path, Date.now()), ...rows.filter((row) => key(row.path) !== key(path))].slice(0, 20)
    )
  }

  remove(path: string): Promise<RecentRepository[]> {
    return this.update((rows) => rows.filter((row) => key(row.path) !== key(path)))
  }
}
