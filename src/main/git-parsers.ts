import { createHash } from 'node:crypto'
import { CommitEntity } from './entity/CommitEntity'
import type {
  BranchDto,
  ChangedFile,
  CommitDto,
  RemoteDto,
  StashDto,
  TagDto,
  WorkspaceChanges,
  WorkspacePatch
} from '../shared/repository-types'

export const LOG_FORMAT = '--format=%H%x00%P%x00%an%x00%ae%x00%aI%x00%D%x00%s%x00%b'
export const REF_FORMAT = '--format=%(refname)%00%(objectname)%00%(*objectname)%00%(objecttype)'
export const STASH_FORMAT = '--format=%H%x00%cI%x00%gs'
export const STATUS_ARGS = [
  'status',
  '--porcelain=v2',
  '--branch',
  '-z',
  '--untracked-files=all',
  '--renames',
  '--ignore-submodules=none'
]

export function isHash(hash: unknown): hash is string {
  return typeof hash === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(hash)
}

// -z 配合 %x00，消息里的换行、RS 和 US 都不是分隔符。
export function parseLog(output: string, previous: readonly CommitDto[] = []): CommitDto[] {
  if (!output) return []
  const fields = output.split('\0')
  if (fields.pop() !== '' || fields.length % 8) throw new Error('Invalid log')
  const commits: CommitEntity[] = []
  for (let i = 0; i < fields.length; i += 8) {
    const [hash, parentsRaw, authorName, authorEmail, authorDateIso, decorationsRaw, subject, body] =
      fields.slice(i, i + 8)
    if (!isHash(hash) || (parentsRaw && !parentsRaw.split(' ').every(isHash)))
      throw new Error('Invalid commit')
    commits.push(
      CommitEntity.fromRawFields({
        hash,
        parentsRaw,
        authorName,
        authorEmail,
        authorDateIso,
        decorationsRaw,
        subject,
        body
      })
    )
  }
  CommitEntity.assignOwnerBranches(commits, previous)
  return commits.map((commit) => commit.toJSON())
}

export function parseRefs(output: string, current: string | null): { branches: BranchDto[]; tags: TagDto[] } {
  const branches: BranchDto[] = []
  const tags: TagDto[] = []
  for (const line of output.split(/\r?\n/)) {
    if (!line) continue
    const [ref, hash, peeled, type] = line.split('\0')
    if (!isHash(hash) || !type || (peeled && !isHash(peeled))) throw new Error('Invalid ref')
    if (ref.startsWith('refs/tags/')) {
      tags.push({ name: ref.slice(10), targetHash: peeled || hash, annotated: type === 'tag' })
    } else {
      const remote = ref.startsWith('refs/remotes/')
      if (remote && ref.endsWith('/HEAD')) continue
      const name = ref.slice(remote ? 13 : 11)
      branches.push({ name, current: !remote && name === current, remote, targetHash: hash })
    }
  }
  branches.sort((a, b) => Number(b.current) - Number(a.current) || a.name.localeCompare(b.name))
  return { branches, tags }
}

export function parseRemotes(output: string): RemoteDto[] {
  return output
    .split(/\r?\n/)
    .filter(Boolean)
    .map((name) => ({ name }))
}

export function parseStashes(output: string): StashDto[] {
  const fields = output.split('\0')
  if (fields.pop() !== '' || fields.length % 3) throw new Error('Invalid stash list')
  const entries: StashDto[] = []
  for (let i = 0; i < fields.length; i += 3) {
    const [hash, dateIso, message] = fields.slice(i, i + 3)
    if (!isHash(hash) || !Number.isFinite(Date.parse(dateIso))) throw new Error('Invalid stash entry')
    // 完整 reflog 按最新在前排列。序号不受 Git 日期显示配置或说明中的冒号影响。
    entries.push({ ref: `stash@{${entries.length}}`, hash, dateIso, message })
  }
  return entries
}

export function parseFiles(output: string): ChangedFile[] {
  const fields = output.split('\0')
  if (fields.pop() !== '') throw new Error('Truncated file list')
  const files: ChangedFile[] = []
  for (let i = 0; i < fields.length;) {
    const status = fields[i++][0]
    const renamed = status === 'R' || status === 'C'
    const oldPath = renamed ? fields[i++] : undefined
    const path = fields[i++]
    if (!status || !path || (renamed && !oldPath)) throw new Error('Invalid file list')
    files.push({ status, path, oldPath })
  }
  return files
}

