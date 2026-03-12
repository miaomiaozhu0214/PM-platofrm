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
 *     step:        'parse'|'compare'|'merge'|'extract'
 *     stepLabel:   '文档解析'|'版本比对'|'内容合并'|'功能提取'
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
import {
  parseDocumentContent,
  compareDocuments,
  mergeDocuments,
  mergeAfterConflictResolution,
  extractFeatureChanges,
} from '../services/kimi.service'
import { extractTextFromBuffer, buildFeatureTreeSummary } from '../utils/documentParser'
import { io } from '../index'
import type { ParseResult, CompareResult, DifferenceDto } from '../types'

// ─── 常量 ─────────────────────────────────────────────────────────────────────

const MAX_STEP_ATTEMPTS = Number(process.env.KIMI_STEP_MAX_ATTEMPTS) || 3
const RETRY_BASE_DELAY_MS = Number(process.env.KIMI_RETRY_BASE_DELAY_MS) || 8_000

const STEP_META: Record<AiTaskType, { label: string; index: number }> = {
  parse:   { label: '文档解析',   index: 1 },
  compare: { label: '版本比对',   index: 2 },
  merge:   { label: '内容合并',   index: 3 },
  extract: { label: '功能提取',   index: 4 },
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
  fileBuffer: { type: 'Buffer'; data: number[] } | Buffer
  fileType: 'docx' | 'pdf'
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
  })
}

