import { app, dialog, type BrowserWindow } from 'electron'
import { join, resolve } from 'node:path'
import { readFile, writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { GitCommandRunner } from '../src/main/git-client'
import { stashScenario } from './stash-smoke'
import type { AgentApi, RepositoryApi } from '../src/preload/index.d'

// 运行实际构建产物，使用隐藏的测试窗口，替代原生确认框，不改系统剪贴板。
const profile = app.commandLine.getSwitchValue('user-data-dir')
if (
  !profile ||
  !profile.startsWith(resolve('out/tests', 'smoke-')) ||
  process.env.GIT_ALLOW_PROTOCOL !== 'file'
) {
  throw new Error('An isolated fixture is required')
}
app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.disableHardwareAcceleration()
const confirmations: string[] = []
let pickConfirmations = 0
let revertConfirmations = 0
let folderSelections = 0
// 隐藏窗口没有焦点时 Electron 只接收 options。两种重载都走实际的 choose / openRepository 流程。
dialog.showOpenDialog = async (...args: [Electron.OpenDialogOptions] | [Electron.BaseWindow, Electron.OpenDialogOptions]) => {
  const options = args.length === 1 ? args[0] : args[1]
  if (!options.properties?.includes('openDirectory')) throw new Error('Expected a folder chooser')
  folderSelections++
  if (folderSelections === 1) return { canceled: true, filePaths: [] }
  const name = folderSelections === 2 ? 'missing' : '仓库 A'
  return { canceled: false, filePaths: [join(profile, '..', name)] }
}
dialog.showMessageBox = (async (_owner: BrowserWindow, options: Electron.MessageBoxOptions) => {
  if (options.defaultId !== 0 || options.cancelId !== 0) throw new Error('Unsafe confirmation')
  if (options.message === 'Revert 此提交') {
    if (!options.detail?.includes('test-branch') || !options.detail.includes('second')) throw new Error('Wrong target')
    return { response: ++revertConfirmations === 2 ? 1 : 0, checkboxChecked: false }
  }
  if (options.message === 'Cherry-pick 到当前分支') {
    if (!options.detail?.includes('test-branch') || !options.detail.includes('second')) throw new Error('Wrong target')
    return { response: ++pickConfirmations === 2 ? 1 : 0, checkboxChecked: false }
  }
  confirmations.push(options.message)
  if (['Stash 当前改动', 'Pop Stash', 'Drop Stash'].includes(options.message)) {
    const expected = options.message === 'Stash 当前改动' ? '包含 1 个未跟踪文件' : 'stash@{0}'
    if (!options.detail?.includes(expected)) throw new Error('Unexpected stash scope')
    const count = confirmations.filter((title) => title === options.message).length
    return { response: count === 1 ? 0 : 1, checkboxChecked: false }
  }
  const accepted = ['检出此提交', 'Fetch', '暂存', '取消暂存', '全部暂存', '提交'].includes(options.message)
  const cancelFirst = ['暂存', '提交'].includes(options.message) &&
    confirmations.filter((title) => title === options.message).length === 1
  return { response: accepted && !cancelFirst ? 1 : 0, checkboxChecked: false }
}) as typeof dialog.showMessageBox

async function scenario(dirty: boolean, paging = false, pending?: boolean): Promise<string> {
  let step = 'start'
  const { agentApi, repositoryApi }: { agentApi: AgentApi; repositoryApi: RepositoryApi } = window
  const el = (selector: string): HTMLElement | null => document.querySelector(selector)
  const button = (label: string): HTMLButtonElement | undefined =>
    Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.trim() === label)
  async function until(name: string, check: () => unknown): Promise<void> {
    step = name
    const end = Date.now() + 4000
    while (!check()) {
      if (Date.now() > end) throw new Error()
      await new Promise((resolve) => setTimeout(resolve, 30))
    }
  }
  async function press(label: string): Promise<void> {
    await until(label, () => button(label)?.getClientRects().length && !button(label)?.disabled)
    button(label)!.click()
  }
  function setMessage(value: string): void {
    const input = el('#commit-message') as HTMLTextAreaElement
    input.value = value
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }
  function assertPickerLayout(): void {
    step = 'full-window picker panes'
    const left = el('.picker-pane')!
    const right = el('.recent-pane')!
    const a = left.getBoundingClientRect()
    const b = right.getBoundingClientRect()
    if (a.left !== 0 || a.top !== 0 || b.top !== 0 || Math.abs(a.right - b.left) > 1 ||
      Math.abs(b.right - innerWidth) > 1 || a.height !== innerHeight || b.height !== innerHeight ||
      a.width < innerWidth / 3 || b.width < innerWidth / 3 || !left.querySelector('.primary-action') ||
      !right.querySelector('.recent-list, .recent-empty') || left.scrollWidth > left.clientWidth ||
      document.documentElement.scrollHeight > innerHeight || document.documentElement.scrollWidth > innerWidth) {
      throw new Error()
    }
  }
  async function pickerRoundTrip(): Promise<void> {
    // 仅给当前隔离 profile 增加旧路径记录；不会访问这些目录。
    const { repository_path: root } = await agentApi.getState() as { repository_path: string }
    for (let i = 1; i < 20; i++) {
      await repositoryApi.recent(`${root}/历史目录-${'very-long-name-'.repeat(5)}${i}`)
    }
    await press('最近仓库')
    const count = (): number => document.querySelectorAll('.recent-action').length
    await until('twenty recent entries', () => count() === 20 && !el('.workspace'))
    assertPickerLayout()
    const list = el('.recent-list')!
    step = 'independently scrolling history'
    if (list.scrollHeight <= list.clientHeight || list.scrollWidth > list.clientWidth) throw new Error()
    list.scrollTop = list.scrollHeight
    if (list.scrollTop <= 0 || document.documentElement.scrollTop !== 0) throw new Error()
    for (let i = 20; i > 0; i--) {
      el('.recent-row:last-child .forget')!.click()
      await until('remove history entry', () => count() === i - 1 && !button('选择仓库目录')?.disabled)
    }
    await until('empty recent history', () => el('.recent-empty')?.textContent?.includes('还没有打开记录'))
    assertPickerLayout()
    await press('选择仓库目录')
    await until('cancel folder choice', () => button('选择仓库目录') && !button('选择仓库目录')?.disabled &&
      el('.recent-empty') && !el('.workspace, .error-message'))
    await press('选择仓库目录')
    await until('missing repository', () => el('.error-message')?.textContent?.includes('目录不存在') &&
      el('.recent-empty') && !el('.workspace'))
    await press('选择仓库目录')
    await until('choose local repository', () => el('.patch')?.textContent?.includes('+notes second'))
  }
  async function graphInteraction(): Promise<void> {
    const minus = el('[aria-label="缩小提交图"]') as HTMLButtonElement
    for (let i = 0; i < 12 && !minus.disabled; i++) {
      const old = el('.zoom-level')?.textContent
      minus.click()
      await until('zoom out', () => el('.zoom-level')?.textContent !== old)
    }
    await until('minimum zoom', () => minus.disabled && el('.zoom-level')?.textContent === '10%')
    const dot = el('.commit-node[title$=" first"] .commit-visual')!.getBoundingClientRect()
    if (dot.width < 8 || dot.width >= 11) throw new Error()
    // 只向隐藏窗口内的画布发送 DOM 事件，位置取自节点自身布局，不操作系统指针。
    const pane = el('.vue-flow__pane')!
    const point = { clientX: dot.x + dot.width / 2, clientY: dot.y + dot.height / 2 + 13 }
    function gesture(drag: boolean): void {
      const init = { ...point, isPrimary: true, bubbles: true, pointerId: 1, pointerType: 'mouse' }
      pane.dispatchEvent(new PointerEvent('pointerdown', { ...init, buttons: 1 }))
      if (drag) pane.dispatchEvent(new PointerEvent('pointermove', { ...init, buttons: 1, clientX: point.clientX + 24 }))
      pane.dispatchEvent(new PointerEvent('pointerup', init))
      pane.dispatchEvent(new MouseEvent('click', { ...init, detail: 1 }))
    }
    step = 'drag does not select'
    gesture(true)
    await new Promise(requestAnimationFrame)
    if (el('.headline h4')?.textContent !== 'second') throw new Error()
    gesture(false)
    await until('nearby click at minimum zoom', () => el('.headline h4')?.textContent === 'first')
    el('.zoom-level')!.click()
    await until('reset graph zoom', () => el('.zoom-level')?.textContent === '100%')
    el('.commit-node[title$=" second"]')!.click()
    await until('restore graph selection', () => el('.headline h4')?.textContent === 'second')
  }
  async function pickCommit(): Promise<void> {
    const label = 'Cherry-pick 到当前分支'
    el('[title="分支"]')!.click()
    async function switchTo(name: string, expected: string): Promise<void> {
      await until('branch list', () => el('.branch-item'))
      const row = Array.from(document.querySelectorAll('.branch-item')).find(
        (item) => item.querySelector('.branch-name')?.textContent === name
      )
      row!.querySelector<HTMLButtonElement>('.git-actions button')!.click()
      await until('switch for pick', () => el('.status-bar .branch')?.textContent?.includes(name) &&
        el('.headline h4')?.textContent === expected && !button('刷新')?.disabled)
    }
    await switchTo('test-branch', 'first')
    await until('pick source', () => el('.commit-node[title$=" second"]'))
    el('.commit-node[title$=" second"]')!.click()
    await press(label)
    await until('pick cancelled', () => !button('刷新')?.disabled && !button(label)?.disabled && !el('.success'))
    await press(label)
    await until('pick refreshed', () => el('.success')?.textContent?.includes('Cherry-pick') &&
      el('.headline .head-badge') && el('.headline h4')?.textContent === 'second' && button(label)?.disabled)
    const revert = 'Revert 此提交'
    await press(revert)
    await until('revert cancelled', () => !button('刷新')?.disabled && !button(revert)?.disabled &&
      !el('.success') && el('.headline h4')?.textContent === 'second')
    await press(revert)
    await until('revert refreshed', () => el('.success')?.textContent?.includes('Revert') &&
      el('.headline .head-badge') && el('.patch')?.textContent?.includes('+notes first'))
    await switchTo('main', '工作区提交')
  }
  async function searchHistory(): Promise<void> {
    el('[title="提交历史"]')!.click()
    const rows = (): string[] => Array.from(document.querySelectorAll('.commit-msg'), (row) => row.textContent ?? '')
    await until('open history', () => rows().length === 3 && el('.field-value.mono'))
    const all = rows().join('|')
    const head = el('.field-value.mono')!.textContent!
    const input = el('[aria-label="搜索提交历史"]') as HTMLInputElement
    async function search(query: string, expected: string): Promise<void> {
      input.value = query
      input.dispatchEvent(new Event('input', { bubbles: true }))
      await until('filter history', () => rows().join('|') === expected)
    }
    await search(' FIRST ', 'first')
    await search('多行正文', '工作区提交')
    await search('FIXTURE', all)
    await search(head.slice(0, 7).toUpperCase(), '工作区提交')
    await search('nothing-matches-.*', '')
    if (!el('.history [role="status"]')?.textContent?.includes('没有匹配') ||
      el('.headline h4')?.textContent !== '工作区提交' || document.querySelectorAll('.commit-node').length !== 3) {
      throw new Error()
    }
    el('[aria-label="清空搜索"]')!.click()
    await until('restore loaded history', () => !input.value && rows().join('|') === all)
    await search('second', 'second')
    el('.commit-row')!.click()
    await until('select filtered commit', () => el('.headline h4')?.textContent === 'second' &&
      el('.patch')?.textContent?.includes('+notes second'))
    await search('', all)
  }
  async function submitCommit(): Promise<void> {
    el('[title="工作区"]')!.click()
    await until('commit form', () => el('#commit-message'))
    setMessage('  \n ')
    await until('blank message', () => button('提交')?.disabled && el('#commit-hint')?.textContent?.includes('请输入'))
    const message = '工作区提交\n\n多行正文'
    setMessage(message)
    await press('提交')
    await until('draft after cancel', () => !button('刷新')?.disabled &&
      (el('#commit-message') as HTMLTextAreaElement)?.value === message)
    await press('提交')
    await until('new HEAD in viewport', () => {
      const node = el('.commit-node.is-head.is-selected[title$=" 工作区提交"]')?.getBoundingClientRect()
      const canvas = el('.canvas-root')?.getBoundingClientRect()
      return !el('.workspace-panel') && node && canvas && node.left >= canvas.left && node.right <= canvas.right &&
        node.top >= canvas.top && node.bottom <= canvas.bottom && el('.headline h4')?.textContent === '工作区提交'
    })
    el('[title="工作区"]')!.click()
    await until('draft cleared after commit', () => (el('#commit-message') as HTMLTextAreaElement)?.value === '' &&
      el('.preview')?.textContent?.includes('工作区干净'))
  }
  async function workspace(): Promise<void> {
    step = 'workspace summary'
    const manifest = (await agentApi.getManifest()) as { capabilities: string[] }
    const { workspace: counts, repository_path: root } = (await agentApi.getState()) as {
      repository_path: string
      workspace: { staged: number; modified: number; untracked: number }
    }
    if (!manifest.capabilities.includes('workspace_summary') || !counts) throw new Error()
    const expected = dirty ? 1 : 0
    if (counts.staged !== expected || counts.modified !== expected || counts.untracked !== 2 * expected)
      throw new Error()
    if (dirty) {
      step = 'workspace patch API'
      const result = await repositoryApi.workspacePatch('staged', 'notes.txt')
      if (!result.ok || !result.value.text.includes('+indexed')) throw new Error()
      if ((await repositoryApi.workspacePatch('untracked', 'notes.txt')).ok) throw new Error()
      step = 'cancel stage via repository API'
      const cancelled = await repositoryApi.act(root, { kind: 'stage', group: 'untracked', path: 'binary.bin' })
      if (!('cancelled' in cancelled)) throw new Error()
    }
    el('[title="工作区"]')!.click()
    await until('workspace panel', () => el('.workspace-panel'))
    for (const [group, count] of Object.entries(counts)) {
      const section = `[data-group="${group}"]`
      const buttons = document.querySelectorAll(`${section} .file-select`)
      if (el(`${section} .count`)?.textContent !== String(count) || buttons.length !== count) throw new Error()
    }
    if (!dirty) {
      await until('clean workspace', () => el('.preview')?.textContent?.includes('工作区干净'))
      if (!button('全部暂存')?.disabled) throw new Error()
      setMessage('nothing staged')
      await until('nothing staged', () => button('提交')?.disabled && el('#commit-hint')?.textContent?.includes('没有已暂存'))
      setMessage('')
      el('[title="工作区"]')!.click()
      await until('restore commit selection', () => el('.patch')?.textContent?.includes('+notes first'))
      return
    }
    el('[data-group="staged"] .file-select')!.click()
    await until('staged diff', () => el('.preview .patch')?.textContent?.includes('+indexed'))
    el('[data-group="modified"] .file-select')!.click()
    await until('working diff', () => el('.preview .patch')?.textContent?.includes('+working'))
    const previous = el('.preview .patch')
    await press('刷新')
    await until('refresh selected workspace diff', () =>
      el('[data-group="modified"] [aria-pressed="true"]') &&
      el('.preview .patch') !== previous &&
      el('.preview .patch')?.textContent?.includes('+working')
    )
    el('[data-group="untracked"] [title="untracked.txt"]')!.click()
    await until('untracked diff', () => el('.preview .patch')?.textContent?.includes('+keep'))
    el('[data-group="untracked"] [title="binary.bin"]')!.click()
    await until('binary notice', () => !el('.preview .patch') && el('.preview')?.textContent?.includes('二进制'))
    el('[aria-label="暂存 binary.bin"]')!.click()
    await until('stage selected file', () =>
      el('[data-group="staged"] [title="binary.bin"][aria-pressed="true"]') &&
      el('[data-group="staged"] .count')?.textContent === '2' &&
      el('.preview')?.textContent?.includes('二进制')
    )
    el('[aria-label="取消暂存 binary.bin"]')!.click()
    await until('unstage selected file', () =>
      el('[data-group="untracked"] [title="binary.bin"][aria-pressed="true"]') &&
      el('[data-group="staged"] .count')?.textContent === '1' &&
      el('.preview')?.textContent?.includes('二进制')
    )
    await press('全部暂存')
    await until('stage all', () =>
      el('[data-group="staged"] .count')?.textContent === '3' &&
      !el('[data-group="modified"] .file-select, [data-group="untracked"] .file-select') &&
      button('全部暂存')?.disabled && !button('刷新')?.disabled
    )
    const state = (await agentApi.getState()) as { workspace: typeof counts }
    if (state.workspace.staged !== 3 || state.workspace.modified || state.workspace.untracked) throw new Error()
  }
  try {
    if (pending !== undefined) {
      await press('刷新')
      await until('refresh operation state', () => !button('刷新')?.disabled && el('.commit-node[title$=" second"]'))
      el('.commit-node[title$=" second"]')!.click()
      await until('pending sequence guard', () => el('.headline h4')?.textContent === 'second' &&
        button('Cherry-pick 到当前分支')?.disabled === pending && button('Revert 此提交')?.disabled === pending &&
        Boolean(el('#cherry-pick-hint')?.textContent?.includes('尚未结束')) === pending)
      return 'ok'
    }
    if (paging) {
      await press('刷新')
      await until('first page', () => button('加载更多') && !button('刷新')?.disabled &&
        document.querySelectorAll('.commit-node').length === 500)
      const { repository_path: path } = await agentApi.getState() as { repository_path: string }
      const stale = await repositoryApi.loadMore(path, 0)
      if (stale.ok || stale.error.code !== 'STALE') throw new Error()
      el('.commit-node[title$=" first"]')!.click()
      await until('select before paging', () => el('.headline h4')?.textContent === 'first')
      el('[title="提交历史"]')!.click()
      await until('open paged history', () => el('[aria-label="搜索提交历史"]'))
      const input = el('[aria-label="搜索提交历史"]') as HTMLInputElement
      input.value = 'archived-0'
      input.dispatchEvent(new Event('input', { bubbles: true }))
      await until('not on first page', () => el('.history [role="status"]') && !el('.commit-row'))
      await press('加载更多')
      await until('appended page', () => !button('加载更多') && el('.commit-msg')?.textContent === input.value &&
        el('.headline h4')?.textContent === 'first' && document.querySelectorAll('.commit-node').length > 500)
      el('.commit-row')!.click()
      await until('select older commit', () => el('.headline h4')?.textContent === 'archived-0')
      const files = await repositoryApi.files(el('.field-value.mono')!.textContent!)
      if (!files.ok) throw new Error()
      return 'ok'
    }
    if (dirty) {
      await press('刷新')
      await until(
        'dirty checkout',
        () => el('.dirty') && button('检出此提交')?.disabled && !button('刷新')?.disabled
      )
      await until('dirty cherry-pick', () => button('Cherry-pick 到当前分支')?.disabled &&
        el('#cherry-pick-hint')?.textContent?.includes('未提交改动'))
      await until('dirty revert', () => button('Revert 此提交')?.disabled &&
        el('#revert-hint')?.textContent?.includes('未提交改动'))
      await workspace()
      el('[title="分支"]')!.click()
      await until('dirty switch', () => el('.branch-item:not(:has(.current)) .git-actions button:disabled'))
      el('[title="远程"]')!.click()
      await until('dirty pull', () => button('Pull')?.disabled)
      await submitCommit()
      await searchHistory()
      await pickCommit()
      return 'ok'
    }
    await until('picker', () => document.querySelectorAll('.recent-action').length === 2 && !el('.workspace'))
    assertPickerLayout()
    if ((await agentApi.getState() as { page: string }).page !== 'repo-picker') throw new Error()
    if (!el('.last-opened')?.textContent || !el('.recent-path')?.textContent?.includes('仓库 A'))
      throw new Error()
    el('[aria-label="移除 peer"]')!.click()
    await until('remove recent', () => document.querySelectorAll('.recent-action').length === 1)
    el('.recent-action')!.click()
    await until('open recent', () => el('.patch')?.textContent?.includes('+notes second'))
    await pickerRoundTrip()
    el('.tree [title="src/test.txt"]')!.click()
    await until('per-file diff', () => el('.patch')?.textContent?.includes('+second'))
    await graphInteraction()
    el('.commit-node[title$=" first"]')!.click()
    await until('graph selection', () => el('.patch')?.textContent?.includes('+notes first'))
    await until('root revert', () => button('Revert 此提交')?.disabled &&
      el('#revert-hint')?.textContent?.includes('根提交'))
    await workspace()
    let copied = ''
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (hash: string) => {
          copied = hash
        }
      }
    })
    await press('复制 hash')
    await until('full hash', () => copied.length === 40 && el('.field-value.mono')?.textContent === copied)
    for (const [label, name] of [
      ['新建分支', 'test-branch'],
      ['打标签', 'test-tag']
    ]) {
      await press(label)
      await until('name form', () => el('.name-form input'))
      const input = el('.name-form input') as HTMLInputElement
      input.value = name
      input.dispatchEvent(new Event('input', { bubbles: true }))
      await press('确认')
      await until(name, () => !el('.name-form') && el('.success'))
    }
    await press('检出此提交')
    await until('detached HEAD', () => el('.status-bar')?.textContent?.includes('游离 HEAD'))
    el('[title="远程"]')!.click()
    await press('Fetch')
    await until('local fetch', () => el('.success') && !button('Fetch')?.disabled)
    el('[title="分支"]')!.click()
    await until('local branches', () => el('.branch-row'))
    const main = Array.from(document.querySelectorAll('.branch-item')).find(
      (item) => item.querySelector('.branch-name')?.textContent === 'main'
    )
    main!.querySelector<HTMLButtonElement>('.git-actions button')!.click()
    await until(
      'switch to main',
      () =>
        el('.status-bar .branch')?.textContent?.includes('main') &&
        el('.patch')?.textContent?.includes('+notes second')
    )
    el('[title="远程"]')!.click()
    await until('clean pull', () => button('Pull') && !button('Pull')?.disabled)
    return 'ok'
  } catch {
    return step
  }
}

