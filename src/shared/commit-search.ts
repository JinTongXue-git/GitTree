import type { CommitDto } from './repository-types'

// 只筛选已加载的提交，保留原顺序和对象引用，不影响图与详情的选择状态。
export function filterCommits(commits: readonly CommitDto[], query: string): readonly CommitDto[] {
  const text = query.trim().toLowerCase()
  if (!text) return commits
  return commits.filter((commit) =>
    [commit.hash, commit.subject, commit.authorName, commit.authorEmail, commit.body].some((value) =>
      value.toLowerCase().includes(text)
    )
  )
}
