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
import { normalizeBaselineForCompare } from '../utils/documentParser'
import type {
  ParseResult,
  CompareResult,
  CompareKnowledgeChunk,
  ExtractResult,
  DifferenceDto,
  FeatureChangeDto,
  OntologyRelation,
} from '../types'
import type { LlmSessionOptions } from './llmSessionAdapter.service'
import { auditLlmCall, buildInjectedHistoryPrefix } from './llmSessionAdapter.service'
import { saveLlmPromptDebugLog } from './llmPromptDebugLog.service'
import { getPlatformSettingFromCache } from './platformSettings.service'
import { getPromptTemplateContent } from './promptTemplates.service'
import { runCursorSdkOneShotWithPrompt } from './cursorSdkTest.service'

// ─── Kimi 客户端初始化（按需创建，避免本地缺 key 无法启动） ─────────────────────

let _kimiClient: OpenAI | null = null
let _kimiFileClient: OpenAI | null = null
let _kimiClientSignature: string | null = null
let _kimiFileClientSignature: string | null = null

function getKimiApiKey(): string {
  // 真实环境：只从「基础配置」读取（通过启动加载/更新时写入缓存）
  const key = getPlatformSettingFromCache('KIMI_API_KEY')
  if (!key) {
    throw new Error('缺少 KIMI_API_KEY（请在「基础配置」中由管理员设置）。当前环境将无法使用 AI 能力。')
  }
  return key
}

function getKimiRuntimeConfig() {
  const apiKey = getKimiApiKey()
  const baseURL = getPlatformSettingFromCache('KIMI_BASE_URL') || 'https://api.moonshot.cn/v1'
  const timeoutMsRaw = getPlatformSettingFromCache('KIMI_TIMEOUT_MS')
  const timeout = timeoutMsRaw ? Number(timeoutMsRaw) : 600_000
  const model = getPlatformSettingFromCache('KIMI_MODEL') || 'kimi-k2.5'
  const signature = JSON.stringify({ baseURL, timeout, hasKey: !!apiKey })
  const fileSignature = JSON.stringify({ baseURL: 'https://api.moonshot.cn/v1', timeout, hasKey: !!apiKey })
  return { apiKey, baseURL, timeout, model, signature, fileSignature }
}

function getKimiClient(): OpenAI {
  const cfg = getKimiRuntimeConfig()
  if (_kimiClient && _kimiClientSignature === cfg.signature) return _kimiClient
  _kimiClientSignature = cfg.signature
  _kimiClient = new OpenAI({
    apiKey: cfg.apiKey,
    baseURL: cfg.baseURL,
    timeout: cfg.timeout,
    maxRetries: 1,
  })
  return _kimiClient
}

function getKimiFileClient(): OpenAI {
  const cfg = getKimiRuntimeConfig()
  if (_kimiFileClient && _kimiFileClientSignature === cfg.fileSignature) return _kimiFileClient
  _kimiFileClientSignature = cfg.fileSignature
  _kimiFileClient = new OpenAI({
    apiKey: cfg.apiKey,
    baseURL: 'https://api.moonshot.cn/v1',
    timeout: cfg.timeout,
    maxRetries: 1,
  })
  return _kimiFileClient
}

function getModel(): string {
  return getKimiRuntimeConfig().model
}

function getConfiguredTemperature(overrideTemperature?: number): number {
  const configured = getPlatformSettingFromCache('KIMI_TEMPERATURE') || process.env.KIMI_TEMPERATURE
  const raw = configured?.trim() ? Number(configured) : overrideTemperature ?? 0.1
  return Number.isFinite(raw) ? raw : 0.1
}

function normalizeJsonLikeText(text: string): string {
  return text
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/,\s*([}\]])/g, '$1')
}

// 输入字符上限（根据 Moonshot 官方限制，建议单次请求上下文不要超过 100k~128k token，约合 15万-20万 中文字符）
// 为了避免 504 网关超时，我们将单次发送给大模型的字符数严格控制在安全范围内
const MAX_CHARS_SINGLE    = 150_000  // 单文档最大字符数 (约10万Token)
const MAX_CHARS_BASELINE  = 150_000  // 比对时基线文档最大字符数 (约10万Token)
const MAX_CHARS_TARGET    = 100_000  // 比对时迭代文档最大字符数
const DEFAULT_EXTRACT_CHUNK_CHARS = 35_000
const DEFAULT_EXTRACT_SINGLE_MAX_CHARS = 70_000
const DEFAULT_JSON_MAX_TOKENS = 8_192

