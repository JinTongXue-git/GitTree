// 仅在隔离的隐藏窗口中运行；通过应用控件和只读 Agent 状态验证实际刷新。
export async function stashScenario(phase: 'save' | 'collision' | 'intent' | 'replacement'): Promise<string> {
  let step = 'open stash'
  const el = <T extends HTMLElement = HTMLElement>(selector: string): T => document.querySelector(selector)!
  const save = (): HTMLButtonElement => el('.stash-panel button[type="submit"]')
  const refresh = (): HTMLButtonElement => Array.from(document.querySelectorAll('button')).find(
    (button) => button.textContent?.trim() === '刷新'
  )!
  async function until(name: string, check: () => unknown): Promise<void> {
    step = name
    const end = Date.now() + 4000
    while (!check()) {
      if (Date.now() > end) throw new Error()
      await new Promise((resolve) => setTimeout(resolve, 30))
    }
  }
  async function entryAction(label: 'Pop' | 'Drop'): Promise<void> {
    const button = el<HTMLButtonElement>(`[aria-label="${label} stash@{0}"]`)
    if (!button || button.disabled) throw new Error()
    button.click()
    await Promise.resolve()
    await until(`finish ${label}`, () => !refresh().disabled)
  }
  try {
    if (phase === 'intent' || phase === 'replacement') {
      refresh().click()
      const reason = phase === 'intent' ? '待添加' : '原路径'
      await until(`${phase} guard`, () => !refresh().disabled && save().disabled &&
        el('#stash-hint').textContent?.includes(reason))
      el<HTMLInputElement>('#stash-untracked').click()
      await Promise.resolve()
      if (!save().disabled || el<HTMLInputElement>('#stash-message').value !== '保留草稿') throw new Error()
      return 'ok'
    }
    if (phase === 'collision') {
      refresh().click()
      await until('refresh before collision', () => !refresh().disabled && el('#stash-hint').textContent?.includes('勾选'))
      const draft = el<HTMLInputElement>('#stash-message')
      draft.value = '保留草稿'
      draft.dispatchEvent(new Event('input', { bubbles: true }))
      await entryAction('Pop')
      await until('failed pop retains stash', () => el('.workspace-error:not(.success)')?.textContent?.includes('Pop 失败') &&
        el('.stash-panel code')?.textContent === 'stash@{0}')
      await entryAction('Drop')
      if (!el('.stash-panel li') || el('.success')) throw new Error()
      await entryAction('Drop')
      await until('drop refresh', () => el('.stash-panel .empty') && el('.success') && draft.value === '保留草稿')
      return 'ok'
    }
    el('[title="Stash"]').click()
    await until('empty stash', () => el('.stash-panel .empty') && save().disabled)
    refresh().click()
    await until('untracked guard', () => !refresh().disabled && el('#stash-hint').textContent?.includes('勾选'))
    const input = el<HTMLInputElement>('#stash-message')
    const checkbox = el<HTMLInputElement>('#stash-untracked')
    if (!save().disabled || checkbox.checked) throw new Error()
    input.value = '临时说明'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    checkbox.click()
    await until('enable stash', () => !save().disabled)
    save().click()
    // 让 Vue 先提交 busy 状态；模拟确认可在一次轮询间隔内返回，不能要求观测到瞬时禁用。
    await Promise.resolve()
    await until('cancel stash', () => !refresh().disabled && !save().disabled)
    if (input.value !== '临时说明' || !checkbox.checked || !el('.stash-panel .empty')) throw new Error()
    save().click()
    await until('refresh stash', () => el('.stash-panel li')?.textContent?.includes('临时说明') &&
      el('.stash-panel code').textContent === 'stash@{0}' && el('.stash-panel time').textContent &&
      !input.value && !checkbox.checked && save().disabled)
    const state = await window.agentApi.getState() as { busy: boolean; workspace: { untracked: number } }
    if (state.busy || state.workspace.untracked !== 0) throw new Error()
    await entryAction('Pop')
    if (!el('.stash-panel li') || el('.success')) throw new Error()
    await entryAction('Pop')
    await until('pop refresh', () => el('.stash-panel .empty') && el('#stash-hint').textContent?.includes('勾选'))
    const popped = await window.agentApi.getState() as typeof state
    if (popped.busy || popped.workspace.untracked !== 1) throw new Error()
    checkbox.click()
    await until('prepare drop fixture', () => !save().disabled)
    save().click()
    await until('second stash', () => el('.stash-panel li') && !refresh().disabled && !checkbox.checked)
    return 'ok'
  } catch {
    return step
  }
}
