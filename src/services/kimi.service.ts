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
 *   Step 4  - extract: 从合并后的完整基线文档中提取功能树变更（语义识别，非目录）
 */

import OpenAI, { toFile } from 'openai'
import { logger } from '../utils/logger'
import type {
  ParseResult,
  CompareResult,
  CompareKnowledgeChunk,
  ExtractResult,
  DifferenceDto,
  FeatureChangeDto,
  OntologyRelation,
} from '../types'

// ─── Kimi 客户端初始化 ───────────────────────────────────────────────────────

const kimiClient = new OpenAI({
  apiKey: process.env.KIMI_API_KEY!,
  baseURL: process.env.KIMI_BASE_URL || 'https://api.moonshot.cn/v1',
  timeout: Number(process.env.KIMI_TIMEOUT_MS) || 600_000, // 增加到 10 分钟以避免网关超时
  maxRetries: 1, // 增加1次内部重试
})

// 添加单独的文件上传客户端，使用正确的接口地址
const kimiFileClient = new OpenAI({
  apiKey: process.env.KIMI_API_KEY!,
  baseURL: 'https://api.moonshot.cn/v1', // 强制使用官方 API 地址进行文件上传，不要带 /files
  timeout: Number(process.env.KIMI_TIMEOUT_MS) || 600_000, // 增加到 10 分钟以避免网关超时
  maxRetries: 1, // 增加1次内部重试
})

const MODEL = process.env.KIMI_MODEL || 'kimi-k2.5'

// 输入字符上限（根据 Moonshot 官方限制，建议单次请求上下文不要超过 100k~128k token，约合 15万-20万 中文字符）
// 为了避免 504 网关超时，我们将单次发送给大模型的字符数严格控制在安全范围内
const MAX_CHARS_SINGLE    = 150_000  // 单文档最大字符数 (约10万Token)
const MAX_CHARS_BASELINE  = 150_000  // 比对时基线文档最大字符数 (约10万Token)
const MAX_CHARS_TARGET    = 100_000  // 比对时迭代文档最大字符数

// ─── 文件上传与获取 ─────────────────────────────────────────────────────────────

/**
 * 上传文件到 Kimi Files API
 * @param fileBuffer 文件 Buffer
 * @param fileName 文件名
 * @returns file_id
 */
export async function uploadFile(fileBuffer: Buffer, fileName: string): Promise<string> {
  logger.info(`[Kimi] 开始上传文件: ${fileName}, size=${fileBuffer.length}`)
  try {
    const file = await toFile(fileBuffer, fileName)
    const response = await kimiFileClient.files.create({
      file,
      purpose: 'file-extract' as any, // Moonshot 专用 purpose
    })
    logger.info(`[Kimi] 文件上传成功: ${response.id}`)
    return response.id
  } catch (e: any) {
    logger.error(`[Kimi] 文件上传失败: ${String(e)} - Status: ${e?.status} - Data: ${JSON.stringify(e?.response?.data || {})}`)
    throw new Error(`Kimi 文件上传失败: ${String(e)}`)
  }
}

/**
 * 获取 Kimi 文件内容
 * @param fileId Kimi file_id
 * @returns 文件文本内容
 */
export async function getFileContent(fileId: string): Promise<string> {
  logger.info(`[Kimi] 获取文件内容: ${fileId}`)
  try {
    const response = await kimiFileClient.files.content(fileId)
    const rawContent = await response.text()
    logger.info(`[Kimi] 获取文件内容成功, 原始长度=${rawContent.length}`)
    
    // Moonshot files.content 可能返回 JSON 格式 {"content": "..."}
    try {
      const parsed = JSON.parse(rawContent)
      if (parsed && typeof parsed.content === 'string') {
        return parsed.content
      }
    } catch (e) {
      // 并非 JSON 格式，忽略并直接返回原文
    }
    
    return rawContent
  } catch (e) {
    logger.error(`[Kimi] 获取文件内容失败: ${String(e)}`)
    throw new Error(`Kimi 获取文件内容失败: ${String(e)}`)
  }
}

// ─── 内部工具 ────────────────────────────────────────────────────────────────

/**
 * 调用 Kimi，要求返回纯 JSON，自动剥离 markdown 代码块包裹
 */
