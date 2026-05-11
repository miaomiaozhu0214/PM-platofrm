// src/jobs/documentProcessor.ts
/**
 * 文档 AI 处理异步任务
 *
 * ═══════════════════════════════════════════════════════════════════
 * 进度推送设计（WebSocket 事件: aiTaskProgress）
 *
 *   每个 Step 发送三类事件：
 *     started   → 开始执行，前端显示 spinner
 *     success   → 执行成功，前端勾选该步骤
 *     retrying  → 自动重试（附带重试次数和错误摘要）
 *     failed    → 最终失败（含可重试标志），前端显示重试按钮
 *
 *   完整进度事件结构（事件名: aiTaskProgress）：
 *   {
 *     docId:       string
 *     step:        'parse'|'compare'|'extract'|'graph'（merge 为历史兼容）
 *     stepLabel:   '文档解析'|'版本比对'|'功能提取'|'图谱提取'
 *     stepIndex:   1|2|3|4
 *     event:       'started'|'success'|'retrying'|'failed'
 *     attempt:     number   // 当前第几次尝试
 *     maxAttempts: number
 *     error?:      string   // 失败或重试时的错误摘要
 *     taskId:      string   // AiTask.id，手动重试时传给后端
 *     payload?:    object   // success 时的摘要信息
 *   }
 *
 *   推送房间：
 *     productLine:{productLineId} — 产品线页面订阅
 *     doc:{docId}                 — 文档详情页订阅（subscribe:doc）
 *
 * ═══════════════════════════════════════════════════════════════════
 * 步骤级重试设计
 *
 *   每步最多自动重试 MAX_STEP_ATTEMPTS 次（默认3，指数退避）
 *   全部失败后：
 *     1. resumeContext 存入 AiTask（下一步所需的最小上下文）
 *     2. 文档标记 failed，推送 failed 事件（含 taskId）
 *     3. 前端展示"重试此步骤"按钮
 *
 *   手动重试接口：POST /api/ai-tasks/:taskId/retry
 *     - 从 resumeContext 恢复入参，从该步骤继续，后续步骤自动接着跑
 * ═══════════════════════════════════════════════════════════════════
 */

import { Queue, Worker, Job } from 'bullmq'
import IORedis from 'ioredis'
import { prisma } from '../utils/prisma'
import { logger } from '../utils/logger'
import { DocumentStatus, AiTaskType, AiTaskStatus, FeatureStatus, FeatureType } from '@prisma/client'
import { writeOntologyToNeo4j, getRelatedEntities, clearProductLineGraph, getAllEntitiesSummary } from '../utils/neo4j'
import {
  parseDocumentContent,
  compareDocumentsWithCursor,
  extractFeatureChanges,
  getFileContent,
  extractGraphTriplets
} from '../services/kimi.service'
import { buildFeatureTreeSummary, extractHtmlChunks, filterRelevantChunks, reconstructHtml, extractRichHtmlFromBuffer } from '../utils/documentParser'
import { io } from '../index'
import type { ParseResult, CompareResult, DifferenceDto } from '../types'
import type { LlmSessionOptions } from '../services/llmSessionAdapter.service'
import { marked } from 'marked'
import fs from 'fs'
import path from 'path'
import { buildStep4InputFromDiffs, persistKnowledgeFromContent, retrieveCompareKnowledgeContext } from '../services/knowledge.service'

// ─── 常量 ─────────────────────────────────────────────────────────────────────

const MAX_STEP_ATTEMPTS = Number(process.env.KIMI_STEP_MAX_ATTEMPTS) || 5
const RETRY_BASE_DELAY_MS = Number(process.env.KIMI_RETRY_BASE_DELAY_MS) || 15_000

const STEP_META: Record<string, { label: string; index: number }> = {
  parse:   { label: '文档解析',   index: 1 },
  compare: { label: '版本比对',   index: 2 },
  merge:   { label: '历史兼容-内容合并', index: 3 },
  extract: { label: '功能提取',   index: 3 },
  graph:   { label: '图谱提取',   index: 4 },
}

function getTimeoutPhaseFromError(err: unknown): string {
  return String(err).match(/\[(before_response|during_response|after_response_parse)\]/)?.[1] ?? 'unknown'
}

function classifyRootCause(timeoutPhase: string, err: unknown): string {
  const msg = String(err).toLowerCase()
  if (msg.includes('[coverage_incomplete]') || msg.includes('覆盖不完整')) return 'coverage_incomplete'
  if (timeoutPhase === 'before_response') {
    if (msg.includes('504') || msg.includes('gateway')) return 'gateway_timeout_before_response'
    return 'request_or_network_failure'
  }
  if (timeoutPhase === 'after_response_parse') {
    if (msg.includes('504')) return 'gateway_timeout_after_response'
    if (msg.includes('json') || msg.includes('parse')) return 'invalid_or_truncated_output'
    return 'response_parse_failure'
  }
  return 'unknown'
}

// ─── Redis & 队列 ─────────────────────────────────────────────────────────────

export const redisConnection = new IORedis(process.env.REDIS_URL!, {
  maxRetriesPerRequest: null,
  enableReadyCheck: false,
})