function resolveLlmDebugMeta(taskName: string, session?: LlmSessionOptions) {
  return {
    actorUserId: (session?.debugActorUserId && String(session.debugActorUserId).trim()) || 'unknown',
    actorUsername: session?.debugActorUsername ?? null,
    source: (session?.debugSource && String(session.debugSource).trim()) || 'kimi',
    productLineId: session?.debugProductLineId ?? null,
    documentId: session?.debugDocumentId ?? null,
    chatSessionId: session?.sessionId ?? null,
    trigger: taskName,
  }
}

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
    const response = await getKimiFileClient().files.create({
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
    const response = await getKimiFileClient().files.content(fileId)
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
  session?: LlmSessionOptions,
): Promise<T> {
  const t0 = Date.now()
  const temperature = getConfiguredTemperature(overrideTemperature)
  const model = getModel()
  // Moonshot kimi-k2.* 系列目前仅支持 temperature=1
  const finalTemperature = model.startsWith('kimi-k2') ? 1 : temperature
  logger.info(
    `[KimiDiag] request ${JSON.stringify({
      taskName,
      model,
      requestChars: userContent.length,
      temperature: finalTemperature,
      ...diagnosticMeta,
    })}`,
  )

  let raw = ''
  let responseDoneAt = 0
  const injectedPrefix = session ? await buildInjectedHistoryPrefix(session) : ''
  const finalUserContent = injectedPrefix ? `${injectedPrefix}${userContent}` : userContent
  const dbg = resolveLlmDebugMeta(taskName, session)
  void saveLlmPromptDebugLog({
    ...dbg,
    model,
    temperature: finalTemperature,
    systemPrompt,
    userContent: finalUserContent,
  })
  try {
    const response = await getKimiClient().chat.completions.create({
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: finalUserContent },
      ],
      temperature: finalTemperature,
      max_tokens: numericEnv('KIMI_JSON_MAX_TOKENS', DEFAULT_JSON_MAX_TOKENS),
    })
    responseDoneAt = Date.now()
    raw = response.choices[0]?.message?.content ?? ''
    logger.info(
      `[KimiDiag] response ${JSON.stringify({
        taskName,
        model,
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
        model,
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
    let parsed: T
    try {
      parsed = JSON.parse(jsonStr) as T
    } catch {
      parsed = JSON.parse(normalizeJsonLikeText(jsonStr)) as T
    }
    if (session?.sessionId) {
      await auditLlmCall({
        opts: session,
        taskName,
        model,
        systemPrompt,
        userContent: finalUserContent,
        assistantContent: raw,
        diagnosticMeta,
      })
    }
    return parsed
  } catch (e) {
    logger.error(
      `[KimiDiag] failed ${JSON.stringify({
        taskName,
        model,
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
  session?: LlmSessionOptions,
): Promise<string> {
  const t0 = Date.now()
  const temperature = getConfiguredTemperature(overrideTemperature)
  const model = getModel()
  // Moonshot kimi-k2.* 系列目前仅支持 temperature=1
  const finalTemperature = model.startsWith('kimi-k2') ? 1 : temperature
  logger.info(
    `[KimiDiag] request ${JSON.stringify({
      taskName,
      model,
      requestChars: userContent.length,
      temperature: finalTemperature,
      ...diagnosticMeta,
    })}`,
  )

  let raw = ''
  let responseDoneAt = 0
  const injectedPrefix = session ? await buildInjectedHistoryPrefix(session) : ''
  const finalUserContent = injectedPrefix ? `${injectedPrefix}${userContent}` : userContent
  const dbg = resolveLlmDebugMeta(taskName, session)
  void saveLlmPromptDebugLog({
    ...dbg,
    model,
    temperature: finalTemperature,
    systemPrompt,
    userContent: finalUserContent,
  })
  try {
    const response = await getKimiClient().chat.completions.create({
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: finalUserContent },
      ],
      temperature: finalTemperature,
    })
    responseDoneAt = Date.now()
    raw = response.choices[0]?.message?.content ?? ''
    logger.info(
      `[KimiDiag] response ${JSON.stringify({
        taskName,
        model,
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
        model,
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
        model,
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
  if (session?.sessionId) {
    await auditLlmCall({
      opts: session,
      taskName,
      model,
      systemPrompt,
      userContent: finalUserContent,
      assistantContent: raw,
      diagnosticMeta,
    })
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
    msg.includes('before_response') ||
    msg.includes('after_response_parse') ||
    msg.includes('无法解析为 json') ||
    msg.includes('unexpected end of json') ||
    msg.includes('unterminated string')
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
  session?: LlmSessionOptions,
): Promise<string> {
  let lastErr: unknown
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await callKimiText(systemPrompt, userContent, taskName, overrideTemperature, {
        ...diagnosticMeta,
        attempt,
        maxAttempts,
      }, session)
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

async function callKimiJsonWithRetry<T>(
  systemPrompt: string,
  userContent: string,
  taskName: string,
  overrideTemperature: number | undefined,
  diagnosticMeta: Record<string, unknown> | undefined,
  maxAttempts: number,
  baseDelayMs: number,
  session?: LlmSessionOptions,
): Promise<T> {
  let lastErr: unknown
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await callKimiJson<T>(systemPrompt, userContent, taskName, overrideTemperature, {
        ...diagnosticMeta,
        attempt,
        maxAttempts,
      }, session)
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

type ParseDocType = 'full' | 'partial'

export async function parseDocumentContent(
  rawText: string,
  forcedDocType: ParseDocType,
  session?: LlmSessionOptions,
): Promise<ParseResult> {
  const forcedTypeText = `【文档类型约束】\n本次文档类型已由系统规则确定，必须输出 docType="${forcedDocType}"。`
  const userContent = `${forcedTypeText}\n\n请解析以下文档内容：\n\n${rawText.slice(0, MAX_CHARS_SINGLE)}`
  const systemPrompt = await getPromptTemplateContent('document.parse.system')
  
  // Omit content from the type we expect Kimi to return
  const parsed = await callKimiJson<Omit<ParseResult, 'content'>>(systemPrompt, userContent, 'Step1-文档解析', undefined, undefined, session)
  
  // 简单的本地文本规整：去除过多的连续空行
  const cleanedContent = rawText.replace(/\n{3,}/g, '\n\n').trim()

  return { ...parsed, docType: forcedDocType, content: cleanedContent }
}

// ─────────────────────────────────────────────────────────────────────────────
// Step 2: 版本比对与冲突检测
// 关键：partial 文档只在其 coveredFeatures 范围内比对，不将未提及功能视为删除
// ─────────────────────────────────────────────────────────────────────────────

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

type CompareDocumentsParams = {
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
  session?: LlmSessionOptions
}

function buildCompareUserContent(params: CompareDocumentsParams) {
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
  } = params
  /** 基线库内为 HTML，灌入比对 prompt 前统一转为 Markdown 风格纯文本，减少标签噪声 */
  const baselineForPrompt = baselineContent.trim()
    ? normalizeBaselineForCompare(baselineContent)
    : ''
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
    ? `\n\n【历史知识分片】\n${JSON.stringify(
        knowledgeChunks.map((chunk) => ({
          logicalChunkKey: chunk.logicalChunkKey,
          title: normalizeBaselineForCompare(chunk.title || '').slice(0, 500),
          content: normalizeBaselineForCompare(chunk.content || '').slice(0, 6_000),
        })),
      )}`
    : `\n\n【基线版本文档(相关部分)】\n${baselineForPrompt.slice(0, MAX_CHARS_BASELINE)}`

  const userContent = [
    `【迭代文档类型】${parseResult.docType === 'full' ? 'full（全量文档）' : 'partial（局部迭代文档）'}`,
    `\n\n【迭代文档涉及的功能范围】\n${coveredFeaturesText}`,
    graphPrompt,
    evidencePrompt,
    baselinePrompt,
    `\n\n---分隔线---\n\n【迭代文档】\n${targetContent.slice(0, MAX_CHARS_TARGET)}`,
  ].join('')

  return userContent
}

function stripJsonCodeFence(raw: string) {
  return raw
    .replace(/^```(?:json)?\s*/im, '')
    .replace(/\s*```\s*$/m, '')
    .trim()
}

async function parseStep2CompareJson(raw: string): Promise<CompareResult> {
  const jsonStr = stripJsonCodeFence(raw)
  try {
    try {
      return JSON.parse(jsonStr) as CompareResult
    } catch {
      return JSON.parse(normalizeJsonLikeText(jsonStr)) as CompareResult
    }
  } catch (err) {
    throw new Error(`[after_response_parse] Step2-Cursor版本比对 返回内容无法解析为 JSON：${String(err)}；rawPreview=${raw.slice(0, 500)}`)
  }
}

export async function compareDocuments(params: CompareDocumentsParams): Promise<CompareResult> {
  const {
    baselineContent = '',
    compareMode = baselineContent.trim() ? 'full_baseline' : 'knowledge_chunks',
    confidence = baselineContent.trim() ? 'high' : 'medium',
    requiresManualReview = false,
    manualReviewReason,
    evidenceSummary,
  } = params
  const userContent = buildCompareUserContent(params)

  const systemPrompt = await getPromptTemplateContent('document.compare.system')
  const result = await callKimiJson<CompareResult>(systemPrompt, userContent, 'Step2-版本比对', undefined, undefined, params.session)
  return withCompareMeta(result, {
    compareMode,
    confidence,
    requiresManualReview,
    manualReviewReason,
    evidenceSummary,
  })
}

export async function compareDocumentsWithCursor(params: CompareDocumentsParams): Promise<CompareResult> {
  const {
    baselineContent = '',
    compareMode = baselineContent.trim() ? 'full_baseline' : 'knowledge_chunks',
    confidence = baselineContent.trim() ? 'high' : 'medium',
    requiresManualReview = false,
    manualReviewReason,
    evidenceSummary,
  } = params
  const userContent = buildCompareUserContent(params)
  const systemPrompt = await getPromptTemplateContent('document.compare.system')
  const prompt = [
    systemPrompt,
    '',
    '重要输出约束：只输出一个合法 JSON 对象，不要输出 markdown 代码块，不要输出解释性文字。',
    'JSON 顶层字段必须包含：hasConflict、conflicts、differences。',
    '',
    userContent,
  ].join('\n')

  const output = await runCursorSdkOneShotWithPrompt({ prompt })
  const raw = output.result || ''
  void saveLlmPromptDebugLog({
    actorUserId: params.session?.debugActorUserId || 'system',
    actorUsername: params.session?.debugActorUsername ?? '后台文档流水线',
    source: params.session?.debugSource || 'document-job-cursor',
    trigger: 'Step2-Cursor版本比对',
    productLineId: params.session?.debugProductLineId ?? null,
    documentId: params.session?.debugDocumentId ?? null,
    chatSessionId: params.session?.sessionId ?? null,
    model: String(output.model || process.env.CURSOR_SDK_MODEL || 'cursor-sdk'),
    temperature: null,
    systemPrompt,
    userContent: output.rawPrompt,
  })

  const result = await parseStep2CompareJson(raw)
  if (params.session?.sessionId) {
    await auditLlmCall({
      opts: params.session,
      taskName: 'Step2-Cursor版本比对',
      model: String(output.model || process.env.CURSOR_SDK_MODEL || 'cursor-sdk'),
      systemPrompt,
      userContent: output.rawPrompt,
      assistantContent: raw,
      diagnosticMeta: {
        provider: 'cursor-sdk',
        runId: output.runId,
        durationMs: output.durationMs,
      },
    })
  }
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

export interface RawFeatureCandidate {
  path?: string[]
  nodeType?: string
  changeType?: string
  name?: string
  sourceAnchor?: string
  summary?: string
  evidence?: string
}

export interface NormalizedFeatureCandidate {
  id: string
  path: string[]
  nodeType: 'module' | 'feature'
  type: 'added' | 'modified' | 'deleted' | 'unchanged'
  name: string
  sourceAnchor?: string
  summary: string
  evidence?: string
  chunkIndex: number
}

export interface RawExtractChange {
  path: string[]
  nodeType: string
  changeType: string
  name: string
  description: string
}

export function toFeatureChanges(rawChanges: RawExtractChange[] = []): FeatureChangeDto[] {
  return rawChanges.map((c) => ({
    path: c.path,
    nodeType: (c.nodeType as 'module' | 'feature') ?? 'feature',
    type: mapChangeType(c.changeType),
    name: c.name,
    description: c.description,
  }))
}

function cleanShortText(text: string | undefined, maxChars: number): string {
  return (text || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().slice(0, maxChars)
}

export function toFeatureCandidates(
  rawCandidates: RawFeatureCandidate[] = [],
  chunkIndex: number,
  maxCandidates: number,
): NormalizedFeatureCandidate[] {
  const out: NormalizedFeatureCandidate[] = []
  const seen = new Set<string>()
  for (const c of rawCandidates) {
    const name = cleanShortText(c.name, 30)
    if (!name) continue
    const path = Array.isArray(c.path)
      ? c.path.map((p) => cleanShortText(p, 30)).filter(Boolean)
      : []
    const summary = cleanShortText(c.summary || c.evidence || c.name, 140)
    if (!summary) continue
    const type = mapChangeType(c.changeType || 'modified')
    const key = [
      type,
      path.map(normalizeForMatch).join('>'),
      normalizeForMatch(name),
      normalizeForMatch(summary),
    ].join('|')
    if (seen.has(key)) continue
    seen.add(key)
    out.push({
      id: `C${chunkIndex}-${out.length + 1}`,
      path,
      nodeType: c.nodeType === 'module' ? 'module' : 'feature',
      type,
      name,
      sourceAnchor: cleanShortText(c.sourceAnchor, 60) || undefined,
      summary,
      evidence: cleanShortText(c.evidence, 180) || undefined,
      chunkIndex,
    })
    if (out.length >= maxCandidates) break
  }
  return out
}

export function buildCompactCandidateJson(candidates: NormalizedFeatureCandidate[], maxCandidates: number): string {
  return JSON.stringify(
    candidates.slice(0, maxCandidates).map((c) => ({
      id: c.id,
      p: c.path,
      nt: c.nodeType,
      t: c.type,
      n: c.name,
      a: c.sourceAnchor,
      s: c.summary,
      e: c.evidence,
    })),
  )
}

export function candidatesToFallbackChanges(candidates: NormalizedFeatureCandidate[]): FeatureChangeDto[] {
  return dedupeChanges(
    candidates.map((c) => ({
      path: c.path.length > 0 ? c.path : [c.name],
      nodeType: c.nodeType,
      type: c.type,
      name: c.name,
      description: c.evidence ? `${c.summary}。依据：${c.evidence}` : c.summary,
    })),
  ).filter((c) => c.type !== 'unchanged')
}

function numericEnv(name: string, fallback: number): number {
  const n = Number(process.env[name])
  return Number.isFinite(n) && n > 0 ? n : fallback
}

function splitContentChunks(content: string, maxChars: number): string[] {
  if (content.length <= maxChars) return [content]

  const sections = content
    .split(/(?=<h[1-4][^>]*>)/gi)
    .map((s) => s.trim())
    .filter(Boolean)
  const chunks: string[] = []
  let current = ''

  const pushHard = (text: string) => {
    for (let i = 0; i < text.length; i += maxChars) {
      chunks.push(text.slice(i, i + maxChars))
    }
  }

  for (const section of sections.length > 0 ? sections : [content]) {
    if (section.length > maxChars) {
      if (current) {
        chunks.push(current)
        current = ''
      }
      pushHard(section)
      continue
    }
    if (current && current.length + section.length + 2 > maxChars) {
      chunks.push(current)
      current = section
    } else {
      current = current ? `${current}\n\n${section}` : section
    }
  }
  if (current) chunks.push(current)
  return chunks
}

export function buildFeatureExtractionContext(
  mergedContent: string,
  featureTreeSummary: string,
  coveredFeatures: string[] = [],
) {
  const structure = buildStructureIndex(mergedContent)
  const coveredText =
    coveredFeatures.length > 0
      ? coveredFeatures.map((f, i) => `${i + 1}. ${f}`).join('\n')
      : '（请根据文档内容自行判断变更范围）'
  const featureTreeText = featureTreeSummary.slice(0, 20_000)
  const structureText = [
    `章节标题：`,
    ...(structure.titles.length > 0 ? structure.titles.map((t, i) => `${i + 1}. ${t}`) : ['（无）']),
    ``,
    `结构锚点：`,
    ...(structure.anchors.length > 0 ? structure.anchors.map((a, i) => `${i + 1}. ${a}`) : ['（无）']),
  ].join('\n')

  const singleRequestMaxChars = numericEnv('KIMI_EXTRACT_SINGLE_MAX_CHARS', DEFAULT_EXTRACT_SINGLE_MAX_CHARS)
  const chunkChars = numericEnv('KIMI_EXTRACT_CHUNK_CHARS', DEFAULT_EXTRACT_CHUNK_CHARS)
  const chunkDelayMs = numericEnv('KIMI_EXTRACT_CHUNK_DELAY_MS', 5_000)
  const chunkRetryAttempts = numericEnv('KIMI_EXTRACT_CHUNK_RETRY_ATTEMPTS', 4)
  const chunkRetryBaseDelayMs = numericEnv('KIMI_EXTRACT_CHUNK_RETRY_BASE_DELAY_MS', 15_000)
  const maxCandidatesPerChunk = numericEnv('KIMI_EXTRACT_MAX_CANDIDATES_PER_CHUNK', 24)
  const maxMergeCandidates = numericEnv('KIMI_EXTRACT_MAX_MERGE_CANDIDATES', 260)
  const chunks = mergedContent.length > singleRequestMaxChars
    ? splitContentChunks(mergedContent, chunkChars)
    : [mergedContent.slice(0, MAX_CHARS_SINGLE)]

  return {
    chunks,
    coveredText,
    featureTreeText,
    structureText,
    chunkDelayMs,
    chunkRetryAttempts,
    chunkRetryBaseDelayMs,
    maxCandidatesPerChunk,
    maxMergeCandidates,
  }
}

export function buildFeatureCandidateUserContent(input: {
  chunk: string
  chunkIndex: number
  chunkCount: number
  coveredText: string
  structureText: string
  featureTreeText: string
  maxCandidatesPerChunk: number
}) {
  const isChunked = input.chunkCount > 1
  const chunkHeader = isChunked
    ? `【分块说明】当前为第 ${input.chunkIndex}/${input.chunkCount} 个文档分块。请只抽取本分块正文中能直接支撑的候选事实，不要猜测其他分块内容。本分块最多输出 ${input.maxCandidatesPerChunk} 条候选。`
    : `【分块说明】当前文档未分块。请抽取候选事实，最多输出 ${input.maxCandidatesPerChunk} 条候选。`
  const featureTreePrompt = input.featureTreeText.trim()
    ? input.featureTreeText
    : '（当前功能树为空，本次通常为基线建库，请从文档中抽取稳定的模块和功能节点）'
  const structureForChunk = isChunked
    ? input.structureText.slice(0, 12_000)
    : input.structureText

  return [
    chunkHeader,
    `\n\n【本次变更涉及的功能范围】\n${input.coveredText}`,
    `\n\n【文档结构索引】\n${structureForChunk}`,
    `\n\n【合并后的新版基线文档${isChunked ? `分块 ${input.chunkIndex}/${input.chunkCount}` : ''}】\n${input.chunk}`,
    `\n\n【当前功能树结构】\n${featureTreePrompt}`,
  ].join('')
}

export function buildFeatureMergeUserContent(input: {
  candidates: NormalizedFeatureCandidate[]
  coveredText: string
  featureTreeText: string
  structureText: string
  maxMergeCandidates: number
}) {
  const mergeCandidates = input.candidates.slice(0, input.maxMergeCandidates)
  const compactCandidateJson = buildCompactCandidateJson(mergeCandidates, input.maxMergeCandidates)
  const mergeContent = [
    `【本次变更涉及的功能范围】\n${input.coveredText}`,
    `\n\n【当前功能树结构】\n${input.featureTreeText.trim() ? input.featureTreeText : '（当前功能树为空）'}`,
    `\n\n【文档结构索引】\n${input.structureText.slice(0, 12_000)}`,
    `\n\n【候选功能事实列表】\n字段说明：id=候选ID，p=建议路径，nt=节点类型，t=变更类型，n=名称，a=来源锚点，s=摘要，e=证据摘录。\n${compactCandidateJson}`,
  ].join('')
  return { mergeCandidates, compactCandidateJson, mergeContent }
}

export async function extractFeatureCandidates(
  mergedContent: string,
  featureTreeSummary: string,
  coveredFeatures: string[] = [],
  session?: LlmSessionOptions,
) {
  const candidateSystemPrompt = await getPromptTemplateContent('feature.extract.candidate.system')
  const context = buildFeatureExtractionContext(mergedContent, featureTreeSummary, coveredFeatures)
  const allCandidates: NormalizedFeatureCandidate[] = []
  const isChunked = context.chunks.length > 1

  for (let i = 0; i < context.chunks.length; i++) {
    const chunk = context.chunks[i]
    const raw = await callKimiJsonWithRetry<{ candidates: RawFeatureCandidate[] }>(
      candidateSystemPrompt,
      buildFeatureCandidateUserContent({
        chunk,
        chunkIndex: i + 1,
        chunkCount: context.chunks.length,
        coveredText: context.coveredText,
        structureText: context.structureText,
        featureTreeText: context.featureTreeText,
        maxCandidatesPerChunk: context.maxCandidatesPerChunk,
      }),
      isChunked ? `Step4a-候选提取-分块${i + 1}` : 'Step4a-候选提取',
      0.1,
      isChunked ? { chunkIndex: i + 1, chunkCount: context.chunks.length, chunkChars: chunk.length } : undefined,
      isChunked ? context.chunkRetryAttempts : 2,
      context.chunkRetryBaseDelayMs,
      session,
    )
    const candidates = toFeatureCandidates(raw.candidates, i + 1, context.maxCandidatesPerChunk)
    allCandidates.push(...candidates)
    logger.info(
      `[KimiDiag] Step4 candidates ${JSON.stringify({
        chunkIndex: i + 1,
        chunkCount: context.chunks.length,
        candidateCount: candidates.length,
        totalCandidateCount: allCandidates.length,
      })}`,
    )
    if (isChunked && i < context.chunks.length - 1) {
      await sleep(context.chunkDelayMs)
    }
  }

  return {
    candidates: allCandidates,
    chunkCount: context.chunks.length,
    coveredFeatures,
  }
}

export async function mergeFeatureCandidates(
  candidates: NormalizedFeatureCandidate[],
  sourceContent: string,
  featureTreeSummary: string,
  coveredFeatures: string[] = [],
  session?: LlmSessionOptions,
): Promise<ExtractResult> {
  if (candidates.length === 0) {
    logger.info('[KimiDiag] Step4 no candidates extracted')
    return { changes: [] }
  }

  const mergeSystemPrompt = await getPromptTemplateContent('feature.extract.merge.system')
  const context = buildFeatureExtractionContext(sourceContent, featureTreeSummary, coveredFeatures)
  const { mergeCandidates, compactCandidateJson, mergeContent } = buildFeatureMergeUserContent({
    candidates,
    coveredText: context.coveredText,
    featureTreeText: context.featureTreeText,
    structureText: context.structureText,
    maxMergeCandidates: context.maxMergeCandidates,
  })

  try {
    const merged = await callKimiJsonWithRetry<{ changes: RawExtractChange[] }>(
      mergeSystemPrompt,
      mergeContent,
      'Step4b-全局归并',
      0.1,
      {
        candidateCount: candidates.length,
        usedCandidateCount: mergeCandidates.length,
        candidateChars: compactCandidateJson.length,
      },
      3,
      15_000,
      session,
    )
    const changes = dedupeChanges(toFeatureChanges(merged.changes))
    return { changes: changes.filter((c) => c.type !== 'unchanged') }
  } catch (err) {
    logger.warn(
      `[KimiDiag] Step4 merge failed, fallback to local candidate conversion ${JSON.stringify({
        reason: String(err).slice(0, 300),
        candidateCount: candidates.length,
      })}`,
    )
    return { changes: candidatesToFallbackChanges(mergeCandidates) }
  }
}

export async function extractFeatureChanges(
  mergedContent: string,
  featureTreeSummary: string,
  coveredFeatures: string[] = [],
  session?: LlmSessionOptions,
): Promise<ExtractResult> {
  const { candidates } = await extractFeatureCandidates(mergedContent, featureTreeSummary, coveredFeatures, session)
  return mergeFeatureCandidates(candidates, mergedContent, featureTreeSummary, coveredFeatures, session)
}


// ─────────────────────────────────────────────────────────────────────────────
// Step 5: 业务概念图谱提取 (Neo4j Triplet Extraction)
// 从合并后的文本中提取业务实体及其相互关系，用于构建知识图谱
// ─────────────────────────────────────────────────────────────────────────────

export async function extractGraphTriplets(
  content: string,
  existingEntitiesText: string = '',
  session?: LlmSessionOptions,
): Promise<{ relations: OntologyRelation[] }> {
  const systemPrompt = await getPromptTemplateContent('graph.extract.system')
  const userContent = [
    `【系统已有词汇表】\n${existingEntitiesText || '（无）'}\n\n`,
    `【需求文档内容】\n${content.slice(0, MAX_CHARS_SINGLE)}`
  ].join('')
  return callKimiJson<{ relations: OntologyRelation[] }>(systemPrompt, userContent, 'Step5-知识图谱提取', 0.1, undefined, session)
}

export async function synthesizeBaselineFromKnowledge(params: {
  existingBaseline: string
  knowledgeUnits: Array<{ logicalChunkKey: string; title: string; content: string }>
  session?: LlmSessionOptions
}) {
  const systemPrompt = await getPromptTemplateContent('baseline.synthesis.system')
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
        systemPrompt,
        userContent,
        taskName,
        0.2,
        { chunkCount: group.length, depth },
        retryAttempts > 0 ? retryAttempts : 1,
        retryBaseDelayMs > 0 ? retryBaseDelayMs : 3_000,
        params.session,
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
        systemPrompt,
        mergedInput,
        `${taskName}-splitMerge`,
        0.2,
        { chunkCount: group.length, depth, splitFallback: true },
        retryAttempts > 0 ? retryAttempts : 1,
        retryBaseDelayMs > 0 ? retryBaseDelayMs : 3_000,
        params.session,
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
          systemPrompt,
          `【已有基线】\n${getBaselineExcerpt(finalContextChars)}\n\n【阶段结果】\n${JSON.stringify(batch)}`,
          `${taskName}-L${level}-${i + 1}`,
          0.2,
          { groupCount: batch.length, reduce: true, level },
          retryAttempts > 0 ? retryAttempts : 1,
          retryBaseDelayMs > 0 ? retryBaseDelayMs : 3_000,
          params.session,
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
            systemPrompt,
            `【已有基线】\n${getBaselineExcerpt(finalContextChars)}\n\n【阶段结果】\n${JSON.stringify(pair)}`,
            `${taskName}-forced-${level}-${Math.floor(i / 2) + 1}`,
            0.2,
            { groupCount: pair.length, reduce: true, level, forcedPairwise: true },
            retryAttempts > 0 ? retryAttempts : 1,
            retryBaseDelayMs > 0 ? retryBaseDelayMs : 3_000,
            params.session,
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
  // 可选：接入 ChatSession 的上下文底座
  sessionContext?: {
    summary?: string | null
    recentMessages?: Array<{ role: string; content: string }>
  }
  /** 传入 LLM 会话/调试元信息（含 sessionId 时仍会做 auditLlmCall） */
  llmSession?: LlmSessionOptions
}) {
  const systemPrompt = await getPromptTemplateContent('knowledge.qa.system')
  const historyText = params.sessionContext
    ? [
        params.sessionContext.summary ? `【会话长期摘要】\n${params.sessionContext.summary}` : '',
        params.sessionContext.recentMessages && params.sessionContext.recentMessages.length > 0
          ? `【最近对话】\n${params.sessionContext.recentMessages
              .map((m) => `${m.role}: ${String(m.content || '').slice(0, 800)}`)
              .join('\n')}`
          : '',
      ]
        .filter(Boolean)
        .join('\n\n')
    : ''

  const userContent = [
    historyText ? `${historyText}\n\n---分隔线---\n\n` : '',
    `【问题】\n${params.question}`,
    `\n\n【候选知识分片】\n${JSON.stringify(params.chunks)}`,
    `\n\n【候选结构化事实】\n${JSON.stringify(params.facts)}`,
  ].join('')
  return callKimiJson<{ answer: string; citations: Array<{ type: string; id: string; reason: string }> }>(
    systemPrompt,
    userContent,
    'KnowledgeQA',
    0.2,
    { chunkCount: params.chunks.length, factCount: params.facts.length },
    params.llmSession,
  )
}