export async function enqueueDocumentJob(data: DocumentJobData): Promise<void> {
  const { productLineId, docId } = data
  const queue = getProductLineQueue(productLineId)
  await queue.add(`doc-${docId}`, data, { jobId: `doc-${docId}` })
  logger.info(`[Queue] docId=${docId} 已入队，产品线=${productLineId}`)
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
      concurrency: 1,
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

// ═════════════════════════════════════════════════════════════════════════════
// 主处理函数
// ═════════════════════════════════════════════════════════════════════════════

async function processDocument(job: Job<DocumentJobData>): Promise<void> {
  const { docId, productLineId, fileType } = job.data

  const fileBuffer = Buffer.isBuffer(job.data.fileBuffer)
    ? job.data.fileBuffer
    : Buffer.from((job.data.fileBuffer as { type: 'Buffer'; data: number[] }).data)

  logger.info(`[Job] ▶ 开始处理文档 docId=${docId} productLine=${productLineId}`)

  const productLine = await prisma.productLine.findUnique({ where: { id: productLineId } })
  if (!productLine) { logger.error(`[Job] 产品线不存在 ${productLineId}`); return }

  await prisma.productLine.update({ where: { id: productLineId }, data: { isProcessing: true } })

  // ─── Step 1: 文档解析（带重试） ────────────────────────────────────────────
  const parseTask = await createAiTask(docId, AiTaskType.parse)
  emitProgress(productLineId, docId, AiTaskType.parse, 'started', parseTask.id)

  let parseResult: ParseResult

  try {
    parseResult = await runWithRetry(
      productLineId, docId, AiTaskType.parse, parseTask.id,
      async () => {
        const rawText = await extractTextFromBuffer(fileBuffer, fileType)
        if (!rawText || rawText.trim().length < 50) throw new Error('文档内容为空或过短，无法解析')
        return parseDocumentContent(rawText)
      },
      (err) => ({ step: 'parse', fileType, errorMsg: String(err) }),
    )

    await prisma.document.update({
      where: { id: docId },
      data: {
        parsedContent: parseResult.content.slice(0, 200_000),
        summary:       parseResult.summary.slice(0, 500),
      },
    })
    await updateAiTaskSuccess(parseTask.id, {
      docType:         parseResult.docType,
      coveredFeatures: parseResult.coveredFeatures,
      summary:         parseResult.summary,
    })
    emitProgress(productLineId, docId, AiTaskType.parse, 'success', parseTask.id, {
      payload: { docType: parseResult.docType, coveredCount: parseResult.coveredFeatures.length },
    })
  } catch (err) {
    await markDocumentFailed(docId, productLineId, `Step1 解析失败：${String(err)}`)
    return
  }

  // ─── Step 2: 版本比对（带重试） ────────────────────────────────────────────
  const freshPL = await prisma.productLine.findUnique({ where: { id: productLineId } })
  const baselineContent = freshPL?.currentMergedContent ?? ''

  if (!baselineContent.trim()) {
    logger.info(`[Job] 产品线无基线，第一份文档建立基线 docId=${docId}`)
    const compareTask = await createAiTask(docId, AiTaskType.compare)
    emitProgress(productLineId, docId, AiTaskType.compare, 'started', compareTask.id)
    await updateAiTaskSuccess(compareTask.id, { skipped: true, reason: 'no_baseline' })
    emitProgress(productLineId, docId, AiTaskType.compare, 'success', compareTask.id, {
      payload: { skipped: true },
    })
    await handleFirstDocument(docId, productLineId, parseResult)
    return
  }

  const compareTask = await createAiTask(docId, AiTaskType.compare)
  emitProgress(productLineId, docId, AiTaskType.compare, 'started', compareTask.id)

  let compareResult: CompareResult

  try {
    compareResult = await runWithRetry(
      productLineId, docId, AiTaskType.compare, compareTask.id,
      () => compareDocuments(baselineContent, parseResult.content, parseResult),
      (err) => ({
        step: 'compare',
        parsedContent:   parseResult.content.slice(0, 50_000),
        coveredFeatures: parseResult.coveredFeatures,
        docType:         parseResult.docType,
        errorMsg:        String(err),
      }),
    )
    await updateAiTaskSuccess(compareTask.id, {
      hasConflict:   compareResult.hasConflict,
      conflictCount: compareResult.conflicts.length,
      diffCount:     compareResult.differences.length,
    })
    emitProgress(productLineId, docId, AiTaskType.compare, 'success', compareTask.id, {
      payload: {
        hasConflict:   compareResult.hasConflict,
        conflictCount: compareResult.conflicts.length,
      },
    })
  } catch (err) {
    await markDocumentFailed(docId, productLineId, `Step2 比对失败：${String(err)}`)
    return
  }

  // ─── 有冲突 → 创建工单，暂停队列 ─────────────────────────────────────────
  if (compareResult.hasConflict && compareResult.conflicts.length > 0) {
    try {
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

  // ─── Step 3: 自动合并（带重试） ────────────────────────────────────────────
  const mergeTask = await createAiTask(docId, AiTaskType.merge)
  emitProgress(productLineId, docId, AiTaskType.merge, 'started', mergeTask.id)

  let mergedContent: string

  try {
    const mergeResult = await runWithRetry(
      productLineId, docId, AiTaskType.merge, mergeTask.id,
      () => mergeDocuments(
        baselineContent,
        compareResult.differences as DifferenceDto[],
        parseResult.docType,
      ),
      (err) => ({
        step:            'merge',
        baselineSnippet: baselineContent.slice(0, 20_000),
        differences:     compareResult.differences,
        docType:         parseResult.docType,
        errorMsg:        String(err),
      }),
    )
    mergedContent = mergeResult.mergedContent

    await updateAiTaskSuccess(mergeTask.id, { mergedLength: mergedContent.length })
    emitProgress(productLineId, docId, AiTaskType.merge, 'success', mergeTask.id, {
      payload: { mergedLength: mergedContent.length },
    })
  } catch (err) {
    await markDocumentFailed(docId, productLineId, `Step3 合并失败：${String(err)}`)
    return
  }

  // ─── Step 4: 功能变更提取（带重试） ────────────────────────────────────────
  await runStep4AndFinalize(docId, productLineId, mergedContent, parseResult.coveredFeatures)
}

// ─── 第一份文档建立基线 ───────────────────────────────────────────────────────

async function handleFirstDocument(
  docId: string,
  productLineId: string,
  parseResult: ParseResult,
) {
  const htmlContent = parseResult.content
    .split('\n')
    .map((line) => {
      const t = line.trim()
      if (!t) return ''
      if (t.startsWith('#')) return `<h2>${t.replace(/^#+\s*/, '')}</h2>`
      return `<p>${t}</p>`
    })
    .filter(Boolean)
    .join('\n')
  await runStep4AndFinalize(docId, productLineId, htmlContent, parseResult.coveredFeatures)
}

// ─── Step 4 + 收尾（公开，供冲突解决后 / 手动重试调用） ──────────────────────

export async function runStep4AndFinalize(
  docId: string,
  productLineId: string,
  mergedContent: string,
  coveredFeatures: string[],
  existingTaskId?: string,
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
      () => extractFeatureChanges(mergedContent, featureTreeSummary, coveredFeatures),
      (err) => ({
        step:            'extract',
        mergedSnippet:   mergedContent.slice(0, 20_000),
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

    await applyFeatureChanges(docId, productLineId, mergedContent, extractResult.changes)
    logger.info(`[Job] ✔ 文档处理全部完成 docId=${docId}`)
  } catch (err) {
    // Step4 失败不阻塞：文档仍标记成功，但功能树不更新，释放产品线锁
    logger.error(`[Job] Step4 失败（跳过功能树更新）docId=${docId}:`, err)
    await finalizeSuccess(docId, productLineId, mergedContent)
  }
}

// ─── 写入功能变更 + 更新产品线 ───────────────────────────────────────────────

async function applyFeatureChanges(
  docId: string,
  productLineId: string,
  mergedContent: string,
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

    await tx.productLine.update({
      where: { id: productLineId },
      data:  { currentMergedContent: mergedContent, version: { increment: 1 }, isProcessing: false },
    })
    await tx.document.update({
      where: { id: docId },
      data:  { status: DocumentStatus.success },
    })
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