app.once('browser-window-created', (_event, win) => {
  win.show = () => undefined
  win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load', async () => {
    try {
      for (const dirty of [false, true]) {
        if (dirty) {
          const path = join(profile, '..', '仓库 A')
          await writeFile(join(path, 'notes.txt'), 'indexed\n')
          await new GitCommandRunner(path).run(['add', '--', 'notes.txt'])
          await writeFile(join(path, 'notes.txt'), 'working\n')
          await writeFile(join(path, 'untracked.txt'), 'keep')
          await writeFile(join(path, 'binary.bin'), Buffer.from([0, 1, 2]))
        }
        const result = await win.webContents.executeJavaScript(`(${scenario.toString()})(${dirty})`)
        if (result !== 'ok') {
          console.error('Failed step:', result)
          app.exit(1)
          return
        }
      }
      if (confirmations.join(',') !== '检出此提交,Fetch,暂存,暂存,取消暂存,全部暂存,提交,提交') throw new Error()
      const path = join(profile, '..', '仓库 A')
      const git = new GitCommandRunner(path)
      // 在隔离仓库中制造空搬运，工作区无差异，但下一次操作不得覆盖进行中标记。
      const emptyPick = await git.run(['cherry-pick', '--no-edit', 'HEAD']).then(() => false, () => true)
      if (!emptyPick) throw new Error()
      for (const pending of [true, false]) {
        if (!pending) await git.run(['cherry-pick', '--quit'])
        const result = await win.webContents.executeJavaScript(`(${scenario.toString()})(false, false, ${pending})`)
        if (result !== 'ok') {
          console.error('Failed step:', result)
          throw new Error()
        }
      }
      const untracked = join(path, 'stash-only.txt')
      for (const phase of ['save', 'collision', 'intent', 'replacement']) {
        if (phase === 'replacement') {
          await git.run(['restore', '--staged', '--', 'stash-only.txt'])
          await git.run(['rm', '--cached', '--', 'notes.txt'])
        } else if (phase === 'intent') await git.run(['add', '-N', '--', 'stash-only.txt'])
        else await writeFile(untracked, phase === 'collision' ? 'preserve existing' : 'stash fixture', { flag: 'wx' })
        const result = await win.webContents.executeJavaScript(`(${stashScenario.toString()})(${JSON.stringify(phase)})`)
        if (result !== 'ok') {
          console.error('Failed step:', result)
          app.exit(1)
          return
        }
      }
      await git.run(['restore', '--staged', '--', 'notes.txt'])
      if ((await readFile(untracked, 'utf8')) !== 'preserve existing') throw new Error()
      const expected = ['Stash 当前改动', 'Stash 当前改动', 'Pop Stash', 'Pop Stash', 'Stash 当前改动',
        'Pop Stash', 'Drop Stash', 'Drop Stash']
      if (confirmations.slice(8).join(',') !== expected.join(',')) throw new Error()
      if (pickConfirmations !== 2) throw new Error()
      if (revertConfirmations !== 2) throw new Error()
      if (folderSelections !== 3) throw new Error()
      const older = Array.from({ length: 501 }, (_, i) => {
        const title = `archived-${i}`
        return `commit refs/heads/older\ncommitter Fixture <fixture@example.invalid> ${1500000000 + i} +0000\ndata ${title.length}\n${title}\n\n`
      })
      await git.run(['fast-import', '--quiet'], {
        input: older.join('') + 'done\n'
      })
      const paging = await win.webContents.executeJavaScript(`(${scenario.toString()})(false, true)`)
      if (paging !== 'ok') {
        console.error('Failed step:', paging)
        throw new Error()
      }
      app.exit(0)
    } catch {
      app.exit(1)
    }
  })
})
void import(pathToFileURL(resolve('out/main/index.js')).href).catch(() => app.exit(1))
