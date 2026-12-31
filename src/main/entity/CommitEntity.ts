/**
 * CommitEntity.ts —— 提交实体类（"熟肉"，可视化数据的唯一形态）
 *
 * Java 风格：一个文件一个类型，依赖通过文件头 import 引入
 *（相当于 Java 的 import com.xxx.Xxx;）
 *
 * Git 的 NUL 分隔输出由 git-parsers.ts 解析，实体只处理已校验的字段。
 *
 * ============================================================================
 * ★ 父哈希顺序规律（已在本机 remoteGIT_80 仓库实测验证，对可视化布局至关重要）
 * ============================================================================
 *
 * 合并提交的 %P 一定是"先本线，后合入"，这个顺序是 git merge 写提交时
 * 固定死的（它总是把当前 HEAD 排在第一个），不是巧合、不是约定俗成：
 *
 *   第 1 个父（first parent）= 执行 merge 时你所在的分支的上一个提交
 *                             ——"被合并进来的那条主线"，merge 提交继承它的轨道
 *   第 2 个父（second parent）= 被合并过来的那条分支的最新提交（分支尖端）
 *                             ——合入者的末端，从这里回溯就是那条被合并分支的整条链
 *
 * 这个规律对可视化的三个直接用途：
 *   1. 轨道分配：merge 节点画在"第 1 父所在分支"的轨道上（同线延续）；
 *   2. 连线样式：child→p1 画成"本线直连"；child→p2 画成"汇入弧线"。
 *   3. 主线视图：只沿第 1 父回溯 = --first-parent 视角（跳过所有合入支线）。
 *
 * 罕见情况：章鱼合并（octopus merge）一次合入多条分支会有 3+ 个父，
 * 实体层按"数组"设计天然兼容，无需特判。
 */

// 注意：引入"纯类型"必须写 import type——
// type 别名和 interface 编译后不存在，普通的 import 会在运行时去找一个
// 并不存在的导出而报错（实测踩过）；import type 在编译后整个被移除。
import type { CommitHash } from './CommitHash';
import type { IsoDateTimeString } from './IsoDateTimeString';
import type { CommitRawFields } from './CommitRawFields';
import type { ParsedDecorations } from './ParsedDecorations';
import type { CommitDto } from '../../shared/repository-types';

export class CommitEntity {
  // ---------------------------------------------------------------
  // 存储字段（readonly：实体创建后不允许改——git 历史本身就是不可变的，
  // 字段只读可以防止解析完成后被别的代码意外篡改）
  // ---------------------------------------------------------------

  /** 节点唯一标识：完整 40 位哈希。列表管理/查找/连线都靠它 */
  readonly hash: CommitHash;

  /**
   * 父提交哈希数组（%P 已按空格切开）。
   * 设计决定：存数组而不是原始字符串——
   *   - 画连线时直接遍历数组生成 [child, parent] 边，不用再切一次；
   *   - 根提交 = 空数组 []（比空字符串好判断）。
   */
  readonly parentHashes: CommitHash[];

  /** 作者名（%an） */
  readonly authorName: string;
  /** 作者邮箱（%ae） */
  readonly authorEmail: string;

  /**
   * 作者日期（%aI，严格 ISO 字符串）。
   * 设计决定：存字符串不存 Date 对象——
   *   - 严格 ISO 字符串按字典序排序 = 按时间排序，排序时可直接比字符串；
   *   - 需要时间运算时再 Date.parse，转换成本留到真正需要的那一刻。
   */
  readonly authorDateIso: IsoDateTimeString;

  /**
   * 装饰引用原文（%D），如 "HEAD -> main, tag: v1.0.0"。
   * 保留原文用于调试比对；正式数据用下面 4 个拆分好的字段。
   */
  readonly decorationsRaw: string;

  /**
   * HEAD 头指针指向的分支名（%D 里 "HEAD -> main" 的 main）。
   * 设计决定：单字段（不是数组）——HEAD 全仓库只有一个，
   * 只可能挂在某一个节点上。null = HEAD 在别的节点。
   * 游离状态（裸 HEAD）见 isDetachedHead。
   */
  readonly headBranchName: string | null;

  /** 游离头指针标记：HEAD 不经分支、直接指在本提交上 */
  readonly isDetachedHead: boolean;

  /**
   * 分支指针名列表（%D 里除 HEAD 和 tag 外的部分）。
   * 本地分支原名（main），远程分支带 origin/ 前缀（origin/develop）——
   * 前缀就是渲染时区分"本地名牌/远程名牌"的依据。
   * 可能有很多个：多条分支可以指向同一个提交，互不代替。
   */
  readonly branchNames: string[];

  /** 标签名列表（tag: 前缀已剥掉，只剩名字） */
  readonly tagNames: string[];

  /** 说明标题行（%s） */
  readonly subject: string;
  /** 说明正文（%b，可能为空字符串） */
  readonly body: string;