export function getProductLineQueueName(productLineId: string): string {
  return `doc-pl-${productLineId}`
}

export interface DocumentJobData {
  docId: string
  productLineId: string
  fileId: string | null // Kimi Files API file_id，预处理 Markdown 流程可为空
  fileType: 'docx' | 'pdf' | 'md' | 'html'
}

const activeWorkers = new Map<string, Worker<DocumentJobData>>()

export function getProductLineQueue(productLineId: string) {
  return new Queue<DocumentJobData>(getProductLineQueueName(productLineId), {
    connection: redisConnection as any,
    defaultJobOptions: {
      attempts: 1,           // BullMQ 层不重试；步骤级重试在应用层处理
      removeOnComplete: { count: 50 },
      removeOnFail: { count: 20 },
    },
    // Skip redis version check to support older redis versions
    skipVersionCheck: true,
  })
}

export async function enqueueDocumentJob(data: DocumentJobData): Promise<void> {
  const { productLineId, docId } = data
  const queue = getProductLineQueue(productLineId)
  const jobId = `doc-${docId}-${Date.now()}`
  await queue.add(`doc-${docId}`, data, { jobId })
  logger.info(`[Queue] docId=${docId} 已入队，产品线=${productLineId} jobId=${jobId}`)
  if (!activeWorkers.has(productLineId)) {
    const worker = createProductLineWorker(productLineId)
    activeWorkers.set(productLineId, worker)
    logger.info(`[Worker] 为产品线 ${productLineId} 创建 Worker`)
  }
  await queue.close()
}

function createProductLineWorker(productLineId: string): Worker<DocumentJobData> {
  const worker = new Worker<DocumentJobData>(
    getProductLineQueueName(productLineId),
    processDocument,
    {
      connection: new IORedis(process.env.REDIS_URL!, {
        maxRetriesPerRequest: null,
        enableReadyCheck: false,
      }) as any,
      concurrency: Number(process.env.WORKER_CONCURRENCY) || 2, // 允许单个产品线有一定的并发度
      lockDuration: 600000, // 10分钟锁，防止长时间请求被误判为stalled
      stalledInterval: 600000, // 10分钟stalled检测间隔
      // Skip redis version check to support older redis versions
      skipVersionCheck: true,
      limiter: {
        max: Number(process.env.BULLMQ_LIMITER_MAX) || 10, // 限制单位时间内的任务数
        duration: Number(process.env.BULLMQ_LIMITER_DURATION) || 60000, // 默认每分钟最多处理10个任务，防止大模型API并发超限
      }
    },
  )
  worker.on('completed', (job) => {
    logger.info(`[Worker] productLine=${productLineId} Job ${job.id} completed`)
  })
  worker.on('failed', (job, err) => {
    logger.error(`[Worker] productLine=${productLineId} Job ${job?.id} failed: ${err.message}`)
  })
  // 空闲 5 分钟后自动关闭
  let idleTimer: NodeJS.Timeout
  const resetIdleTimer = () => {
    clearTimeout(idleTimer)
    idleTimer = setTimeout(async () => {
      logger.info(`[Worker] 产品线 ${productLineId} 空闲，关闭 Worker`)
      await worker.close()
      activeWorkers.delete(productLineId)
    }, 5 * 60 * 1000)
  }
  worker.on('active', resetIdleTimer)
  resetIdleTimer()
  return worker
}

// ─── 进度推送（同时推送到产品线房间和文档专属房间） ─────────────────────────────

type ProgressEvent = 'started' | 'success' | 'retrying' | 'failed'

function emitProgress(
  productLineId: string,
  docId: string,
  step: AiTaskType,
  event: ProgressEvent,
  taskId: string,
  opts: {
    attempt?: number
    maxAttempts?: number
    error?: string
    payload?: Record<string, unknown>
  } = {},
) {
  const data = {
    docId,
    step,
    stepLabel:   STEP_META[step].label,
    stepIndex:   STEP_META[step].index,
    event,
    taskId,
    attempt:     opts.attempt     ?? 1,
    maxAttempts: opts.maxAttempts ?? MAX_STEP_ATTEMPTS,
    ...(opts.error   !== undefined && { error:   opts.error }),
    ...(opts.payload !== undefined && { payload: opts.payload }),
  }
  // 推送到产品线房间（列表页）
  io?.to(`productLine:${productLineId}`).emit('aiTaskProgress', data)
  // 推送到文档专属房间（详情页）
  io?.to(`doc:${docId}`).emit('aiTaskProgress', data)
  logger.info(`[Progress] docId=${docId} step=${step} event=${event} attempt=${data.attempt}`)
}

function emitDocStatus(
  productLineId: string,
  docId: string,
  status: DocumentStatus,
  extra?: Record<string, unknown>,
) {
  const data = { docId, status, ...extra }
  io?.to(`productLine:${productLineId}`).emit('documentStatusUpdate', data)
  io?.to(`doc:${docId}`).emit('documentStatusUpdate', data)
}

// ─── AiTask CRUD ──────────────────────────────────────────────────────────────

async function createAiTask(docId: string, type: AiTaskType) {
  return prisma.aiTask.create({
    data: {
      docId,
      type,
      status:      AiTaskStatus.running,
      attempt:     1,
      maxAttempts: MAX_STEP_ATTEMPTS,
      startedAt:   new Date(),
    },
  })
}