async function callKimiJson<T>(
  systemPrompt: string,
  userContent: string,
  taskName: string,
  overrideTemperature?: number,
  diagnosticMeta?: Record<string, unknown>,
): Promise<T> {
  const t0 = Date.now()
  const temperature = overrideTemperature ?? Number(process.env.KIMI_TEMPERATURE || 0.1)
  const finalTemperature = MODEL === 'kimi-k2.5' ? 1 : temperature
  logger.info(
    `[KimiDiag] request ${JSON.stringify({
      taskName,
      model: MODEL,
      requestChars: userContent.length,
      temperature: finalTemperature,
      ...diagnosticMeta,
    })}`,
  )

  let raw = ''
  let responseDoneAt = 0
  try {
    const response = await kimiClient.chat.completions.create({
      model: MODEL,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userContent },
      ],
      temperature: finalTemperature,
    })
    responseDoneAt = Date.now()
    raw = response.choices[0]?.message?.content ?? ''
    logger.info(
      `[KimiDiag] response ${JSON.stringify({
        taskName,
        model: MODEL,
        elapsedMs: responseDoneAt - t0,
        receivedRawChars: raw.length,
      })}`,
    )
  } catch (e: any) {
    const status = e?.status ?? e?.response?.status ?? null
    const code = e?.code ?? null
    const phase = 'before_response'
    logger.error(
      `[KimiDiag] failed ${JSON.stringify({
        taskName,
        model: MODEL,
        timeoutPhase: phase,
        elapsedMs: Date.now() - t0,
        requestChars: userContent.length,
        status,
        code,
        message: String(e),
        ...diagnosticMeta,
      })}`,
    )
    throw new Error(`[${phase}] ${taskName} 请求失败：${String(e)}`)
  }

  const jsonStr = raw
    .replace(/^```(?:json)?\s*/im, '')
    .replace(/\s*```\s*$/m, '')
    .trim()

  try {
    const parsed = JSON.parse(jsonStr) as T
    return parsed
  } catch (e) {
    logger.error(
      `[KimiDiag] failed ${JSON.stringify({
        taskName,
        model: MODEL,
        timeoutPhase: 'after_response_parse',
        elapsedMs: responseDoneAt - t0,
        receivedRawChars: raw.length,
        rawPreview: raw.slice(0, 500),
      })}`,
    )
    if (raw.includes('504 Gateway Time-out') || raw.includes('<html>')) {
      throw new Error(`[after_response_parse] ${taskName} API 网关超时 (504 Gateway Time-out)，请重试。`)
    }

    throw new Error(`[after_response_parse] ${taskName} 返回内容无法解析为 JSON：${String(e)}`)
  }
}

async function callKimiText(
  systemPrompt: string,
  userContent: string,
  taskName: string,
  overrideTemperature?: number,
  diagnosticMeta?: Record<string, unknown>,
): Promise<string> {
  const t0 = Date.now()
  const temperature = overrideTemperature ?? Number(process.env.KIMI_TEMPERATURE || 0.1)
  const finalTemperature = MODEL === 'kimi-k2.5' ? 1 : temperature
  logger.info(
    `[KimiDiag] request ${JSON.stringify({
      taskName,
      model: MODEL,
      requestChars: userContent.length,
      temperature: finalTemperature,
      ...diagnosticMeta,
    })}`,
  )

  let raw = ''
  let responseDoneAt = 0
  try {
    const response = await kimiClient.chat.completions.create({
      model: MODEL,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userContent },
      ],
      temperature: finalTemperature,
    })
    responseDoneAt = Date.now()
    raw = response.choices[0]?.message?.content ?? ''
    logger.info(
      `[KimiDiag] response ${JSON.stringify({
        taskName,
        model: MODEL,
        elapsedMs: responseDoneAt - t0,
        receivedRawChars: raw.length,
      })}`,
    )
  } catch (e: any) {
    const status = e?.status ?? e?.response?.status ?? null
    const code = e?.code ?? null
    const phase = 'before_response'
    logger.error(
      `[KimiDiag] failed ${JSON.stringify({
        taskName,
        model: MODEL,
        timeoutPhase: phase,
        elapsedMs: Date.now() - t0,
        requestChars: userContent.length,
        status,
        code,
        message: String(e),
        ...diagnosticMeta,
      })}`,
    )
    throw new Error(`[${phase}] ${taskName} 请求失败：${String(e)}`)
  }

  const text = raw
    .replace(/^```(?:markdown|md|text)?\s*/im, '')
    .replace(/\s*```\s*$/m, '')
    .trim()

  if (!text) {
    logger.error(
      `[KimiDiag] failed ${JSON.stringify({
        taskName,
        model: MODEL,
        timeoutPhase: 'after_response_parse',
        elapsedMs: responseDoneAt - t0,
        receivedRawChars: raw.length,
        rawPreview: raw.slice(0, 500),
      })}`,
    )
    throw new Error(`[after_response_parse] ${taskName} 返回空内容`)
  }
  if (raw.includes('504 Gateway Time-out') || raw.includes('<html>')) {
    throw new Error(`[after_response_parse] ${taskName} API 网关超时 (504 Gateway Time-out)，请重试。`)
  }
  return text
}

