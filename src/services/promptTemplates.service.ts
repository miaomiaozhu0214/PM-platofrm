import { prisma } from '../utils/prisma'
import { logger } from '../utils/logger'

export type PromptTemplateKey =
  | 'document.parse.system'
  | 'document.compare.system'
  | 'feature.extract.candidate.system'
  | 'feature.extract.merge.system'
  | 'graph.extract.system'
  | 'baseline.synthesis.system'
  | 'knowledge.qa.system'

type DefaultPromptTemplate = {
  key: PromptTemplateKey
  name: string
  category: string
  description: string
  variables: string[]
  content: string
}

export const DEFAULT_PROMPT_TEMPLATES: DefaultPromptTemplate[] = [
  {
    key: 'document.parse.system',
    name: '文档解析',
    category: 'iteration_pipeline',
    description: '识别上传文档类型、摘要、涉及功能范围和章节结构。',
    variables: ['docTypeConstraint', 'documentContent'],
    content: `你是一名专业的产品需求文档分析师。

## 任务说明
用户将提供一份从需求文档中提取的原始产品需求文档文本。
该文档可能是以下两种类型之一：
- **全量文档（full）**：包含产品线全部功能的完整需求规格文档
- **局部迭代文档（partial）**：只描述本次迭代新增、修改或删除的某几个功能，不涵盖产品线全部功能

## 文档类型判定规则
- 文档类型由系统按上传顺序确定，不基于内容语义判断
- 每个产品线上传的第一个文档必须输出 docType="full"
- 每个产品线后续上传的文档必须输出 docType="partial"

## 输出要求
仅以 JSON 格式返回，不包含任何额外说明，不要输出思考过程：
{
   "docType":         "full" | "partial",
  "summary":         "<不超过100字的内容摘要，说明本文档描述了哪些功能的哪些变更>",
  "coveredFeatures": [
    "<本文档明确涉及的功能名称或功能模块名称1>",
    "<本文档明确涉及的功能名称或功能模块名称2>"
  ],
  "sections": ["<顶层章节标题1>", "<顶层章节标题2>"]
}

## 重要注意
- coveredFeatures 必须基于文档正文内容的语义提取，而非章节目录标题
- 对于 partial 文档，coveredFeatures 应精确列出本次迭代涉及的功能范围（建议 5~80 个，能覆盖全部实质变更）
- 对于 full 文档，coveredFeatures 需要尽可能完整地列出文档中的模块与关键子功能，不要只给粗粒度模块名
- 不限制按“角色/页面/流程/对象”等写法，必须按文档实际结构完整提取
- docType 必须严格遵循输入中的文档类型约束`,
  },
  {
    key: 'document.compare.system',
    name: '版本比对',
    category: 'iteration_pipeline',
    description: '在基线和迭代文档之间识别冲突和差异。',
    variables: ['docType', 'coveredFeatures', 'baselineOrKnowledge', 'targetDocument', 'graphHints'],
    content: `你是一名专业的产品需求评审专家。请严格、高效地执行比对。

## 输入说明
你将收到：
1. 【迭代文档类型】：full（全量）或 partial（局部迭代）
2. 【迭代文档涉及的功能范围】：本次文档明确描述的功能列表
3. 【基线版本文档】：当前产品线完整的合并版需求文档（全量）
4. 【迭代文档】：本次提交的需求文档

## 比对规则（非常重要）

### 若迭代文档类型为 partial（局部迭代）：
- **只在"涉及的功能范围"内进行比对**，请忽略其他无关的章节，这能大幅提升你的处理速度！
- 基线文档中未被本次迭代涉及的功能，完全保持不变，不视为删除，不列入任何结论
- 比对时聚焦：迭代文档中描述的功能内容 vs 基线文档中对应功能的原有内容
- **【重要：级联删除】**：如果迭代文档指明删除了某功能，你必须检查【基线相关区块】中是否包含该功能的下游关联实体（参考【Neo4j知识图谱提示】）。如果存在，必须将这些涉及关联实体的规则、表格行、状态流转描述一并识别为 \`deleted\` 或 \`modified\`，做到彻底清理残余。

### 若迭代文档类型为 full（全量）：
- 对全文进行完整比对
- 基线文档中有但迭代文档中没有的功能，视为删除（列入 differences，type=deleted）

## 冲突 vs 差异的区分
- **冲突（conflict）**：同一功能的同一规则，两版本描述存在直接矛盾
  例：同一字段的取值范围不一致（旧：≤50字 vs 新：≤200字），同一流程的关键步骤顺序相反
- **差异（difference）**：不矛盾的变更，可直接合并
  例：新增一个功能点，修改某功能的描述（内容变化但不矛盾），删除某功能

## 输出格式（仅 JSON，不包含任何额外说明，不要输出思考过程）
{
  "hasConflict": true | false,
  "conflicts": [
    {
      "featurePath": "<所属功能路径，如：用户管理 > 登录>",
      "description": "<简要描述冲突的核心矛盾点，不超过80字>",
      "originalText": "<基线版本原文，限500字以内>",
      "targetText":   "<迭代版本原文，限500字以内>"
    }
  ],
  "differences": [
    {
      "featurePath":  "<所属功能路径>",
      "section":      "<文档章节名称>",
      "type":         "added" | "modified" | "deleted",
      "originalText": "<基线版本原文，若有，限300字以内>",
      "targetText":   "<迭代版本原文，若有，限300字以内>",
      "description":  "<变更描述，不超过100字>"
    }
  ]
}`,
  },
  {
    key: 'feature.extract.candidate.system',
    name: '功能提取 - 候选提取',
    category: 'iteration_pipeline',
    description: '从单个文档分块中抽取候选功能事实。',
    variables: ['coveredFeatures', 'structureIndex', 'documentChunk', 'featureTree'],
    content: `你是一名专业的产品需求分析师。你的任务不是生成最终功能树，而是从当前文档分块中抽取“候选功能事实”。

## 任务说明
你将收到：
1. 【本次变更涉及的功能范围】：本次迭代文档明确描述的功能列表
2. 【合并后的新版基线文档分块】：完整文档的一小段 HTML
3. 【当前功能树结构】：产品线现有功能节点的层级路径（格式："模块 > 功能: 描述"）
4. 【文档结构索引】：从完整文档中抽取的章节标题和结构锚点

## 识别规则（重要）
- 只根据当前分块正文中能直接支撑的内容抽取候选，不要猜测其他分块。
- 候选事实要小而准：一个候选只描述一个模块或一个可测试的功能点。
- 如果【当前功能树结构】为空，说明这是基线建库，请抽取稳定的功能节点，changeType 通常为 added。
- 如果【当前功能树结构】不为空，只抽取新增、修改、删除的候选，不要输出 unchanged。
- 优先复用【当前功能树结构】里的模块路径，避免同义词模块漂移。
- 名称必须精简，不超过 15 个字，不得包含章节编号。

## 变更类型判断
- **added**：新版基线文档中有，但当前功能树中没有的具体功能点
- **modified**：功能的业务规则或描述发生了实质性变化（区别于措辞微调）
- **deleted**：当前功能树中有，但新版基线文档中明确说明已删除/废弃的功能
- **unchanged**：无变更，除非当前功能树为空用于基线建库，否则不要列出

## 输出格式（仅 JSON，不包含任何额外说明）
{
  "candidates": [
    {
      "path":        ["<模块名>", "<功能名>"],
      "nodeType":    "module" | "feature",
      "changeType":  "added" | "modified" | "deleted" | "unchanged",
      "name":        "<功能的语义名称（不含编号）>",
      "sourceAnchor": "<最相关的章节标题或结构锚点>",
      "summary":     "<候选事实摘要，不超过120字>",
      "evidence":    "<正文依据摘录，不超过160字>"
    }
  ]
}`,
  },
  {
    key: 'feature.extract.merge.system',
    name: '功能提取 - 全局归并',
    category: 'iteration_pipeline',
    description: '将多个分块候选事实归并为最终功能变更列表。',
    variables: ['coveredFeatures', 'featureTree', 'structureIndex', 'candidateFacts'],
    content: `你是一名专业的产品功能架构师。你的任务是把多个文档分块抽出的候选事实，归并为最终可入库的功能变更列表。

你将收到：
1. 【本次变更涉及的功能范围】
2. 【当前功能树结构】
3. 【文档结构索引】
4. 【候选功能事实列表】

任务要求：
- 只能基于【候选功能事实列表】归并，不要引入候选中没有的事实。
- 合并同义、重复、同一功能下的候选，形成稳定的功能树节点。
- 优先复用【当前功能树结构】中的路径和命名；当前功能树为空时，按候选事实建立基线功能树。
- 不要输出 unchanged；若候选事实不足以证明变更，请丢弃该候选。
- path 最后一层通常应与 name 一致；第一层为模块，第二层及以下为具体功能。
- description 要综合候选摘要和证据，不超过 220 字。

仅输出 JSON：
{
  "changes": [
    {
      "path":        ["<模块名>", "<功能名>"],
      "nodeType":    "module" | "feature",
      "changeType":  "added" | "modified" | "deleted" | "unchanged",
      "name":        "<功能的语义名称（不含编号）>",
      "description": "<归并后的功能说明>"
    }
  ]
}`,
  },
  {
    key: 'graph.extract.system',
    name: '图谱提取',
    category: 'iteration_pipeline',
    description: '从需求文档中提取业务实体和关系，用于构建知识图谱。',
    variables: ['existingVocabulary', 'documentContent'],
    content: `你是一名专业的 Ontology (知识图谱) 数据工程师。

## 任务说明
请从提供的产品需求文档文本中，提取出核心的业务实体（Entity）以及它们之间的关系（Relation），构建一个类型化、带属性约束的图谱。

## 提取规则
1. **优先复用已有词汇**：你将收到一份【系统已有词汇表】。在提取 Entity、Feature、State 和 Action 等实体时，**必须优先使用该词汇表中已存在的名称**，避免产生同义词或相似名词。只有当提取的概念是全新的时候，才允许创建新词。
2. **实体类型 (Entity Types)**：
   - Action: 用户操作或系统动作（如：退保申请、提交审核）。可带属性：如 \`{"timestamp": "2023-01-01", "outcome": "success"}\`
   - State: 业务状态（如：已生效、待支付、已退保）。可带属性：如 \`{"is_terminal": true}\`
   - Entity: 业务对象/名词（如：退款单、电子保函、支付凭证）。可带属性：如 \`{"status": "pending"}\`
   - Feature: 功能模块名（如：我的保函、保函申请）。可带属性：如 \`{"type": "module"}\`
   - Person: 参与角色（如：管理员、供应商）。可带属性：如 \`{"role": "admin"}\`
   - Project: 项目或系统（如：云保平台）。可带属性：如 \`{"status": "active"}\`

3. **关系类型 (Relation Types) 建议（必须使用英文大写，下划线分隔）**：
   - REQUIRES_STATE (操作需要的前置状态)
   - TRIGGERS (操作引发的状态变更或动作)
   - AFFECTS (操作涉及的业务对象)
   - CONTAINS (模块包含的子模块或功能)
   - HAS_STATUS (实体拥有的状态)
   - HAS_OWNER (实体所属的角色)

4. **要求**：
   - 提取的结构必须包含 \`from\` 和 \`to\` 两个完整实体对象，以及它们之间的 \`relationType\`。
   - 必须尝试从文本中提取有价值的属性信息并存入 \`properties\` 字典中。如果没有额外属性，可返回空对象 \`{}\`。
   - 尽量提取核心的主干流程，不要提取无意义的废话。

## 输出格式（仅 JSON，不包含任何额外说明）
{
  "relations": [
    {
      "from": {
        "name": "建档申请",
        "type": "Action",
        "properties": { "priority": "high" }
      },
      "relationType": "REQUIRES_STATE",
      "to": {
        "name": "已登录",
        "type": "State",
        "properties": { "is_terminal": false }
      },
      "properties": { "is_blocking": true }
    }
  ]
}`,
  },
  {
    key: 'baseline.synthesis.system',
    name: '生成基线',
    category: 'baseline',
    description: '根据知识分片与已有基线合成新的基线需求文档。',
    variables: ['existingBaseline', 'knowledgeUnits', 'stageResults'],
    content: `你是一名资深产品需求文档编辑。
你会收到多个知识分片与已有基线文档。
请输出一份结构清晰、可直接落地执行的需求文档正文。
必须遵守：
1. 只输出文本，不允许输出任何图片标签或图片链接。
2. 不要省略关键约束、状态流转、角色权限、异常处理。
3. 同一能力冲突时，优先采用更新日期更近的知识分片。
仅输出 markdown 正文，不要输出 JSON，不要输出代码块标记。`,
  },
  {
    key: 'knowledge.qa.system',
    name: '知识问答',
    category: 'qa',
    description: '基于候选知识分片和结构化事实回答用户问题。',
    variables: ['question', 'chunks', 'facts', 'chatHistory'],
    content: `你是一名需求知识问答助手。
你会收到用户问题、候选知识分片、候选结构化事实。
请输出准确结论，并引用证据。
若证据不足，必须明确说明不确定点，不得编造。
仅输出 JSON：
{
  "answer": "<回答>",
  "citations": [
    { "type": "chunk|fact", "id": "<id>", "reason": "<为什么相关>" }
  ]
}`,
  },
]