async function updateAiTaskSuccess(taskId: string, result: object) {
  await prisma.aiTask.update({
    where: { id: taskId },
    data: {
      status:     AiTaskStatus.success,
      result:     JSON.stringify(result),
      finishedAt: new Date(),
    },
  })
}

async function updateAiTaskFailed(
  taskId: string,
  error: unknown,
  isFinal: boolean,
  attempt: number,
  resumeContext?: object,
) {
  const current = await prisma.aiTask.findUnique({
    where: { id: taskId },
    select: { errorHistory: true },
  })
  const history: string[] = current?.errorHistory ? JSON.parse(current.errorHistory) : []
  history.push(String(error).slice(0, 500))

  await prisma.aiTask.update({
    where: { id: taskId },
    data: {
      status:       isFinal ? AiTaskStatus.failed : AiTaskStatus.retrying,
      attempt,
      error:        String(error).slice(0, 2000),
      errorHistory: JSON.stringify(history),
      finishedAt:   isFinal ? new Date() : null,
      ...(isFinal && resumeContext ? { resumeContext: JSON.stringify(resumeContext) } : {}),
    },
  })
}

async function markAiTaskRetrying(taskId: string, attempt: number) {
  await prisma.aiTask.update({
    where: { id: taskId },
    data: { status: AiTaskStatus.retrying, attempt, startedAt: new Date() },
  })
}

// ─── 步骤级带重试执行器 ───────────────────────────────────────────────────────

/**
 * 执行某个 AI 步骤，失败时自动指数退避重试。
 * 达到最大重试次数后，将 resumeContext 写入 AiTask，并向上抛出错误。
 */
async function runWithRetry<T>(
  productLineId: string,
  docId: string,
  step: AiTaskType,
  taskId: string,
  fn: () => Promise<T>,
  resumeContextFn?: (err: unknown) => object,
): Promise<T> {
  let lastErr: unknown

  for (let attempt = 1; attempt <= MAX_STEP_ATTEMPTS; attempt++) {
    if (attempt > 1) {
      const delay = RETRY_BASE_DELAY_MS * Math.pow(2, attempt - 2)
      logger.info(`[Retry] step=${step} attempt=${attempt} 等待 ${delay}ms`)
      await new Promise((r) => setTimeout(r, delay))
      await markAiTaskRetrying(taskId, attempt)
      emitProgress(productLineId, docId, step, 'retrying', taskId, {
        attempt,
        maxAttempts: MAX_STEP_ATTEMPTS,
        error: String(lastErr).slice(0, 200),
      })
    }

    try {
      return await fn()
    } catch (err) {
      lastErr = err
      logger.warn(`[Retry] step=${step} attempt=${attempt}/${MAX_STEP_ATTEMPTS} 失败: ${String(err).slice(0, 200)}`)

      if (attempt === MAX_STEP_ATTEMPTS) {
        const resumeCtx = resumeContextFn ? resumeContextFn(err) : {}
        await updateAiTaskFailed(taskId, err, true, attempt, resumeCtx)
        emitProgress(productLineId, docId, step, 'failed', taskId, {
          attempt,
          maxAttempts: MAX_STEP_ATTEMPTS,
          error: String(err).slice(0, 300),
        })
        throw err
      } else {
        await updateAiTaskFailed(taskId, err, false, attempt)
      }
    }
  }

  throw lastErr
}

// ─── 标记文档失败 ─────────────────────────────────────────────────────────────

async function markDocumentFailed(docId: string, productLineId: string, error: string) {
  logger.error(`[Job] 文档最终失败 docId=${docId}: ${error}`)
  await prisma.$transaction([
    prisma.document.update({
      where: { id: docId },
      data: { status: DocumentStatus.failed, errorMessage: error.slice(0, 1000) },
    }),
    prisma.productLine.update({
      where: { id: productLineId },
      data: { isProcessing: false },
    }),
  ])
  emitDocStatus(productLineId, docId, DocumentStatus.failed)
}

export function buildCompareTaskResult(compareResult: CompareResult) {
  return {
    hasConflict: compareResult.hasConflict,
    conflictCount: compareResult.conflicts.length,
    diffCount: compareResult.differences.length,
    differences: compareResult.differences,
    conflicts: compareResult.conflicts,
    compareMode: compareResult.compareMode,
    confidence: compareResult.confidence,
    requiresManualReview: compareResult.requiresManualReview ?? false,
    manualReviewReason: compareResult.manualReviewReason,
    evidenceSummary: compareResult.evidenceSummary,
  }
}

async function fetchRelatedEntitiesForCompare(productLineId: string, coveredFeatures: string[]) {
  let relatedEntities: string[] = []
  if (!coveredFeatures || coveredFeatures.length === 0) return relatedEntities
  try {
    const queryWords = coveredFeatures
      .map((f) => {
        const parts = f.split(/[>（）()、，,]/).map((s) => s.trim()).filter(Boolean)
        return parts.length > 0 ? parts[parts.length - 1] : f
      })
      .filter((w) => w.length > 1 && !['新增', '修改', '删除', '取消'].includes(w))
    if (queryWords.length > 0) {
      relatedEntities = await getRelatedEntities(productLineId, queryWords)
      if (relatedEntities.length > 0) {
        logger.info(`[Job] Step2 注入图谱知识: 发现 ${relatedEntities.length} 个潜在相关下游节点`)
      }
    }
  } catch (graphErr) {
    logger.error(`[Job] Step2 图谱查询失败 (可忽略): ${graphErr}`)
  }
  return relatedEntities
}

