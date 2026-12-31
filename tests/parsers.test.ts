import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseFiles, parseLog, parseRefs, parseRemotes, parseStatus } from '../src/main/git-parsers'
import { safeError } from '../src/main/git-client'
import { filterCommits } from '../src/shared/commit-search'

const a = 'a'.repeat(40)
const b = 'b'.repeat(40)
const c = 'c'.repeat(40)
const fixture = [
  c,
  `${a} ${b}`,
  '张 三',
  'test@example.invalid',
  '2026-01-01T12:00:00Z',
  'HEAD -> main, tag: v1, origin/main',
  '合并 🪡',
  '正文\n\x1f\x1e',
  ''
].join('\0')

test('log: Unicode, merge order, decorations and multiline body', () => {
  const [commit] = parseLog(fixture)
  assert.equal(commit.subject, '合并 🪡')
  assert.equal(commit.authorName, '张 三')
  assert.equal(commit.body, '正文\n\x1f\x1e')
  assert.equal(commit.isMerge, true)
  assert.equal(commit.firstParentHash, a)
  assert.equal(commit.secondParentHash, b)
  assert.deepEqual(commit.tagNames, ['v1'])
  assert.deepEqual(commit.branchNames, ['main', 'origin/main'])
  assert.equal(commit.isHead, true)
  assert.equal(parseLog(fixture.replace('HEAD -> main', 'HEAD'))[0].isDetachedHead, true)
})

test('history search: message, body, author, email and full or partial hash match literally', () => {
  const [first] = parseLog(fixture)
  const second = {
    ...first, hash: a, shortHash: a.slice(0, 7), subject: 'Fix [UI].*', body: 'Notes',
    authorName: 'Alex', authorEmail: 'alex@sample.invalid'
  }
  const commits = [first, second]
  for (const term of ['合并 🪡', '正文', ' 张 三 ', 'TEST@example', c.toUpperCase(), c.slice(0, 7)]) {
    assert.deepEqual(filterCommits(commits, term), [first])
  }
  for (const term of ['fix [ui]', '.*', 'NOTES', 'alex@sample', 'AAAAAAA']) {
    assert.deepEqual(filterCommits(commits, term), [second])
  }
  assert.deepEqual(filterCommits(commits, 'missing'), [])
  assert.deepEqual(filterCommits(commits, 'invalid'), [first, second])
  assert.equal(filterCommits(commits, ''), commits)
  assert.equal(filterCommits(commits, '  \t'), commits)
  assert.deepEqual(filterCommits([], 'test'), [])
})

test('refs: distinguish local/remote and peel annotated tags', () => {
  const refs = parseRefs(
    [
      `refs/heads/main\0${a}\0\0commit`,
      `refs/remotes/origin/main\0${a}\0\0commit`,
      `refs/remotes/origin/HEAD\0${a}\0\0commit`,
      `refs/tags/main\0${b}\0${c}\0tag`,
      `refs/tags/轻量\0${a}\0\0commit`
    ].join('\n'),
    'main'
  )
  assert.deepEqual(
    refs.branches.map((ref) => [ref.name, ref.current, ref.remote]),
    [
      ['main', true, false],
      ['origin/main', false, true]
    ]
  )
  assert.deepEqual(
    refs.tags.map((tag) => [tag.name, tag.targetHash, tag.annotated]),
    [
      ['main', c, true],
      ['轻量', a, false]
    ]
  )
  assert.deepEqual(parseRemotes('origin\r\nbackup\n'), [{ name: 'origin' }, { name: 'backup' }])
})

test('empty repository and dirty status including untracked files', () => {
  assert.deepEqual(parseLog(''), [])
  assert.deepEqual(parseRefs('', 'main'), { branches: [], tags: [] })
  const empty = parseStatus('# branch.oid (initial)\0# branch.head main\0')
  assert.equal(empty.headHash, null)
  assert.equal(empty.isDirty, false)
  assert.deepEqual(empty.workspace, { staged: [], modified: [], untracked: [] })
  const status = parseStatus(`# branch.oid ${a}\0# branch.head main\0# branch.ab +3 -2\0? 未跟踪\0`)
  assert.deepEqual([status.ahead, status.behind, status.isDirty], [3, 2, true])
})

test('porcelain v2: mixed XY, rename/copy, conflicts, submodules and whitespace in paths', () => {
  const fields = `N... 100644 100644 100644 ${a} ${b}`
  const status = parseStatus([
    `# branch.oid ${a}`,
    '# branch.head (detached)',
    `1 MM ${fields}  leading\nline `,
    `2 RM ${fields} R095 新 名`,
    '# branch.head not-a-header',
    `2 C. ${fields} C100 copied`,
    'old\tname',
    `1 .M S..U 160000 160000 160000 ${a} ${a} sub`,
    `u UU N... 100644 100644 100644 100644 ${a} ${b} ${c} conflict`,
    '? folder/新 文件',
    '! ignored',
    ''
  ].join('\0'))
  assert.equal(status.detachedHead, true)
  assert.equal(status.isDirty, true)
  assert.deepEqual(status.workspace, {
    staged: [
      { status: 'M', path: ' leading\nline ' },
      { status: 'R', path: '新 名', oldPath: '# branch.head not-a-header' },
      { status: 'C', path: 'copied', oldPath: 'old\tname' }
    ],
    modified: [
      { status: 'M', path: ' leading\nline ' },
      { status: 'M', path: '新 名' },
      { status: 'M', path: 'sub' },
      { status: 'U', path: 'conflict' }
    ],
    untracked: [{ status: '?', path: 'folder/新 文件' }]
  })
})

test('porcelain v2: fail closed on malformed entries and missing rename sources', () => {
  const header = `# branch.oid ${a}\0# branch.head main\0`
  const badRows = [
    '? truncated',
    '? \0',
    '1 M. missing\0',
    'unknown\0',
    `2 R. N... 100644 100644 100644 ${a} ${b} R100 new\0`
  ]
  for (const row of badRows) assert.throws(() => parseStatus(header + row))
})

test('NUL-delimited changes preserve whitespace, rename pairs and literal pathspecs', () => {
  const files = parseFiles('R100\0old name\0新/路径\n.txt\0D\0[a].ts\0')
  assert.deepEqual(files[0], { status: 'R', oldPath: 'old name', path: '新/路径\n.txt' })
  assert.equal(files[1].path, '[a].ts')
  assert.throws(() => parseFiles('R100\0old name\0'))
})

test('malformed output fails closed without echoing raw exceptions', () => {
  assert.throws(() => parseLog('malformed'))
  assert.throws(() => parseRefs('invalid', null))
  assert.throws(() => parseStatus(''))
  assert.doesNotMatch(safeError(new Error('private detail')).message, /private detail/)
})