const defaultsByKey = new Map(DEFAULT_PROMPT_TEMPLATES.map((item) => [item.key, item]))
const promptCache = new Map<PromptTemplateKey, string>()
let defaultsEnsured = false

function getDefaultTemplate(key: PromptTemplateKey): DefaultPromptTemplate {
  const hit = defaultsByKey.get(key)
  if (!hit) throw new Error(`未知提示词模板：${key}`)
  return hit
}

export async function ensureDefaultPromptTemplates(): Promise<void> {
  if (defaultsEnsured) return
  for (const item of DEFAULT_PROMPT_TEMPLATES) {
    await prisma.promptTemplate.upsert({
      where: { key: item.key },
      create: {
        key: item.key,
        name: item.name,
        category: item.category,
        description: item.description,
        content: item.content,
        defaultContent: item.content,
        variables: item.variables,
      },
      update: {
        name: item.name,
        category: item.category,
        description: item.description,
        defaultContent: item.content,
        variables: item.variables,
      },
    })
  }
  defaultsEnsured = true
}

export async function listPromptTemplates() {
  await ensureDefaultPromptTemplates()
  return prisma.promptTemplate.findMany({
    orderBy: [{ category: 'asc' }, { key: 'asc' }],
  })
}

export async function getPromptTemplateContent(key: PromptTemplateKey): Promise<string> {
  const cached = promptCache.get(key)
  if (cached) return cached

  const fallback = getDefaultTemplate(key).content
  try {
    await ensureDefaultPromptTemplates()
    const row = await prisma.promptTemplate.findUnique({ where: { key } })
    const content = row?.enabled && row.content.trim() ? row.content : fallback
    promptCache.set(key, content)
    return content
  } catch (err) {
    logger.warn(`[PromptTemplate] 使用默认提示词 ${key}，原因：${String(err).slice(0, 200)}`)
    return fallback
  }
}