export async function executeCompareWithFallback(params: {
  productLineId: string
  baselineContent: string
  parseResult: ParseResult
  session?: LlmSessionOptions
}): Promise<{ compareResult: CompareResult; step4BaselineReference: string }> {
  const { productLineId, baselineContent, parseResult, session } = params
  const relatedEntities = await fetchRelatedEntitiesForCompare(productLineId, parseResult.coveredFeatures)

  if (baselineContent.trim()) {
    const originalChunks = extractHtmlChunks(baselineContent)
    const { relevantIndices } = filterRelevantChunks(originalChunks, parseResult.coveredFeatures, relatedEntities)
    logger.info(`[Job] 切片优化: 原文档共 ${originalChunks.length} 块，结合图谱知识提取相关 ${relevantIndices.length} 块准备用于后续比对和合并。`)
    const compareResult = await compareDocumentsWithCursor({
      baselineContent,
      targetContent: parseResult.content,
      parseResult,
      relatedEntitiesFromGraph: relatedEntities,
      compareMode: 'full_baseline',
      confidence: 'high',
      requiresManualReview: false,
      evidenceSummary: {
        chunkCount: relevantIndices.length,
        matchedFeatureCount: parseResult.coveredFeatures.length,
        graphHintCount: relatedEntities.length,
        usedFallback: false,
      },
      session,
    })
    return { compareResult, step4BaselineReference: baselineContent }
  }

  const knowledgeContext = await retrieveCompareKnowledgeContext({
    productLineId,
    coveredFeatures: parseResult.coveredFeatures,
    parsedContent: parseResult.content,
    relatedEntities,
  })

  const evidenceSummary = {
    chunkCount: knowledgeContext.chunks.length,
    matchedFeatureCount: knowledgeContext.matchedFeatureCount,
    graphHintCount: relatedEntities.length,
    usedFallback: knowledgeContext.usedFallback,
  }

  if (knowledgeContext.chunks.length === 0) {
    return {
      compareResult: {
        hasConflict: false,
        conflicts: [],
        differences: [],
        compareMode: 'no_evidence_skip',
        confidence: 'low',
        requiresManualReview: true,
        manualReviewReason: '未召回到可用于比对的历史知识分片，已跳过自动比对',
        evidenceSummary,
      },
      step4BaselineReference: '',
    }
  }

  const weakEvidence =
    knowledgeContext.chunks.length < 3
    || knowledgeContext.totalChunkChars < 2_000
    || (parseResult.coveredFeatures.length > 0 && knowledgeContext.matchedFeatureCount === 0)
  const requiresManualReview = weakEvidence || knowledgeContext.riskSignals.length > 0
  const manualReasons: string[] = []
  if (weakEvidence) manualReasons.push('命中知识分片不足，当前结论为低置信结果')
  if (knowledgeContext.riskSignals.length > 0) manualReasons.push(`涉及高风险关键词：${knowledgeContext.riskSignals.join('、')}`)

  const compareResult = await compareDocumentsWithCursor({
    knowledgeChunks: knowledgeContext.chunks,
    targetContent: parseResult.content,
    parseResult,
    relatedEntitiesFromGraph: relatedEntities,
    compareMode: weakEvidence ? 'knowledge_chunks_weak' : 'knowledge_chunks',
    confidence: weakEvidence ? 'low' : 'medium',
    requiresManualReview,
    manualReviewReason: manualReasons.join('；') || undefined,
    evidenceSummary,
    session,
  })
  const step4BaselineReference = knowledgeContext.chunks
    .map((chunk) => `<h3>${chunk.title || '历史知识片段'}</h3>${chunk.content}`)
    .join('\n')
  return { compareResult, step4BaselineReference }
}

// ═════════════════════════════════════════════════════════════════════════════
// 主处理函数
// ═════════════════════════════════════════════════════════════════════════════

