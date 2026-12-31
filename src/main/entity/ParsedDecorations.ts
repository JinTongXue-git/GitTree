/**
 * ParsedDecorations.ts —— %D（引用装饰）拆分结果的结构化接口
 *
 * 术语正名（git 官方叫法）：
 *   HEAD         = 符号引用（symbolic ref），俗称"头指针"。全仓库只有一个，
 *                  它指向某个"分支指针"（游离时直接指向提交）。
 *   main 这类    = 分支引用 / 分支指针（branch ref），存于 refs/heads/main。
 *                  每条分支是独立指针，互不覆盖；多个分支指针可以指向
 *                  同一个提交（所以必须是数组）。
 *   tag: xxx     = 标签引用（tag ref），存于 refs/tags/。
 *   origin/xxx   = 远程分支引用（remote-tracking ref），存于 refs/remotes/。
 *                  它是上次 fetch 时远程分支的本地快照，也归"分支指针"大类，
 *                  靠 origin/ 前缀和本地分支区分。
 *
 * 解析规则（对 %D 原文按 ", " 切段后逐段分类）：
 *   "HEAD -> main"   → headBranchName = "main"（同时把 main 补进 branchNames）
 *   "HEAD"（裸的）   → isDetachedHead = true（游离头指针，直接指在提交上）
 *   "tag: v1.0.0"    → tagNames 里加 "v1.0.0"
 *   其余（main / origin/develop ...）→ branchNames 里加原名
 *
 * 为什么能安全地按 ", " 切？git 规定引用名里不允许有空格，
 * 所以 ", " 只可能是引用之间的分隔符，不会误伤名字本身。
 */

/** %D 拆分结果：三个大类各归各位 */
export interface ParsedDecorations {
  /**
   * HEAD 指向的分支名（"HEAD -> main" 里的 main）。
   * null = HEAD 不在本节点上（不是"没有 HEAD"——HEAD 全仓库只有一个，
   * 不在本节点就在别的节点）。
   */
  headBranchName: string | null;
  /** 游离头指针：HEAD 不经分支、直接指在本提交上（checkout 了某个提交） */
  isDetachedHead: boolean;
  /** 分支指针名列表（本地分支 + origin/ 开头的远程分支快照） */
  branchNames: string[];
  /** 标签名列表 */
  tagNames: string[];
}
