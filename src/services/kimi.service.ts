// src/services/kimi.service.ts
/**
 * Kimi K2.5 API 分步调用服务
 *
 * 核心设计原则：
 * 1. 迭代文档只描述"本次变更的功能"，不是完整基线文档的副本
 *    → Step1 明确识别文档性质（全量/局部迭代）
 *    → Step2 比对时以"迭代文档涉及的功能范围"为边界，不将未提及功能视为删除
 *    → Step4 功能变更识别基于内容语义，而非目录标题
 *
 * 2. 每步独立请求，低温输出，失败即停，记录 ai_tasks 便于排查
 *
 * 步骤:
 *   Step 1  - parse:   文档解析（识别文档类型：全量 / 局部迭代，提取涉及功能范围）
 *   Step 2  - compare: 版本比对（只在迭代文档涉及的功能范围内比对，识别冲突 vs 差异）
 *   Step 3  - merge:   合并生成新版基线文档 HTML（无冲突时）
 *   Step 3b - merge:   冲突解决后合并
 *   Step 4  - extract: 从合并后的完整基线文档中提取功能树变更（语义识别，非目录）
 */

import OpenAI from 'openai'
import { logger } from '../utils/logger'
import type {
  ParseResult,
  CompareResult,
  MergeResult,
  ExtractResult,
  DifferenceDto,
  FeatureChangeDto,
} from '../types'

// ─── Kimi 客户端初始化 ───────────────────────────────────────────────────────

const kimiClient = new OpenAI({
  apiKey: process.env.KIMI_API_KEY!,
  baseURL: process.env.KIMI_BASE_URL || 'https://api.moonshot.cn/v1',
  timeout: Number(process.env.KIMI_TIMEOUT_MS) || 180_000,
  maxRetries: 0, // 重试由 BullMQ 层控制，此处不重试避免双倍超时
})

const MODEL = process.env.KIMI_MODEL || 'kimi-k2-5'

// 输入字符上限（扩展至 200k，按场景分配）
const MAX_CHARS_SINGLE    = 200_000  // 单文档最大字符数
const MAX_CHARS_BASELINE  = 100_000  // 比对/合并时基线文档最大字符数
const MAX_CHARS_TARGET    =  80_000  // 比对时迭代文档最大字符数
const MAX_CHARS_MERGE_BASE = 120_000 // 合并时基线最大字符数

// ─── 内部工具 ────────────────────────────────────────────────────────────────

/**
 * 调用 Kimi，要求返回纯 JSON，自动剥离 markdown 代码块包裹
 */