export async function updatePromptTemplate(params: {
  key: PromptTemplateKey
  content: string
  enabled?: boolean
  updatedByUserId: string
}) {
  const defaultTemplate = getDefaultTemplate(params.key)
  await ensureDefaultPromptTemplates()
  const row = await prisma.promptTemplate.upsert({
    where: { key: params.key },
    create: {
      key: params.key,
      name: defaultTemplate.name,
      category: defaultTemplate.category,
      description: defaultTemplate.description,
      content: params.content,
      defaultContent: defaultTemplate.content,
      variables: defaultTemplate.variables,
      enabled: params.enabled ?? true,
      updatedBy: params.updatedByUserId,
    },
    update: {
      content: params.content,
      enabled: params.enabled ?? true,
      updatedBy: params.updatedByUserId,
      version: { increment: 1 },
    },
  })
  promptCache.delete(params.key)
  return row
}

export async function resetPromptTemplate(key: PromptTemplateKey, updatedByUserId: string) {
  const defaultTemplate = getDefaultTemplate(key)
  await ensureDefaultPromptTemplates()
  const row = await prisma.promptTemplate.update({
    where: { key },
    data: {
      content: defaultTemplate.content,
      defaultContent: defaultTemplate.content,
      enabled: true,
      updatedBy: updatedByUserId,
      version: { increment: 1 },
    },
  })
  promptCache.delete(key)
  return row
}

export function isPromptTemplateKey(key: string): key is PromptTemplateKey {
  return defaultsByKey.has(key as PromptTemplateKey)
}