function isRetryableKimiError(err: unknown): boolean {
  const msg = String(err).toLowerCase()
  return (
    msg.includes('504') ||
    msg.includes('gateway time-out') ||
    msg.includes('gateway timeout') ||
    msg.includes('429') ||
    msg.includes('overloaded') ||
    msg.includes('before_response')
  )
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function callKimiTextWithRetry(
  systemPrompt: string,
  userContent: string,
  taskName: string,
  overrideTemperature: number | undefined,
  diagnosticMeta: Record<string, unknown> | undefined,
  maxAttempts: number,
  baseDelayMs: number,
): Promise<string> {
  let lastErr: unknown
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await callKimiText(systemPrompt, userContent, taskName, overrideTemperature, {
        ...diagnosticMeta,
        attempt,
        maxAttempts,
      })
    } catch (err) {
      lastErr = err
      const retryable = isRetryableKimiError(err)
      if (!retryable || attempt >= maxAttempts) break
      const delay = baseDelayMs * Math.pow(2, attempt - 1)
      logger.warn(
        `[KimiDiag] retry ${JSON.stringify({
          taskName,
          attempt,
          maxAttempts,
          delayMs: delay,
          reason: String(err).slice(0, 200),
        })}`,
      )
      await sleep(delay)
    }
  }
  throw lastErr
}

function normalizeForMatch(text: string): string {
  return (text || '').replace(/\s+/g, '').toLowerCase()
}

function uniqLimit(values: string[], limit: number): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of values) {
    const v = (raw || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()
    if (!v) continue
    const key = normalizeForMatch(v)
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(v)
    if (out.length >= limit) break
  }
  return out
}