  /**
   * ★ 分支归属：本提交画在"哪条分支的轨道"上（分支名），null = 尚未分析。
   *
   * 为什么解析命令输出时填不了：git 的提交对象【不记录】"我属于哪条分支"，
   * 归属只能由"分支尖端沿父链回溯"推算——必须先拿到全部实体才能算。
   * 所以它是本类唯一一个非 readonly 字段，
   * 约定：只允许 assignOwnerBranches() 写一次，其他代码只读。
   */
  ownerBranchName: string | null = null;

  // ---------------------------------------------------------------
  // 私有构造器：外面不能 new，只能走 static fromRawFields 工厂，
  // 保证"进入列表的实体一定经过了统一解析"，字段永远合法。
  //（这是 Java 实体类的常见套路，TS 完全同款）
  // ---------------------------------------------------------------
  private constructor(raw: CommitRawFields) {
    this.hash = raw.hash;
    this.parentHashes = CommitEntity.splitParents(raw.parentsRaw);
    this.authorName = raw.authorName;
    this.authorEmail = raw.authorEmail;
    this.authorDateIso = raw.authorDateIso;
    this.decorationsRaw = raw.decorationsRaw;
    // %D 拆分：解析在构造时一次做完，进列表的实体引用信息都是结构化的
    const parsed: ParsedDecorations = CommitEntity.splitDecorations(raw.decorationsRaw);
    this.headBranchName = parsed.headBranchName;
    this.isDetachedHead = parsed.isDetachedHead;
    this.branchNames = parsed.branchNames;
    this.tagNames = parsed.tagNames;
    this.subject = raw.subject;
    this.body = raw.body;
  }

  // ---------------------------------------------------------------
  // 派生属性（getter）：不占存储、每次现算。
  // 好处：永远和 parentHashes 一致，不会出现"isMerge 存了 true
  // 但 parentHashes 只有 1 个"这种自相矛盾的数据。
  // ---------------------------------------------------------------

  /** 7 位短哈希：日志和 tooltip 里显示用 */
  get shortHash(): string {
    return this.hash.slice(0, 7);
  }

  /** 父提交数量：0 = 根提交，1 = 普通，2 = 合并 */
  get parentCount(): number {
    return this.parentHashes.length;
  }

  /** 是否合并提交 → 画布上渲染成"白底大节点" */
  get isMerge(): boolean {
    return this.parentHashes.length >= 2;
  }

  /** 是否根提交 → 画布上最左端的起点 */
  get isRoot(): boolean {
    return this.parentHashes.length === 0;
  }

  /**
   * 第 1 父：merge 时"所在分支"的上一个提交（本线延续）。
   * 规律依据见文件头部"父哈希顺序规律"。
   * 普通提交只有这一个父；根提交返回 null。
   */
  get firstParentHash(): CommitHash | null {
    return this.parentHashes.length >= 1 ? this.parentHashes[0] : null;
  }

  /**
   * 第 2 父：被合并进来的分支的尖端（合入者末端）。
   * 只有合并提交才有；普通提交/根提交返回 null。
   * 可视化里从它沿"第 1 父链"回溯，就能还原被合并分支的整条轨道。
   */
  get secondParentHash(): CommitHash | null {
    return this.parentHashes.length >= 2 ? this.parentHashes[1] : null;
  }

  /**
   * HEAD 是否停在本节点上（两种情况算数：挂在分支上，或游离直指）。
   * 画布渲染时：全列表里 isHead 为 true 的节点最多只有一个，
   * 名牌渲染器给它加"当前位置"高亮标记即可。
   */
  get isHead(): boolean {
    return this.headBranchName !== null || this.isDetachedHead;
  }

  /**
   * JSON 序列化钩子：JSON.stringify 遇到本类实例时自动调用。
   * 必须写这个——getter 派生属性（isMerge/isRoot 等）不在实例自身属性上，
   * 不加钩子的话 stringify 会把它们全漏掉，打印出来的 JSON 缺胳膊少腿。
   */
  toJSON(): CommitDto {
    return {
      hash: this.hash,
      shortHash: this.shortHash,
      parentHashes: this.parentHashes,
      parentCount: this.parentCount,
      isMerge: this.isMerge,
      isRoot: this.isRoot,
      firstParentHash: this.firstParentHash,
      secondParentHash: this.secondParentHash,
      authorName: this.authorName,
      authorEmail: this.authorEmail,
      authorDateIso: this.authorDateIso,
      ownerBranchName: this.ownerBranchName,
      branchNames: this.branchNames,
      tagNames: this.tagNames,
      headBranchName: this.headBranchName,
      isDetachedHead: this.isDetachedHead,
      isHead: this.isHead,
      subject: this.subject,
      body: this.body,
    };
  }

  /** 字段已由 parseLog 校验；在实体内派生父链、引用和图节点属性。 */
  static fromRawFields(raw: CommitRawFields): CommitEntity {
    return new CommitEntity(raw);
  }