async function processDocument(job: Job<DocumentJobData>): Promise<void> {
  const { docId, productLineId, fileId, fileType } = job.data

  logger.info(`[Job] ▶ 开始处理文档 docId=${docId} productLine=${productLineId} fileId=${fileId}`)

  // 检查产品线是否正在处理其他文档（如果遇到意外并发）
  const plCheck = await prisma.productLine.findUnique({ where: { id: productLineId } })
  if (!plCheck) { logger.error(`[Job] 产品线不存在 ${productLineId}`); return }
  
  // 检查当前文档是否在其他地方被标记为冲突或失败
  const currentDocCheck = await prisma.document.findUnique({ where: { id: docId } })
  if (currentDocCheck?.status === DocumentStatus.conflict || currentDocCheck?.status === DocumentStatus.failed) {
    logger.info(`[Job] 文档 ${docId} 状态已为 ${currentDocCheck.status}，跳过处理`)
    return
  }

  // 检查是否有前置未完成的文档（防御性检查，确保顺序）
  const previousPendingDocs = await prisma.document.findFirst({
    where: {
      productLineId,
      createdAt: { lt: currentDocCheck?.createdAt },
      status: { in: [DocumentStatus.waiting, DocumentStatus.waiting_ai, DocumentStatus.processing, DocumentStatus.graph_processing, DocumentStatus.conflict] }
    }
  })
  
  if (previousPendingDocs) {
    logger.warn(`[Job] 发现排在前面的文档 ${previousPendingDocs.id} 尚未处理完成（当前状态：${previousPendingDocs.status}）。将当前任务重新入队推迟执行。`)
    // 抛出错误让 BullMQ 延迟重试，或者手动延迟
    await job.moveToDelayed(Date.now() + 10000, job.token!)
    return
  }

  // 更新状态为 processing
  await prisma.$transaction([
    prisma.document.update({
      where: { id: docId },
      data: { status: DocumentStatus.processing },
    }),
    prisma.productLine.update({
      where: { id: productLineId },
      data: { isProcessing: true },
    }),
  ])
  emitDocStatus(productLineId, docId, DocumentStatus.processing)
  const firstDoc = await prisma.document.findFirst({
    where: { productLineId },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true },
  })
  const forcedDocType = firstDoc?.id === docId ? 'full' : 'partial'

  // ─── Step 1: 文档解析（带重试） ────────────────────────────────────────────
  const parseTask = await createAiTask(docId, AiTaskType.parse)
  emitProgress(productLineId, docId, AiTaskType.parse, 'started', parseTask.id)

  let parseResult: ParseResult

  try {
    // If summary is already populated (from early parse step in upload), we skip full parsing to save time/tokens
    // Or we could parse it again but just not overwrite it if the frontend already confirmed it.
    // For simplicity, we re-parse to get coveredFeatures
    const rawText = currentDocCheck?.preprocessedMarkdown?.trim()
      || currentDocCheck?.parsedContent?.trim()
      || (fileId ? await getFileContent(fileId) : '')
    if (!rawText || rawText.trim().length < 50) throw new Error('文档内容为空或过短，无法解析')
    parseResult = await runWithRetry(
      productLineId, docId, AiTaskType.parse, parseTask.id,
      async () => {
        return parseDocumentContent(rawText, forcedDocType)
      },
      (err) => ({ step: 'parse', fileType, errorMsg: String(err) }),
    )

    // Only update summary if it wasn't already set by the user/upload step
    const currentDoc = await prisma.document.findUnique({ where: { id: docId } })
    
    await prisma.document.update({
      where: { id: docId },
      data: {
        parsedContent: parseResult.content, // Ensure we save the full content, not sliced
        summary: currentDoc?.summary || parseResult.summary.slice(0, 500),
      },
    })
    
    await updateAiTaskSuccess(parseTask.id, {
      docType:         parseResult.docType,
      coveredFeatures: parseResult.coveredFeatures,
      summary:         currentDoc?.summary || parseResult.summary,
    })
    emitProgress(productLineId, docId, AiTaskType.parse, 'success', parseTask.id, {
      payload: { docType: parseResult.docType, coveredCount: parseResult.coveredFeatures.length },
    })
  } catch (err) {
    // 如果是 getFileContent 之类的外部错误抛出，我们需要确保 AiTask 也被标记为失败
    await updateAiTaskFailed(parseTask.id, String(err), true, 1)
    await markDocumentFailed(docId, productLineId, `Step1 解析失败：${String(err)}`)
    return
  }

  // ─── 如果是全量文档或首次基线文档，清空旧知识图谱 ────────────────────────────────
  const freshPL = await prisma.productLine.findUnique({ where: { id: productLineId } })
  const baselineContent = freshPL?.currentMergedContent ?? ''

  if (parseResult.docType === 'full' || !baselineContent.trim()) {
    try {
      await clearProductLineGraph(productLineId)
      logger.info(`[Job] 已清空产品线 ${productLineId} 的历史知识图谱数据 (原因: 全量文档或首次上传)`)
    } catch (graphErr) {
      logger.error(`[Job] 清空历史知识图谱数据失败: ${graphErr}`)
    }
  }

  // ─── Step 2: 版本比对（带重试） ────────────────────────────────────────────
  const compareTask = await createAiTask(docId, AiTaskType.compare)
  emitProgress(productLineId, docId, AiTaskType.compare, 'started', compareTask.id)

  let compareResult: CompareResult
  let step4BaselineReference = baselineContent

  try {
    const compareExecution = await runWithRetry(
      productLineId, docId, AiTaskType.compare, compareTask.id,
      () => executeCompareWithFallback({ productLineId, baselineContent, parseResult }),
      (err) => ({
        step: 'compare',
        parsedContent:   parseResult.content.slice(0, 50_000),
        coveredFeatures: parseResult.coveredFeatures,
        docType:         parseResult.docType,
        errorMsg:        String(err),
      }),
    )
    compareResult = compareExecution.compareResult
    step4BaselineReference = compareExecution.step4BaselineReference
    await updateAiTaskSuccess(compareTask.id, buildCompareTaskResult(compareResult))
    emitProgress(productLineId, docId, AiTaskType.compare, 'success', compareTask.id, {
      payload: {
        hasConflict:   compareResult.hasConflict,
        conflictCount: compareResult.conflicts.length,
        compareMode: compareResult.compareMode,
        confidence: compareResult.confidence,
        requiresManualReview: compareResult.requiresManualReview ?? false,
      },
    })
  } catch (err) {
    // 确保任务状态能正确流转
    await updateAiTaskFailed(compareTask.id, String(err), true, 1)
    await markDocumentFailed(docId, productLineId, `Step2 比对失败：${String(err)}`)
    return
  }

  // ─── 有冲突 → 创建工单，暂停队列 ─────────────────────────────────────────
  if (compareResult.hasConflict && compareResult.conflicts.length > 0) {
    try {
      // 先删除可能存在的旧冲突工单（例如重试场景下）
      await prisma.conflictOrder.deleteMany({
        where: { docId }
      })

      await prisma.$transaction([
        prisma.conflictOrder.create({
          data: {
            docId,
            productLineId,
            items: {
              create: compareResult.conflicts.map((c) => ({
                description:  c.description,
                originalText: c.originalText,
                targetText:   c.targetText,
              })),
            },
          },
        }),
        prisma.document.update({
          where: { id: docId },
          data: { status: DocumentStatus.conflict },
        }),
      ])
      emitDocStatus(productLineId, docId, DocumentStatus.conflict, {
        conflictCount: compareResult.conflicts.length,
      })
    } catch (err) {
      await markDocumentFailed(docId, productLineId, `创建冲突工单失败：${String(err)}`)
    }
    return
  }

  if (compareResult.compareMode === 'no_evidence_skip') {
    logger.info(`[Job] 产品线无基线且无有效知识证据，回退学习链路 docId=${docId}`)
    const currentDoc = await prisma.document.findUnique({ where: { id: docId } })
    const learningContent = await handleFirstDocument(parseResult, currentDoc?.fileUrl)
    await runStep4AndFinalize(docId, productLineId, learningContent, parseResult.coveredFeatures, undefined, learningContent)
    return
  }

  const step4Input = buildStep4InputFromDiffs(
    step4BaselineReference,
    compareResult.differences as DifferenceDto[],
  )
  await runStep4AndFinalize(docId, productLineId, step4Input, parseResult.coveredFeatures, undefined, parseResult.content)
}