interface Status {
  headHash: string | null
  currentBranch: string | null
  detachedHead: boolean
  ahead: number
  behind: number
  isDirty: boolean
  workspace: WorkspaceChanges
  modifiedSubmodules: number
  stagedVersion: string
}

// porcelain v2 -z 的路径没有引号。只跳过固定数量的字段，保留路径里的空格和换行。
function statusPath(row: string, fields: number): string {
  let start = 0
  for (let i = 0; i < fields; i++) {
    const end = row.indexOf(' ', start)
    if (end <= start) throw new Error('Invalid status fields')
    start = end + 1
  }
  if (start === row.length) throw new Error('Missing status path')
  return row.slice(start)
}

export function parseStatus(output: string): Status {
  const rows = output.split('\0')
  if (rows.pop() !== '') throw new Error('Truncated Git status')
  const workspace: WorkspaceChanges = { staged: [], modified: [], untracked: [] }
  let modifiedSubmodules = 0
  const stagedVersion = createHash('sha256')
  let branch = ''
  let oid = ''
  let ahead = 0
  let behind = 0
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    if (row.startsWith('# branch.head ')) branch = row.slice(14)
    else if (row.startsWith('# branch.oid ')) oid = row.slice(13)
    else if (row.startsWith('# branch.ab ')) {
      const counts = row.match(/\+(\d+) -(\d+)/)
      ahead = Number(counts?.[1] ?? 0)
      behind = Number(counts?.[2] ?? 0)
    } else if (row.startsWith('# ') || row.startsWith('! ')) continue
    else if (row.startsWith('? ')) {
      workspace.untracked.push({ status: '?', path: statusPath(row, 1) })
    } else if (row.startsWith('u ')) {
      // 未解决的冲突没有可提交的 stage 0，不把它误报为已暂存。
      workspace.modified.push({ status: 'U', path: statusPath(row, 10) })
    } else {
      if (!/^[12] [MTADRC.]{2} /.test(row) || row.slice(2, 4) === '..') throw new Error('Invalid XY')
      const x = row[2]
      const y = row[3]
      const pair = row[0] === '2'
      const path = statusPath(row, pair ? 9 : 8)
      // -z 下新路径在前，旧路径独占下一条；RM 的未暂存部分只对比新路径。
      const oldPath = pair ? rows[++i] : undefined
      if (pair !== /[RC]/.test(x + y) || (pair && !oldPath)) throw new Error('Invalid rename pair')
      const file = (status: string): ChangedFile =>
        status === 'R' || status === 'C' ? { status, path, oldPath } : { status, path }
      if (x !== '.') {
        // 两次暂存同一路径可能不改变 XY。只比较索引模式和对象，不受未暂存编辑影响。
        const fields = row.split(' ', 8)
        stagedVersion.update(`${x} ${fields[4]} ${fields[7]} ${path}\0${oldPath ?? ''}\0`)
        workspace.staged.push(file(x))
      }
      // 父仓库的 Stash 不保存子模块工作树内部的修改。
      if (y === 'M' && row[5] === 'S') modifiedSubmodules++
      if (y !== '.') workspace.modified.push(file(y))
    }
  }
  if (!branch || (oid !== '(initial)' && !isHash(oid))) throw new Error('Invalid Git status')
  const detachedHead = branch === '(detached)'
  return {
    currentBranch: detachedHead ? null : branch,
    detachedHead,
    headHash: isHash(oid) ? oid : null,
    ahead,
    behind,
    workspace,
    modifiedSubmodules,
    stagedVersion: stagedVersion.digest('hex'),
    isDirty: Boolean(workspace.staged.length || workspace.modified.length || workspace.untracked.length)
  }
}

// --numstat --patch 的统计行可识别二进制，不依赖 Git 的本地化提示语。
export function parseWorkspacePatch(output: string): WorkspacePatch {
  if (output.startsWith('-\t-\t')) return { kind: 'binary', text: '' }
  const start = output.search(/^diff --/m)
  const text = start < 0 ? '' : output.slice(start)
  return { kind: /^@@/m.test(text) ? 'text' : 'empty', text }
}