async function callKimiJson<T>(
  systemPrompt: string,
  userContent: string,
  taskName: string,
): Promise<T> {
  logger.info(`[Kimi] ▶ ${taskName} 开始，输入长度=${userContent.length}`)
  const t0 = Date.now()

  const response = await kimiClient.chat.completions.create({
    model: MODEL,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user',   content: userContent },
    ],
    temperature: 0.1,
  })

  const raw = response.choices[0]?.message?.content ?? ''
  logger.info(`[Kimi] ✔ ${taskName} 完成，耗时=${Date.now() - t0}ms，输出长度=${raw.length}`)

  // 剥离 ```json ... ``` 或 ``` ... ```
  const jsonStr = raw
    .replace(/^```(?:json)?\s*/im, '')
    .replace(/\s*```\s*$/m, '')
    .trim()

  try {
    return JSON.parse(jsonStr) as T
  } catch (e) {
    logger.error(`[Kimi] ${taskName} JSON 解析失败，原始输出前500字：\n${raw.slice(0, 500)}`)
    throw new Error(`${taskName} 返回内容无法解析为 JSON：${String(e)}`)
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Step 1: 文档解析
// 识别文档是"完整基线文档"还是"局部迭代文档"，提取涉及功能范围
// ─────────────────────────────────────────────────────────────────────────────

const PARSE_SYSTEM = `你是一名专业的产品需求文档分析师。

## 任务说明
用户将提供一份从 Word/PDF 中提取的原始产品需求文档文本。
该文档可能是以下两种类型之一：
- **全量文档（full）**：包含产品线全部功能的完整需求规格文档
- **局部迭代文档（partial）**：只描述本次迭代新增、修改或删除的某几个功能，不涵盖产品线全部功能

## 识别方法（必须基于内容语义，而非目录标题）
判断文档类型时，请阅读文档正文内容：
- 若文档正文大量描述"背景/目标/整体架构/全部功能列表"等，通常为 full
- 若文档正文只针对某几个特定功能点进行说明（如"本期新增XXX功能""优化YYY流程""删除ZZZ模块"），通常为 partial
- 若文档有明确的版本号/迭代号/Sprint 标识且内容聚焦，通常为 partial

## 输出要求
仅以 JSON 格式返回，不包含任何额外说明：
{
  "docType":         "full" | "partial",
  "content":         "<规整后的完整文档文本：保留原始内容和层级结构，去除页眉/页脚/水印等噪声>",
  "summary":         "<不超过100字的内容摘要，说明本文档描述了哪些功能的哪些变更>",
  "coveredFeatures": [
    "<本文档明确涉及的功能名称或功能模块名称1>",
    "<本文档明确涉及的功能名称或功能模块名称2>"
  ],
  "sections": ["<顶层章节标题1>", "<顶层章节标题2>"]
}

## 重要注意
- coveredFeatures 必须基于文档正文内容的语义提取，而非章节目录标题
- 对于 partial 文档，coveredFeatures 应精确列出本次迭代涉及的功能范围（可为2~20个）
- 对于 full 文档，coveredFeatures 列出主要模块名称即可`

export async function parseDocumentContent(rawText: string): Promise<ParseResult> {
  const userContent = `请解析以下文档内容：\n\n${rawText.slice(0, MAX_CHARS_SINGLE)}`
  return callKimiJson<ParseResult>(PARSE_SYSTEM, userContent, 'Step1-文档解析')
}

// ─────────────────────────────────────────────────────────────────────────────
// Step 2: 版本比对与冲突检测
// 关键：partial 文档只在其 coveredFeatures 范围内比对，不将未提及功能视为删除
// ─────────────────────────────────────────────────────────────────────────────

const COMPARE_SYSTEM = `你是一名专业的产品需求评审专家。

## 输入说明
你将收到：
1. 【迭代文档类型】：full（全量）或 partial（局部迭代）
2. 【迭代文档涉及的功能范围】：本次文档明确描述的功能列表
3. 【基线版本文档】：当前产品线完整的合并版需求文档（全量）
4. 【迭代文档】：本次提交的需求文档

## 比对规则（非常重要）

### 若迭代文档类型为 partial（局部迭代）：
- **只在"涉及的功能范围"内进行比对**
- 基线文档中未被本次迭代涉及的功能，完全保持不变，不视为删除，不列入任何结论
- 比对时聚焦：迭代文档中描述的功能内容 vs 基线文档中对应功能的原有内容

### 若迭代文档类型为 full（全量）：
- 对全文进行完整比对
- 基线文档中有但迭代文档中没有的功能，视为删除（列入 differences，type=deleted）

## 冲突 vs 差异的区分
- **冲突（conflict）**：同一功能的同一规则，两版本描述存在直接矛盾
  例：同一字段的取值范围不一致（旧：≤50字 vs 新：≤200字），同一流程的关键步骤顺序相反
- **差异（difference）**：不矛盾的变更，可直接合并
  例：新增一个功能点，修改某功能的描述（内容变化但不矛盾），删除某功能

## 输出格式（仅 JSON，不包含任何额外说明）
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
}`

export async function compareDocuments(
  baselineContent: string,
  targetContent: string,
  parseResult: ParseResult,
): Promise<CompareResult> {
  const coveredFeaturesText =
    parseResult.coveredFeatures.length > 0
      ? parseResult.coveredFeatures.map((f, i) => `${i + 1}. ${f}`).join('\n')
      : '（未明确列出，请根据文档内容判断）'

  const userContent = [
    `【迭代文档类型】${parseResult.docType === 'full' ? 'full（全量文档）' : 'partial（局部迭代文档）'}`,
    `\n\n【迭代文档涉及的功能范围】\n${coveredFeaturesText}`,
    `\n\n【基线版本文档】\n${baselineContent.slice(0, MAX_CHARS_BASELINE)}`,
    `\n\n---分隔线---\n\n【迭代文档】\n${targetContent.slice(0, MAX_CHARS_TARGET)}`,
  ].join('')

  return callKimiJson<CompareResult>(COMPARE_SYSTEM, userContent, 'Step2-版本比对')
}

// ─────────────────────────────────────────────────────────────────────────────
// Step 3: 无冲突自动合并
// 将 differences 合并进基线文档，生成新版完整基线 HTML
// ─────────────────────────────────────────────────────────────────────────────

const MERGE_SYSTEM = `你是一名专业的技术文档编辑。

## 任务说明
你将收到：
1. 【迭代文档类型】：full 或 partial
2. 【基线版本文档】：当前产品线的完整需求文档
3. 【差异变更列表】：本次迭代需要合并入基线的变更（JSON 格式）

## 合并规则
- 按照差异变更列表，将变更精确合并入基线文档对应的功能章节
- added：在基线文档相关章节末尾或合适位置插入新内容
- modified：用新内容替换基线文档中对应的旧内容
- deleted：从基线文档中移除对应内容
- **差异列表之外的所有内容必须完整保留，不得修改**
- 合并后文档应结构清晰、无重复、逻辑完整

## 输出格式
输出格式为 HTML 富文本，支持：h1/h2/h3、p、ul/ol/li、table/tr/td、strong/em

仅以 JSON 格式返回：
{
  "mergedContent": "<完整新版基线文档 HTML 字符串>"
}`

export async function mergeDocuments(
  baselineContent: string,
  differences: DifferenceDto[],
  docType: 'full' | 'partial' = 'partial',
): Promise<MergeResult> {
  const userContent = [
    `【迭代文档类型】${docType}`,
    `\n\n【基线版本文档】\n${baselineContent.slice(0, MAX_CHARS_MERGE_BASE)}`,
    `\n\n【差异变更列表】\n${JSON.stringify(differences, null, 2)}`,
  ].join('')

  return callKimiJson<MergeResult>(MERGE_SYSTEM, userContent, 'Step3-文档合并')
}

// ─────────────────────────────────────────────────────────────────────────────
// Step 3b: 冲突解决后合并
// ─────────────────────────────────────────────────────────────────────────────

const MERGE_AFTER_CONFLICT_SYSTEM = `你是一名专业的技术文档编辑。

## 任务说明
你将收到：
1. 【迭代文档类型】：full 或 partial
2. 【基线版本文档】：当前产品线的完整需求文档
3. 【冲突解决方案列表】：每条冲突及产品经理填写的最终合并结论（JSON）
4. 【无冲突差异列表】：可直接合并的差异（JSON）

## 合并规则
- 对于每条冲突：用产品经理填写的"合并结论（resolutionText）"替换基线文档中对应的旧内容
- 对于无冲突差异：按差异描述精确合并
- **未在上述列表中的所有内容必须完整保留**

## 输出格式
仅以 JSON 格式返回：
{
  "mergedContent": "<完整新版基线文档 HTML 字符串>"
}`

export async function mergeAfterConflictResolution(
  baselineContent: string,
  resolutions: Array<{ featurePath?: string; description: string; resolutionText: string }>,
  differences: DifferenceDto[],
  docType: 'full' | 'partial' = 'partial',
): Promise<MergeResult> {
  const userContent = [
    `【迭代文档类型】${docType}`,
    `\n\n【基线版本文档】\n${baselineContent.slice(0, MAX_CHARS_MERGE_BASE)}`,
    `\n\n【冲突解决方案列表】\n${JSON.stringify(resolutions, null, 2)}`,
    `\n\n【无冲突差异列表】\n${JSON.stringify(differences, null, 2)}`,
  ].join('')

  return callKimiJson<MergeResult>(MERGE_AFTER_CONFLICT_SYSTEM, userContent, 'Step3b-冲突后合并')
}

// ─────────────────────────────────────────────────────────────────────────────
// Step 4: 功能库变更提取
// 基于语义内容识别功能变更，而非依赖章节目录名称
// ─────────────────────────────────────────────────────────────────────────────

const EXTRACT_SYSTEM = `你是一名专业的产品功能分析师。

## 任务说明
你将收到：
1. 【本次变更涉及的功能范围】：本次迭代文档明确描述的功能列表
2. 【合并后的新版基线文档】：包含本次迭代所有变更的完整产品需求文档（HTML 格式）
3. 【当前功能树结构】：产品线现有功能节点的层级路径（格式："模块 > 功能: 描述"）

## 识别规则（重要）

### 基于内容语义识别，而非目录标题
- 功能节点的识别依据是文档**正文内容描述**，而非章节标题或目录编号
- 例：章节标题"3.2 优化登录体验"，正文内容描述了"新增短信验证码登录"和"修改密码强度要求"两个具体功能点，应提取为两个独立的功能节点
- 粒度：功能节点应为具体的、可测试的功能点，避免过于笼统（如"用户管理优化"）

### 变更类型判断
- **added**：新版基线文档中有，但当前功能树中没有的具体功能点
- **modified**：功能的业务规则或描述发生了实质性变化（区别于措辞微调）
- **deleted**：当前功能树中有，但新版基线文档中明确说明已删除/废弃的功能
- **unchanged**：无变更，**不要列出**

### 范围限定
- 只分析"本次变更涉及的功能范围"内的节点
- 范围外的节点视为 unchanged，一律不列出

### 功能树层级规范
- 第一层（nodeType: "module"）：功能模块，如"用户管理""支付流程""消息中心"
- 第二层及以下（nodeType: "feature"）：具体功能点，如"短信验证码登录""订单超时自动取消"
- path 使用语义名称，不包含章节编号（如用"登录"而非"3.1 登录"）

## 输出格式（仅 JSON，不包含任何额外说明）
{
  "changes": [
    {
      "path":        ["<模块名>", "<功能名>"],
      "nodeType":    "module" | "feature",
      "changeType":  "added" | "modified" | "deleted",
      "name":        "<功能的语义名称（不含编号）>",
      "description": "<从文档正文提取的详细功能描述，不超过300字>"
    }
  ]
}`

export async function extractFeatureChanges(
  mergedContent: string,
  featureTreeSummary: string,
  coveredFeatures: string[] = [],
): Promise<ExtractResult> {
  const coveredText =
    coveredFeatures.length > 0
      ? coveredFeatures.map((f, i) => `${i + 1}. ${f}`).join('\n')
      : '（请根据文档内容自行判断变更范围）'

  const userContent = [
    `【本次变更涉及的功能范围】\n${coveredText}`,
    `\n\n【合并后的新版基线文档】\n${mergedContent.slice(0, MAX_CHARS_SINGLE)}`,
    `\n\n【当前功能树结构】\n${featureTreeSummary.slice(0, 20_000)}`,
  ].join('')

  interface RawChange {
    path: string[]
    nodeType: string
    changeType: string
    name: string
    description: string
  }

  const raw = await callKimiJson<{ changes: RawChange[] }>(
    EXTRACT_SYSTEM,
    userContent,
    'Step4-功能变更提取',
  )

  const changes: FeatureChangeDto[] = raw.changes.map((c) => ({
    path: c.path,
    nodeType: (c.nodeType as 'module' | 'feature') ?? 'feature',
    type: c.changeType as any,
    name: c.name,
    description: c.description,
  }))

  return { changes }
}