// ─── 第一份文档建立基线 ───────────────────────────────────────────────────────

export async function handleFirstDocument(
  parseResult: ParseResult,
  fileUrl?: string | null,
): Promise<string> {
  let htmlContent = ''

  try {
    // 尝试使用 mammoth 提取高保真 HTML（主要针对 docx）
    if (fileUrl) {
      // fileUrl 可能是本地路径或模拟的 OSS URL，这里为了演示，假设是本地路径或可以通过路径找到
      // 实际上在之前的路由中，我们保存到了 uploads 目录。我们需要提取实际的本地路径。
      let localPath = ''
      if (fileUrl.startsWith('/uploads/')) {
        // 本地相对路径模式
        localPath = path.join(process.cwd(), 'public', fileUrl)
      } else if (fileUrl.startsWith('http')) {
        // 如果是完整的 URL（如 OSS_BASE_URL），尝试从 URL 中提取文件名并在本地 public/uploads 中寻找
        const fileName = fileUrl.split('/').pop()
        if (fileName) {
          localPath = path.join(process.cwd(), 'public', 'uploads', fileName)
        }
      } else {
        localPath = path.join(process.cwd(), fileUrl)
      }

      if (localPath && fs.existsSync(localPath)) {
        const ext = path.extname(localPath).toLowerCase().slice(1)
        if (ext === 'docx') {
          logger.info(`[Job] 尝试提取高保真 HTML: ${localPath}`)
          const buffer = fs.readFileSync(localPath)
          const richHtml = await extractRichHtmlFromBuffer(buffer, 'docx')
          if (richHtml) {
            htmlContent = richHtml
            logger.info(`[Job] 成功提取高保真 HTML，长度: ${htmlContent.length}`)
          }
        }
      } else {
        logger.warn(`[Job] 找不到本地文件，无法提取高保真 HTML: ${localPath}`)
      }
    }
  } catch (err) {
    logger.error(`[Job] 提取高保真 HTML 失败，回退到普通文本解析: ${err}`)
  }

  // 如果无法提取高保真 HTML（例如是 PDF，或者文件丢失），降级回退到 Markdown 解析
  if (!htmlContent) {
    logger.info(`[Job] 使用降级方案解析 Markdown 为 HTML`)
    // 预处理：将 ASCII 表格（以 +--- 或 +=== 或 | 开头）包裹在代码块中，防止 marked 破坏其格式
    let contentToParse = parseResult.content;
    const tableRegex = /(?:^(?:\+[-=]+|\|).*?(?:\n|$))+/gm;
    contentToParse = contentToParse.replace(tableRegex, (match) => '\n```text\n' + match.trim() + '\n```\n');

    // 使用 marked 将 Markdown 格式的原始文本转换为标准的 HTML
    htmlContent = await marked.parse(contentToParse)
  }
  
  return htmlContent
}

