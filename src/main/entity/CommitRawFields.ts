/**
 * CommitRawFields.ts —— git log 一条记录切出来的 8 个原始字段（"生肉"接口）
 *
 * 字段顺序与 git-parsers.ts 中的 LOG_FORMAT 一致（NUL 分隔）。
 *
 * 原则：只切分、不加工。字段和占位符一一对应，加工是实体类的职责。
 */

/**
 * git log 一条记录切出来的 8 个原始字段。
 */
export interface CommitRawFields {
  /** %H：完整哈希 */
  hash: string;
  /** %P 原文：父哈希用空格分隔；根提交是空字符串 ""（不是空数组！） */
  parentsRaw: string;
  /** %an：作者名 */
  authorName: string;
  /** %ae：作者邮箱 */
  authorEmail: string;
  /** %aI：作者日期（严格 ISO 字符串） */
  authorDateIso: string;
  /** %D 原文：如 "HEAD -> main, tag: v1.0.0"；没有引用装饰时是空串 */
  decorationsRaw: string;
  /** %s：说明标题行 */
  subject: string;
  /** %b：说明正文（常为空串；可能带末尾换行，保留原样） */
  body: string;
}