  // ---------------------------------------------------------------
  // 分支归属分析（owner）：命令输出的数据到此"齐活"——
  // %P 出父链、%D 出分支尖端，归属由本方法沿图推算，无需改取数命令。
  // ---------------------------------------------------------------

  /**
   * 给每个实体填 ownerBranchName（轨道归属，恰好一个分支名或 null）。
   *
   * 算法（沿"第 1 父链"从分支尖端往回刷）：
   *   1. 建哈希索引 Map<hash, entity>，O(1) 找"哈希 → 实体"；
   *   2. 对每个分支尖端（branchNames 非空的实体）逐条分支处理：
   *      从尖端开始沿 firstParentHash 一路往回，
   *      把沿途"还没有归属"的节点都刷成这条分支名；
   *   3. 碰到已有归属的节点就停——先到先得，
   *      共享历史（如各分支共用的根段）归先处理的分支，不抢轨道。
   *
   * 合并提交为什么天然正确：merge 的 firstParentHash 指向本线
   * （父顺序规律，见文件头），所以 merge 节点总会被"本线分支"刷到；
   * 被合并分支那条链由它自己的分支尖端刷色，两边互不干扰。
   *
   * 边界情况：被合并后删掉分支的，那条链的节点没人刷（保持 null），
   * 布局层可把 null 轨道显示为"匿名支线"，不影响图的正确性。
   */
  static assignOwnerBranches(entities: CommitEntity[], previous: readonly CommitDto[] = []): void {
    // 第 1 步：建哈希索引，后面沿父链走时 O(1) 定位实体
    const byHash: Map<CommitHash, CommitEntity> = new Map();
    for (const entity of entities) {
      byHash.set(entity.hash, entity);
    }

    function follow(cursor: CommitEntity | undefined, branchName: string): void {
      while (cursor && cursor.ownerBranchName === null) {
        cursor.ownerBranchName = branchName;
        cursor = cursor.firstParentHash ? byHash.get(cursor.firstParentHash) : undefined;
      }
    }
    // 先续上已加载部分跨页的第一父链。只写本页，不改动旧 DTO。
    for (const child of previous) {
      if (child.firstParentHash && child.ownerBranchName) {
        follow(byHash.get(child.firstParentHash), child.ownerBranchName);
      }
    }
    for (const tip of entities) {
      for (const branchName of tip.branchNames) follow(tip, branchName);
    }
  }

  // ---------------------------------------------------------------
  // 内部工具
  // ---------------------------------------------------------------

  /**
   * %P 原文 → 父哈希数组。
   * 根提交的 %P 是空串 ""，split(' ') 会得到 [''] 这种假元素，
   * 所以先判空再切，保证根提交拿到的是真正的空数组 []。
   */
  private static splitParents(parentsRaw: string): CommitHash[] {
    if (parentsRaw === '') {
      return [];
    }
    const hashes: CommitHash[] = parentsRaw.split(' ');
    return hashes;
  }

  /**
   * %D 原文 → 结构化引用信息（三个大类，见 ParsedDecorations.ts 注释）。
   * 分类依据逐段判断前缀，顺序不能乱：先认 HEAD，再认 tag:，剩下的全是分支指针。
   */
  private static splitDecorations(decorationsRaw: string): ParsedDecorations {
    // 初始结果：HEAD 相关为空，数组为空 —— 对应"该提交没有任何引用装饰"
    const result: ParsedDecorations = {
      headBranchName: null,
      isDetachedHead: false,
      branchNames: [],
      tagNames: [],
    };
    if (decorationsRaw === '') {
      return result;
    }

    // 按引用分隔符切段（引用名无空格，", " 一定是分隔符）
    const pieces: string[] = decorationsRaw.split(', ');
    for (const piece of pieces) {
      if (piece.startsWith('HEAD -> ')) {
        // 情形1：HEAD 经由分支指向本节点。
        // 注意：本地分支名只在这里出现（HEAD -> develop），不会重复出现在
        // 装饰列表里，所以必须把它同时补进 branchNames——否则"没推送过的
        // 本地分支"（只有 HEAD -> xxx 装饰）尖端节点 branchNames 会是空的，
        // 后续归属分析会漏掉整条链（实测 remoteGIT_80 踩过）。
        const branchName: string = piece.slice('HEAD -> '.length);
        result.headBranchName = branchName;
        result.branchNames.push(branchName);
      } else if (piece === 'HEAD') {
        // 情形2：游离头指针，直接指在本提交上
        result.isDetachedHead = true;
      } else if (piece.startsWith('tag: ')) {
        // 情形3：标签引用，剥掉 "tag: " 前缀只留名字
        result.tagNames.push(piece.slice('tag: '.length));
      } else {
        // 情形4：分支指针（本地 main / 远程 origin/xxx 原样保留前缀）
        result.branchNames.push(piece);
      }
    }
    return result;
  }
}