// ─── Step 4 + 收尾（公开，供冲突解决后 / 手动重试调用） ──────────────────────

export async function runStep4AndFinalize(
  docId: string,
  productLineId: string,
  step4Content: string,
  coveredFeatures: string[],
  existingTaskId?: string,
  knowledgeSourceContent?: string,
  session?: LlmSessionOptions,
): Promise<void> {
  const extractTaskId = existingTaskId ?? (await createAiTask(docId, AiTaskType.extract)).id
  emitProgress(productLineId, docId, AiTaskType.extract, 'started', extractTaskId)

  try {
    const existingFeatures = await prisma.feature.findMany({
      where:  { productLineId, status: { not: FeatureStatus.deleted } },
      select: { id: true, parentId: true, name: true, description: true },
    })
    const featureTreeSummary = buildFeatureTreeSummary(existingFeatures)

    const extractResult = await runWithRetry(
      productLineId, docId, AiTaskType.extract, extractTaskId,
      () => extractFeatureChanges(step4Content, featureTreeSummary, coveredFeatures, session),
      (err) => ({
        step:            'extract',
        mergedSnippet:   step4Content.slice(0, 20_000),
        coveredFeatures,
        errorMsg:        String(err),
      }),
    )

    await updateAiTaskSuccess(extractTaskId, {
      changeCount:     extractResult.changes.length,
      coveredFeatures,
    })
    emitProgress(productLineId, docId, AiTaskType.extract, 'success', extractTaskId, {
      payload: { changeCount: extractResult.changes.length },
    })

    const sourceContent = (knowledgeSourceContent && knowledgeSourceContent.trim()) ? knowledgeSourceContent : step4Content
    await applyFeatureChanges(docId, productLineId, sourceContent, extractResult.changes as any)
  } catch (err) {
    logger.error(`[Job] Step4 提取失败 docId=${docId}:`, err)
    if (extractTaskId) {
      await updateAiTaskFailed(extractTaskId, String(err), true, 1)
    }
    await markDocumentFailed(docId, productLineId, `Step4 功能提取失败：${String(err)}`)
    return
  }
}

// ─── 写入功能变更 + 更新产品线 ───────────────────────────────────────────────

async function applyFeatureChanges(
  docId: string,
  productLineId: string,
  knowledgeContent: string,
  changes: Array<{
    path: string[]
    nodeType?: 'module' | 'feature'
    type: FeatureStatus
    name: string
    description: string
  }>,
) {
  const doc = await prisma.document.findUnique({ where: { id: docId }, select: { fileName: true } })
  const docName = doc?.fileName ?? docId

  const allFeatures = await prisma.feature.findMany({
    where:  { productLineId },
    select: { id: true, parentId: true, name: true },
  })
  const pathToId = new Map<string, string>()
  const getNodePath = (id: string): string => {
    const f = allFeatures.find((x) => x.id === id)
    if (!f) return ''
    return f.parentId ? `${getNodePath(f.parentId)}>${f.name}` : f.name
  }
  for (const f of allFeatures) pathToId.set(getNodePath(f.id), f.id)

  await prisma.$transaction(async (tx) => {
    for (const change of changes) {
      const fullPath  = change.path.join('>')
      const existingId = pathToId.get(fullPath)

      if (change.type === FeatureStatus.added || !existingId) {
        let parentId: string | null = null
        if (change.path.length > 1) {
          const parentPath = change.path.slice(0, -1).join('>')
          parentId = pathToId.get(parentPath) ?? null
          if (!parentId && change.path.length === 2) {
            const parentName = change.path[0]
            const newParent = await tx.feature.create({
              data: {
                productLineId,
                name:   parentName,
                type:   FeatureType.module,
                status: FeatureStatus.added,
                order:  999,
              },
            })
            parentId = newParent.id
            pathToId.set(parentName, parentId)
            await tx.featureHistory.create({
              data: {
                featureId:   newParent.id,
                docId,
                docName,
                type:        FeatureStatus.added,
                description: `模块"${parentName}"（自动创建）`,
              },
            })
          }
        }
        const inferredType =
          change.nodeType === 'module' || change.path.length === 1
            ? FeatureType.module
            : FeatureType.feature
        const newFeature = await tx.feature.create({
          data: {
            productLineId,
            parentId,
            name:        change.name,
            description: change.description,
            type:        inferredType,
            status:      FeatureStatus.added,
            order:       999,
          },
        })
        pathToId.set(fullPath, newFeature.id)
        await tx.featureHistory.create({
          data: {
            featureId:   newFeature.id,
            docId,
            docName,
            type:        FeatureStatus.added,
            description: change.description,
          },
        })
      } else if (change.type === FeatureStatus.modified && existingId) {
        await tx.feature.update({
          where: { id: existingId },
          data:  { name: change.name, description: change.description, status: FeatureStatus.modified },
        })
        await tx.featureHistory.create({
          data: {
            featureId:   existingId,
            docId,
            docName,
            type:        FeatureStatus.modified,
            description: change.description,
          },
        })
      } else if (change.type === FeatureStatus.deleted && existingId) {
        await tx.feature.update({
          where: { id: existingId },
          data:  { status: FeatureStatus.deleted },
        })
        const feature = allFeatures.find((f) => f.id === existingId)
        await tx.featureHistory.create({
          data: {
            featureId:   feature?.parentId ?? existingId,
            docId,
            docName,
            type:        FeatureStatus.deleted,
            description: `功能节点"${change.name}"已删除`,
          },
        })
      }
    }

    await tx.document.update({
      where: { id: docId },
      data:  { status: DocumentStatus.success },
    })
    await tx.productLine.update({
      where: { id: productLineId },
      data: { isProcessing: false },
    })
  })

  await persistKnowledgeFromContent({
    productLineId,
    docId,
    content: knowledgeContent,
    changes: changes.map((c) => ({
      path: c.path,
      type: c.type,
      name: c.name,
      description: c.description,
    })),
  })
  emitDocStatus(productLineId, docId, DocumentStatus.success)
}