function buildStructureIndex(content: string): { titles: string[]; anchors: string[] } {
  const titles: string[] = []
  const titleRegex = /<h[1-4][^>]*>([\s\S]*?)<\/h[1-4]>/gi
  let titleMatch: RegExpExecArray | null
  while ((titleMatch = titleRegex.exec(content)) !== null) {
    const t = titleMatch[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()
    if (t) titles.push(t)
  }

  const plain = content
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')

  const anchors: string[] = []
  const featureRegex = /[\u4e00-\u9fa5A-Za-z0-9]{2,30}(管理|配置|申请|审核|进度|列表|详情|查询|维护|规则|额度|方案|缴费|还款|白名单|放款|建档|确真|验真|对账|统计)/g
  let featureMatch: RegExpExecArray | null
  while ((featureMatch = featureRegex.exec(plain)) !== null) {
    anchors.push(featureMatch[0])
  }

  return {
    titles: uniqLimit(titles, 120),
    anchors: uniqLimit(anchors, 120),
  }
}

function mapChangeType(raw: string): 'added' | 'modified' | 'deleted' | 'unchanged' {
  if (raw === 'added' || raw === 'modified' || raw === 'deleted' || raw === 'unchanged') return raw
  return 'modified'
}

function dedupeChanges(changes: FeatureChangeDto[]): FeatureChangeDto[] {
  const out: FeatureChangeDto[] = []
  const seen = new Set<string>()
  for (const c of changes) {
    const path = (c.path || []).map((p) => p.trim()).filter(Boolean)
    const name = (c.name || '').trim()
    if (!name) continue
    const key = [
      mapChangeType(c.type),
      c.nodeType,
      path.map(normalizeForMatch).join('>'),
      normalizeForMatch(name),
    ].join('|')
    if (seen.has(key)) continue
    seen.add(key)
    out.push({
      path,
      nodeType: c.nodeType === 'module' ? 'module' : 'feature',
      type: mapChangeType(c.type),
      name,
      description: c.description?.trim(),
    })
  }
  return out
}

// ─────────────────────────────────────────────────────────────────────────────
// Step 1: 文档解析
// 识别文档是"完整基线文档"还是"局部迭代文档"，提取涉及功能范围
// ─────────────────────────────────────────────────────────────────────────────

const PARSE_SYSTEM = `你是一名专业的产品需求文档分析师。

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
- docType 必须严格遵循输入中的文档类型约束`

type ParseDocType = 'full' | 'partial'

export async function parseDocumentContent(
  rawText: string,
  forcedDocType: ParseDocType,
): Promise<ParseResult> {
  const forcedTypeText = `【文档类型约束】\n本次文档类型已由系统规则确定，必须输出 docType="${forcedDocType}"。`
  const userContent = `${forcedTypeText}\n\n请解析以下文档内容：\n\n${rawText.slice(0, MAX_CHARS_SINGLE)}`
  
  // Omit content from the type we expect Kimi to return
  const parsed = await callKimiJson<Omit<ParseResult, 'content'>>(PARSE_SYSTEM, userContent, 'Step1-文档解析')
  
  // 简单的本地文本规整：去除过多的连续空行
  const cleanedContent = rawText.replace(/\n{3,}/g, '\n\n').trim()

  return { ...parsed, docType: forcedDocType, content: cleanedContent }
}

// ─────────────────────────────────────────────────────────────────────────────
// Step 2: 版本比对与冲突检测
// 关键：partial 文档只在其 coveredFeatures 范围内比对，不将未提及功能视为删除
// ─────────────────────────────────────────────────────────────────────────────

const COMPARE_SYSTEM = `你是一名专业的产品需求评审专家。请严格、高效地执行比对。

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
}`

function withCompareMeta(result: CompareResult, meta: {
  compareMode: NonNullable<CompareResult['compareMode']>
  confidence: NonNullable<CompareResult['confidence']>
  requiresManualReview: boolean
  manualReviewReason?: string
  evidenceSummary?: CompareResult['evidenceSummary']
}): CompareResult {
  return {
    hasConflict: result.hasConflict,
    conflicts: result.conflicts ?? [],
    differences: result.differences ?? [],
    compareMode: meta.compareMode,
    confidence: meta.confidence,
    requiresManualReview: meta.requiresManualReview,
    manualReviewReason: meta.manualReviewReason,
    evidenceSummary: meta.evidenceSummary,
  }
}

export async function compareDocuments(params: {
  baselineContent?: string
  knowledgeChunks?: CompareKnowledgeChunk[]
  targetContent: string
  parseResult: ParseResult
  relatedEntitiesFromGraph?: string[]
  compareMode?: NonNullable<CompareResult['compareMode']>
  confidence?: NonNullable<CompareResult['confidence']>
  requiresManualReview?: boolean
  manualReviewReason?: string
  evidenceSummary?: CompareResult['evidenceSummary']
}): Promise<CompareResult> {
  const {
    baselineContent = '',
    knowledgeChunks = [],
    targetContent,
    parseResult,
    relatedEntitiesFromGraph = [],
    compareMode = baselineContent.trim() ? 'full_baseline' : 'knowledge_chunks',
    confidence = baselineContent.trim() ? 'high' : 'medium',
    requiresManualReview = false,
    manualReviewReason,
    evidenceSummary,
  } = params
  const coveredFeaturesText =
    parseResult.coveredFeatures.length > 0
      ? parseResult.coveredFeatures.map((f, i) => `${i + 1}. ${f}`).join('\n')
      : '（未明确列出，请根据文档内容判断）'

  const graphPrompt = relatedEntitiesFromGraph.length > 0 
    ? `\n\n【Neo4j知识图谱提示】\n根据图谱检索，本次变更的关键词可能牵连到以下下游状态或实体，请务必在基线文档中寻找并清理（如果适用）：\n${relatedEntitiesFromGraph.join('\n')}`
    : ''
  const isKnowledgeMode = !baselineContent.trim()
  const evidencePrompt = isKnowledgeMode
    ? `\n\n【知识证据模式】\n本次未提供完整基线文档，只提供了与本次功能最相关的历史知识分片。你只能在这些证据覆盖到的范围内判断差异与冲突。\n- 未召回到的内容不等于不存在，严禁据此判断为删除\n- 若证据不足以支持明确结论，仍可输出候选差异或候选冲突，但必须保持描述克制，避免扩大推断`
    : ''
  const baselinePrompt = isKnowledgeMode
    ? `\n\n【历史知识分片】\n${JSON.stringify(knowledgeChunks.map((chunk) => ({
        logicalChunkKey: chunk.logicalChunkKey,
        title: chunk.title,
        content: chunk.content.slice(0, 6_000),
      })))}`
    : `\n\n【基线版本文档(相关部分)】\n${baselineContent.slice(0, MAX_CHARS_BASELINE)}`

  const userContent = [
    `【迭代文档类型】${parseResult.docType === 'full' ? 'full（全量文档）' : 'partial（局部迭代文档）'}`,
    `\n\n【迭代文档涉及的功能范围】\n${coveredFeaturesText}`,
    graphPrompt,
    evidencePrompt,
    baselinePrompt,
    `\n\n---分隔线---\n\n【迭代文档】\n${targetContent.slice(0, MAX_CHARS_TARGET)}`,
  ].join('')

  const result = await callKimiJson<CompareResult>(COMPARE_SYSTEM, userContent, 'Step2-版本比对')
  return withCompareMeta(result, {
    compareMode,
    confidence,
    requiresManualReview,
    manualReviewReason,
    evidenceSummary,
  })
}

// ─────────────────────────────────────────────────────────────────────────────
// Step 4: 功能变更提取
// ─────────────────────────────────────────────────────────────────────────────

const EXTRACT_SYSTEM = `你是一名专业的产品功能分析师。

## 任务说明
你将收到：
1. 【本次变更涉及的功能范围】：本次迭代文档明确描述的功能列表
2. 【合并后的新版基线文档】：包含本次迭代所有变更的完整产品需求文档（HTML 格式）
3. 【当前功能树结构】：产品线现有功能节点的层级路径（格式："模块 > 功能: 描述"）
4. 【文档结构索引】：从文档结构中抽取的章节标题和结构锚点（用于防漏扫）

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
- 优先覆盖"本次变更涉及的功能范围"
- 但不能只停留在该列表，必须基于【文档结构索引】做完整扫描，避免遗漏在不同维度（角色/流程/对象/页面）下描述的功能
- 对于【文档结构索引】中的结构锚点，输出结果必须做到语义覆盖；允许同义归并，但不得漏掉实际存在的功能

### 功能树层级规范（极其重要）
- **第一层（nodeType: "module"）**：必须是大的功能模块，如"用户管理""支付流程""消息中心"。
- **第二层及以下（nodeType: "feature"）**：必须是具体功能点，如"短信验证码登录""订单超时自动取消"。
- **上下文挂靠**：提取的 \`path\` **必须尽量复用【当前功能树结构】中已有的模块路径**！绝对不要随意创建新的同义词模块（例如：如果已有“用户管理”，就不要新建“账号管理”）。
- **命名规范**：\`name\` 字段必须高度精简（不超过 15 个字），且**绝对不能包含章节编号**（如 \`1.1\`, \`3.2.1\`）。

## 输出格式（仅 JSON，不包含任何额外说明）
{
  "changes": [
    {
      "path":        ["<模块名>", "<功能名>"],
      "nodeType":    "module" | "feature",
      "changeType":  "added" | "modified" | "deleted" | "unchanged",
      "name":        "<功能的语义名称（不含编号）>",
      "description": "<从文档正文提取的详细功能描述，不超过300字>"
    }
  ],
  "coverage": {
    "coveredAnchors": ["<已覆盖的结构锚点>"],
    "missingAnchors": ["<仍未覆盖的结构锚点，没有则空数组>"]
  }
}`

const EXTRACT_COMPLEMENT_SYSTEM = `你是一名专业的产品功能分析师。

你将收到：
1. 【待补全结构锚点】：上一轮提取后仍未覆盖的结构锚点
2. 【上一轮已提取变更】：已有 changes，禁止重复输出
3. 【合并后的新版基线文档】：完整文档 HTML
4. 【当前功能树结构】：用于挂靠路径

任务要求：
- 仅输出“补全项”，不要重复已有变更
- 每个待补全结构锚点都必须在输出中被覆盖，若确无变更则输出 changeType="unchanged"
- 命名与路径遵循既有功能树，避免同义词模块漂移

仅输出 JSON：
{
  "changes": [
    {
      "path":        ["<模块名>", "<功能名>"],
      "nodeType":    "module" | "feature",
      "changeType":  "added" | "modified" | "deleted" | "unchanged",
      "name":        "<功能名>",
      "description": "<说明>"
    }
  ]
}`

export async function extractFeatureChanges(
  mergedContent: string,
  featureTreeSummary: string,
  coveredFeatures: string[] = [],
): Promise<ExtractResult> {
  const structure = buildStructureIndex(mergedContent)
  const coveredText =
    coveredFeatures.length > 0
      ? coveredFeatures.map((f, i) => `${i + 1}. ${f}`).join('\n')
      : '（请根据文档内容自行判断变更范围）'
  const structureText = [
    `章节标题：`,
    ...(structure.titles.length > 0 ? structure.titles.map((t, i) => `${i + 1}. ${t}`) : ['（无）']),
    ``,
    `结构锚点：`,
    ...(structure.anchors.length > 0 ? structure.anchors.map((a, i) => `${i + 1}. ${a}`) : ['（无）']),
  ].join('\n')

  const userContent = [
    `【本次变更涉及的功能范围】\n${coveredText}`,
    `\n\n【文档结构索引】\n${structureText}`,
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

  const raw = await callKimiJson<{ changes: RawChange[]; coverage?: { coveredAnchors?: string[]; missingAnchors?: string[] } }>(
    EXTRACT_SYSTEM,
    userContent,
    'Step4-功能变更提取',
    0.1
  )

  let changes: FeatureChangeDto[] = raw.changes.map((c) => ({
    path: c.path,
    nodeType: (c.nodeType as 'module' | 'feature') ?? 'feature',
    type: mapChangeType(c.changeType),
    name: c.name,
    description: c.description,
  }))
  changes = dedupeChanges(changes)

  const anchors = uniqLimit([
    ...coveredFeatures,
    ...structure.anchors,
  ], 120)
  const missingAnchors = anchors.filter((anchor) => {
    const target = normalizeForMatch(anchor)
    if (!target) return false
    return !changes.some((change) => {
      const joined = [
        ...(change.path || []),
        change.name,
        change.description || '',
      ].join(' ')
      const source = normalizeForMatch(joined)
      return source.includes(target) || target.includes(source)
    })
  })

  if (missingAnchors.length > 0) {
    const complementContent = [
      `【待补全结构锚点】\n${missingAnchors.map((a, i) => `${i + 1}. ${a}`).join('\n')}`,
      `\n\n【上一轮已提取变更】\n${JSON.stringify(changes)}`,
      `\n\n【合并后的新版基线文档】\n${mergedContent.slice(0, MAX_CHARS_SINGLE)}`,
      `\n\n【当前功能树结构】\n${featureTreeSummary.slice(0, 20_000)}`,
    ].join('')
    const complement = await callKimiJson<{ changes: RawChange[] }>(
      EXTRACT_COMPLEMENT_SYSTEM,
      complementContent,
      'Step4b-功能补全提取',
      0.1
    )
    const extra = complement.changes.map((c) => ({
      path: c.path,
      nodeType: (c.nodeType as 'module' | 'feature') ?? 'feature',
      type: mapChangeType(c.changeType),
      name: c.name,
      description: c.description,
    }))
    changes = dedupeChanges([...changes, ...extra])
  }

  return { changes: changes.filter((c) => c.type !== 'unchanged') }
}


// ─────────────────────────────────────────────────────────────────────────────
// Step 5: 业务概念图谱提取 (Neo4j Triplet Extraction)
// 从合并后的文本中提取业务实体及其相互关系，用于构建知识图谱
// ─────────────────────────────────────────────────────────────────────────────

const EXTRACT_GRAPH_SYSTEM = `你是一名专业的 Ontology (知识图谱) 数据工程师。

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
}`

export async function extractGraphTriplets(
  content: string,
  existingEntitiesText: string = ''
): Promise<{ relations: OntologyRelation[] }> {
  const userContent = [
    `【系统已有词汇表】\n${existingEntitiesText || '（无）'}\n\n`,
    `【需求文档内容】\n${content.slice(0, MAX_CHARS_SINGLE)}`
  ].join('')
  return callKimiJson<{ relations: OntologyRelation[] }>(EXTRACT_GRAPH_SYSTEM, userContent, 'Step5-知识图谱提取', 0.1)
}

const BASELINE_SYNTHESIS_SYSTEM = `你是一名资深产品需求文档编辑。
你会收到多个知识分片与已有基线文档。
请输出一份结构清晰、可直接落地执行的需求文档正文。
必须遵守：
1. 只输出文本，不允许输出任何图片标签或图片链接。
2. 不要省略关键约束、状态流转、角色权限、异常处理。
3. 同一能力冲突时，优先采用更新日期更近的知识分片。
仅输出 markdown 正文，不要输出 JSON，不要输出代码块标记。`

const QA_SYSTEM = `你是一名需求知识问答助手。
你会收到用户问题、候选知识分片、候选结构化事实。
请输出准确结论，并引用证据。
若证据不足，必须明确说明不确定点，不得编造。
仅输出 JSON：
{
  "answer": "<回答>",
  "citations": [
    { "type": "chunk|fact", "id": "<id>", "reason": "<为什么相关>" }
  ]
}`

export async function synthesizeBaselineFromKnowledge(params: {
  existingBaseline: string
  knowledgeUnits: Array<{ logicalChunkKey: string; title: string; content: string }>
}) {
  const maxChars = Number(process.env.KIMI_BASELINE_LAYER_MAX_CHARS || 40_000)
  const retryAttempts = Number(process.env.KIMI_BASELINE_RETRY_ATTEMPTS || 3)
  const retryBaseDelayMs = Number(process.env.KIMI_BASELINE_RETRY_BASE_DELAY_MS || 6_000)
  const baselineContextChars = Number(process.env.KIMI_BASELINE_CONTEXT_MAX_CHARS || 12_000)
  const splitBaselineContextChars = Number(process.env.KIMI_BASELINE_SPLIT_CONTEXT_MAX_CHARS || 6_000)
  const mergeBaselineContextChars = Number(process.env.KIMI_BASELINE_MERGE_CONTEXT_MAX_CHARS || 4_000)
  const requestSafetyMargin = Number(process.env.KIMI_BASELINE_REQUEST_MARGIN_CHARS || 4_000)
  const minGroupBudget = Number(process.env.KIMI_BASELINE_MIN_GROUP_BUDGET_CHARS || 8_000)
  const finalGroupMaxChars = Number(process.env.KIMI_BASELINE_FINAL_LAYER_MAX_CHARS || 24_000)
  const finalContextChars = Number(process.env.KIMI_BASELINE_FINAL_CONTEXT_MAX_CHARS || 6_000)
  const effectiveGroupBudget = Math.max(minGroupBudget, maxChars - baselineContextChars - requestSafetyMargin)
  const groups: Array<typeof params.knowledgeUnits> = []
  let current: typeof params.knowledgeUnits = []
  let currentChars = 0
  for (const unit of params.knowledgeUnits) {
    const unitChars = unit.content.length + unit.title.length + unit.logicalChunkKey.length + 200
    if (current.length > 0 && currentChars + unitChars > effectiveGroupBudget) {
      groups.push(current)
      current = []
      currentChars = 0
    }
    current.push(unit)
    currentChars += unitChars
  }
  if (current.length > 0) groups.push(current)

  const layerOutputs: Array<{ content: string; coveredKeys: string[] }> = []
  const allCoveredKeys = Array.from(new Set(params.knowledgeUnits.map((u) => u.logicalChunkKey)))
  const getBaselineExcerpt = (limit: number) => params.existingBaseline.slice(0, Math.max(limit, 0))
  const synthesizeGroup = async (
    group: Array<{ logicalChunkKey: string; title: string; content: string }>,
    taskName: string,
    depth: number,
  ): Promise<string> => {
    const baselineExcerpt = getBaselineExcerpt(depth === 0 ? baselineContextChars : splitBaselineContextChars)
    const userContent = [
      `【已有基线】\n${baselineExcerpt}`,
      `\n\n【知识分片组】\n${JSON.stringify(group)}`,
    ].join('')
    try {
      return await callKimiTextWithRetry(
        BASELINE_SYNTHESIS_SYSTEM,
        userContent,
        taskName,
        0.2,
        { chunkCount: group.length, depth },
        retryAttempts > 0 ? retryAttempts : 1,
        retryBaseDelayMs > 0 ? retryBaseDelayMs : 3_000,
      )
    } catch (err) {
      if (group.length <= 1) throw err
      const mid = Math.ceil(group.length / 2)
      const leftGroup = group.slice(0, mid)
      const rightGroup = group.slice(mid)
      const left = await synthesizeGroup(leftGroup, `${taskName}-splitL`, depth + 1)
      const right = await synthesizeGroup(rightGroup, `${taskName}-splitR`, depth + 1)
      const mergedInput = [
        `【已有基线】\n${getBaselineExcerpt(mergeBaselineContextChars)}`,
        `\n\n【阶段结果】\n${JSON.stringify([
          { logicalChunkKey: `${taskName}-left`, title: '左半部分', content: left },
          { logicalChunkKey: `${taskName}-right`, title: '右半部分', content: right },
        ])}`,
      ].join('')
      return callKimiTextWithRetry(
        BASELINE_SYNTHESIS_SYSTEM,
        mergedInput,
        `${taskName}-splitMerge`,
        0.2,
        { chunkCount: group.length, depth, splitFallback: true },
        retryAttempts > 0 ? retryAttempts : 1,
        retryBaseDelayMs > 0 ? retryBaseDelayMs : 3_000,
      )
    }
  }
  const reduceLayerOutputs = async (
    items: Array<{ logicalChunkKey: string; title: string; content: string }>,
    taskName: string,
  ): Promise<string> => {
    if (items.length === 1) return items[0].content
    let currentLevel = items
    let level = 1
    while (currentLevel.length > 1) {
      const batches: Array<typeof currentLevel> = []
      let currentBatch: typeof currentLevel = []
      let currentBatchChars = 0
      for (const item of currentLevel) {
        const itemChars = item.logicalChunkKey.length + item.title.length + item.content.length + 200
        if (currentBatch.length > 0 && currentBatchChars + itemChars > finalGroupMaxChars) {
          batches.push(currentBatch)
          currentBatch = []
          currentBatchChars = 0
        }
        currentBatch.push(item)
        currentBatchChars += itemChars
      }
      if (currentBatch.length > 0) batches.push(currentBatch)

      const mergedResults: Array<{ logicalChunkKey: string; title: string; content: string }> = []
      for (let i = 0; i < batches.length; i++) {
        const batch = batches[i]
        if (batch.length === 1) {
          mergedResults.push(batch[0])
          continue
        }
        const mergedContent = await callKimiTextWithRetry(
          BASELINE_SYNTHESIS_SYSTEM,
          `【已有基线】\n${getBaselineExcerpt(finalContextChars)}\n\n【阶段结果】\n${JSON.stringify(batch)}`,
          `${taskName}-L${level}-${i + 1}`,
          0.2,
          { groupCount: batch.length, reduce: true, level },
          retryAttempts > 0 ? retryAttempts : 1,
          retryBaseDelayMs > 0 ? retryBaseDelayMs : 3_000,
        )
        mergedResults.push({
          logicalChunkKey: `${taskName}-${level}-${i + 1}`,
          title: `阶段结果${level}-${i + 1}`,
          content: mergedContent,
        })
      }

      if (mergedResults.length === currentLevel.length) {
        const forcedMergedResults: Array<{ logicalChunkKey: string; title: string; content: string }> = []
        for (let i = 0; i < currentLevel.length; i += 2) {
          const pair = currentLevel.slice(i, i + 2)
          if (pair.length === 1) {
            forcedMergedResults.push(pair[0])
            continue
          }
          const mergedContent = await callKimiTextWithRetry(
            BASELINE_SYNTHESIS_SYSTEM,
            `【已有基线】\n${getBaselineExcerpt(finalContextChars)}\n\n【阶段结果】\n${JSON.stringify(pair)}`,
            `${taskName}-forced-${level}-${Math.floor(i / 2) + 1}`,
            0.2,
            { groupCount: pair.length, reduce: true, level, forcedPairwise: true },
            retryAttempts > 0 ? retryAttempts : 1,
            retryBaseDelayMs > 0 ? retryBaseDelayMs : 3_000,
          )
          forcedMergedResults.push({
            logicalChunkKey: `${taskName}-forced-${level}-${Math.floor(i / 2) + 1}`,
            title: `阶段结果${level}-${Math.floor(i / 2) + 1}`,
            content: mergedContent,
          })
        }
        currentLevel = forcedMergedResults
      } else {
        currentLevel = mergedResults
      }
      level += 1
    }
    return currentLevel[0].content
  }
  for (let i = 0; i < groups.length; i++) {
    const group = groups[i]
    const content = await synthesizeGroup(group, `BaselineSynthesis-Group-${i + 1}`, 0)
    layerOutputs.push({
      content,
      coveredKeys: group.map((item) => item.logicalChunkKey),
    })
  }

  if (layerOutputs.length === 1) {
    return {
      content: layerOutputs[0].content.replace(/<img[\s\S]*?>/gi, ''),
      coverage: { groupCount: groups.length, coveredKeys: allCoveredKeys },
    }
  }

  const finalInput = layerOutputs.map((o, idx) => ({
    logicalChunkKey: `layer-${idx + 1}`,
    title: `阶段结果${idx + 1}`,
    content: o.content,
  }))
  const finalContent = await reduceLayerOutputs(finalInput, 'BaselineSynthesis-Final')
  return {
    content: finalContent.replace(/<img[\s\S]*?>/gi, ''),
    coverage: { groupCount: groups.length, coveredKeys: allCoveredKeys },
  }
}

export async function answerQuestionByKnowledge(params: {
  question: string
  chunks: Array<{ id: string; logicalChunkKey: string; title: string; content: string }>
  facts: Array<{ id: string; subject: string; predicate: string; object: string }>
}) {
  const userContent = [
    `【问题】\n${params.question}`,
    `\n\n【候选知识分片】\n${JSON.stringify(params.chunks)}`,
    `\n\n【候选结构化事实】\n${JSON.stringify(params.facts)}`,
  ].join('')
  return callKimiJson<{ answer: string; citations: Array<{ type: string; id: string; reason: string }> }>(
    QA_SYSTEM,
    userContent,
    'KnowledgeQA',
    0.2,
    { chunkCount: params.chunks.length, factCount: params.facts.length },
  )
}