async function finalizeSuccess(docId: string, productLineId: string, mergedContent: string) {
  await prisma.$transaction([
    prisma.productLine.update({
      where: { id: productLineId },
      data:  { currentMergedContent: mergedContent, version: { increment: 1 }, isProcessing: false },
    }),
    prisma.document.update({
      where: { id: docId },
      data:  { status: DocumentStatus.success },
    }),
  ])
  emitDocStatus(productLineId, docId, DocumentStatus.success)
}

// ─── 服务重启后恢复 Worker ─────────────────────────────────────────────────────

export async function restoreActiveWorkers(): Promise<void> {
  const [processingPLs, processingDocs] = await Promise.all([
    prisma.productLine.findMany({
      where:  { isProcessing: true, deletedAt: null },
      select: { id: true },
    }),
    prisma.document.findMany({
      where:    { status: DocumentStatus.processing },
      select:   { productLineId: true },
      distinct: ['productLineId'],
    }),
  ])
  const ids = new Set([
    ...processingPLs.map((p) => p.id),
    ...processingDocs.map((d) => d.productLineId),
  ])
  for (const id of ids) {
    if (!activeWorkers.has(id)) {
      activeWorkers.set(id, createProductLineWorker(id))
      logger.info(`[Worker] 恢复产品线 ${id} 的 Worker`)
    }
  }
  logger.info(`[Worker] 共恢复 ${activeWorkers.size} 个产品线 Worker`)
}

export async function closeAllWorkers(): Promise<void> {
  await Promise.all(Array.from(activeWorkers.values()).map((w) => w.close()))
  activeWorkers.clear()
  logger.info('[Worker] 所有 Worker 已关闭')
}


export async function runStep5AndFinalize(
  docId: string,
  productLineId: string,
  mergedContent: string,
  existingTaskId?: string,
  session?: LlmSessionOptions,
) {
  const graphTaskId = existingTaskId ?? (await createAiTask(docId, AiTaskType.graph)).id
  emitProgress(productLineId, docId, AiTaskType.graph, 'started', graphTaskId)

  try {
    // 获取系统中已有的图谱实体名称，供 Kimi 提取时参考对齐
    const existingEntities = await getAllEntitiesSummary(productLineId)
    // 获取功能树中的已有模块和功能名称，也作为参考实体传入
    const existingFeatures = await prisma.feature.findMany({
      where: { productLineId, status: { not: FeatureStatus.deleted } },
      select: { name: true, type: true }
    })
    const featureNames = existingFeatures.map(f => `${f.name} (Feature)`)
    
    // 合并并去重
    const allKnownEntities = Array.from(new Set([...existingEntities, ...featureNames]))
    const knownEntitiesText = allKnownEntities.join('\n')

    const graphResult = await runWithRetry(
      productLineId, docId, AiTaskType.graph, graphTaskId,
      () => extractGraphTriplets(mergedContent, knownEntitiesText, session),
      (err) => ({
        step: 'graph',
        errorMsg: String(err),
      }),
    )
    
    if (graphResult.relations && graphResult.relations.length > 0) {
      await writeOntologyToNeo4j(productLineId, graphResult.relations)
    }

    await updateAiTaskSuccess(graphTaskId, { tripletCount: graphResult.relations?.length || 0 })
    emitProgress(productLineId, docId, AiTaskType.graph, 'success', graphTaskId, {
      payload: { tripletCount: graphResult.relations?.length || 0 }
    })
  } catch (graphErr) {
    logger.error(`[Job] Step5 图谱提取失败 docId=${docId}:`, graphErr)
    await updateAiTaskFailed(graphTaskId, String(graphErr), true, 1)
    await prisma.$transaction([
      prisma.document.update({ where: { id: docId }, data: { status: DocumentStatus.graph_failed, errorMessage: String(graphErr).slice(0, 1000) } }),
      prisma.productLine.update({ where: { id: productLineId }, data: { isProcessing: false } })
    ])
    emitDocStatus(productLineId, docId, DocumentStatus.graph_failed)
    return
  }

  await finalizeSuccess(docId, productLineId, mergedContent)
  logger.info(`[Job] ✔ 文档处理全部完成 docId=${docId}`)
}
