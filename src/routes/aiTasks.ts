// src/routes/aiTasks.ts
/**
 * AI 任务接口
 *
 * GET  /api/ai-tasks?docId=xxx          查询文档的所有 AI 步骤状态（前端轮询补位）
 * POST /api/ai-tasks/:taskId/retry      手动重试某个失败的步骤（从 resumeContext 恢复）
 *
 * 手动重试逻辑：
 *   根据 AiTask.type（步骤）+ AiTask.resumeContext（上次失败时保存的最小上下文），
 *   直接在当前请求中异步触发对应步骤及后续步骤，无需重新入队整个文档。
 *
 *   resumeContext 结构（按步骤）：
 *     parse:   { fileType }                              → 需要原始文件，不支持手动重试（让用户重新上传）
 *     compare: { parsedContent, coveredFeatures, docType }
 *     merge:   { baselineSnippet, differences, docType }  → baselineSnippet 仅作展示，实际从 DB 取最新基线
 *     extract: { mergedSnippet, coveredFeatures }         → mergedSnippet 仅作展示，实际从 DB 取 mergedContent
 */

import { Router, Response } from 'express'
import { prisma } from '../utils/prisma'
import { authenticate } from '../middleware/auth'
import { AuthRequest } from '../types'
import { NotFoundError, ValidationError, AppError } from '../utils/errors'
import { AiTaskStatus, AiTaskType, DocumentStatus } from '@prisma/client'
import {
  compareDocuments,
  mergeDocuments,
  mergeAfterConflictResolution,
  extractFeatureChanges,
} from '../services/kimi.service'
import { buildFeatureTreeSummary } from '../utils/documentParser'
import { runStep4AndFinalize } from '../jobs/documentProcessor'
import { io } from '../index'
import type { ParseResult, DifferenceDto } from '../types'

const router = Router()
router.use(authenticate as any)

// ─── GET /api/ai-tasks?docId=xxx ──────────────────────────────────────────────
/**
 * 查询指定文档的所有 AI 步骤状态（供前端初始化进度条 / 断线重连后补状态）
 */
router.get('/', async (req: AuthRequest, res: Response) => {
  const { docId } = req.query
  if (!docId || typeof docId !== 'string') throw new ValidationError('缺少 docId 参数')

  // 校验文档访问权限
  const doc = await prisma.document.findUnique({ where: { id: docId } })
  if (!doc) throw new NotFoundError('文档')
  if (req.user.role !== 'admin' && !req.user.productLineIds.includes(doc.productLineId)) {
    throw new AppError('无权访问此文档', 403)
  }

  const tasks = await prisma.aiTask.findMany({
    where:   { docId },
    orderBy: { createdAt: 'asc' },
    select: {
      id:          true,
      type:        true,
      status:      true,
      attempt:     true,
      maxAttempts: true,
      error:       true,
      result:      true,
      startedAt:   true,
      finishedAt:  true,
      createdAt:   true,
      // resumeContext 不返回给前端（含内部数据）
    },
  })

  // 格式化为前端友好结构
  const steps = ['parse', 'compare', 'merge', 'extract'] as const
  const stepLabels: Record<string, string> = {
    parse:   '文档解析',
    compare: '版本比对',
    merge:   '内容合并',
    extract: '功能提取',
  }

  const formatted = steps.map((step, idx) => {
    // 取该步骤最新的一条任务记录
    const task = [...tasks].reverse().find((t) => t.type === step)
    return {
      stepIndex:  idx + 1,
      step,
      stepLabel:  stepLabels[step],
      taskId:     task?.id ?? null,
      status:     task?.status ?? 'pending',
      attempt:    task?.attempt ?? 0,
      maxAttempts: task?.maxAttempts ?? 3,
      error:      task?.error ?? null,
      result:     task?.result ? JSON.parse(task.result) : null,
      startedAt:  task?.startedAt ?? null,
      finishedAt: task?.finishedAt ?? null,
      // 是否可以手动重试：最终失败且有 resumeContext（parse 步骤需重新上传，不支持）
      canRetry:   task?.status === AiTaskStatus.failed && step !== 'parse',
    }
  })

  res.json({ success: true, data: formatted })
})

// ─── POST /api/ai-tasks/:taskId/retry ─────────────────────────────────────────
/**
 * 手动触发某个失败步骤的重试
 * 只支持 compare / merge / extract 步骤（parse 失败需重新上传文件）
 */
router.post('/:taskId/retry', async (req: AuthRequest, res: Response) => {
  const task = await prisma.aiTask.findUnique({
    where:   { id: req.params.taskId },
    include: { document: { select: { productLineId: true, fileType: true, status: true } } },
  })

  if (!task) throw new NotFoundError('AI 任务')
  if (task.status !== AiTaskStatus.failed) {
    throw new ValidationError('只有最终失败的步骤才能手动重试')
  }
  if (task.type === AiTaskType.parse) {
    throw new ValidationError('文档解析失败请重新上传文件（使用文档重试接口）')
  }
  if (task.document.status === DocumentStatus.processing) {
    throw new ValidationError('文档正在处理中，无法重试')
  }

  const { productLineId } = task.document
  if (req.user.role !== 'admin' && !req.user.productLineIds.includes(productLineId)) {
    throw new AppError('无权操作', 403)
  }

  // 恢复文档为 processing 状态，锁定产品线
  await prisma.$transaction([
    prisma.document.update({
      where: { id: task.docId },
      data:  { status: DocumentStatus.processing, errorMessage: null },
    }),
    prisma.productLine.update({
      where: { id: productLineId },
      data:  { isProcessing: true },
    }),
  ])

  // 将该步骤 AiTask 状态重置为 running（新的尝试轮次）
  await prisma.aiTask.update({
    where: { id: task.id },
    data: {
      status:    AiTaskStatus.running,
      attempt:   (task.attempt ?? 0) + 1,
      error:     null,
      startedAt: new Date(),
      finishedAt: null,
    },
  })

  // 先立即响应，再异步执行
  res.json({ success: true, message: '手动重试已触发', data: { taskId: task.id, step: task.type } })

  // ── 异步执行（不阻塞 HTTP 响应） ────────────────────────────────────────────
  setImmediate(() => {
    executeStepRetry(task.docId, productLineId, task.type as AiTaskType, task.id)
      .catch((err) => {
        console.error(`[ManualRetry] 手动重试失败 taskId=${task.id}:`, err)
      })
  })
})

// ─── 手动重试执行器 ───────────────────────────────────────────────────────────

async function executeStepRetry(
  docId: string,
  productLineId: string,
  failedStep: AiTaskType,
  failedTaskId: string,
): Promise<void> {
  const emitProgress = (
    step: AiTaskType,
    event: 'started' | 'success' | 'retrying' | 'failed',
    taskId: string,
    opts: { attempt?: number; maxAttempts?: number; error?: string; payload?: Record<string, unknown> } = {},
  ) => {
    const STEP_META: Record<AiTaskType, { label: string; index: number }> = {
      parse:   { label: '文档解析', index: 1 },
      compare: { label: '版本比对', index: 2 },
      merge:   { label: '内容合并', index: 3 },
      extract: { label: '功能提取', index: 4 },
    }
    const data = {
      docId,
      step,
      stepLabel:   STEP_META[step].label,
      stepIndex:   STEP_META[step].index,
      event,
      taskId,
      attempt:     opts.attempt     ?? 1,
      maxAttempts: opts.maxAttempts ?? 3,
      ...(opts.error   !== undefined && { error: opts.error }),
      ...(opts.payload !== undefined && { payload: opts.payload }),
    }
    io?.to(`productLine:${productLineId}`).emit('aiTaskProgress', data)
    io?.to(`doc:${docId}`).emit('aiTaskProgress', data)
  }

  const markFailed = async (errorMsg: string) => {
    await prisma.$transaction([
      prisma.document.update({
        where: { id: docId },
        data:  { status: DocumentStatus.failed, errorMessage: errorMsg.slice(0, 1000) },
      }),
      prisma.productLine.update({
        where: { id: productLineId },
        data:  { isProcessing: false },
      }),
    ])
    const data = { docId, status: DocumentStatus.failed }
    io?.to(`productLine:${productLineId}`).emit('documentStatusUpdate', data)
    io?.to(`doc:${docId}`).emit('documentStatusUpdate', data)
  }

  try {
    // ── compare 步骤重试 ────────────────────────────────────────────────────
    if (failedStep === AiTaskType.compare) {
      emitProgress(AiTaskType.compare, 'started', failedTaskId)

      // 从数据库取最新 parsedContent（Step1 结果）
      const docRecord = await prisma.document.findUnique({
        where:  { id: docId },
        select: { parsedContent: true },
      })
      if (!docRecord?.parsedContent) throw new Error('未找到已解析的文档内容，请重新上传文件')

      // 取 Step1 的 coveredFeatures 和 docType
      const parseTaskRecord = await prisma.aiTask.findFirst({
        where:   { docId, type: AiTaskType.parse, status: AiTaskStatus.success },
        orderBy: { createdAt: 'desc' },
        select:  { result: true },
      })
      const parseTaskResult = parseTaskRecord?.result ? JSON.parse(parseTaskRecord.result) : {}

      const fakeParseResult: ParseResult = {
        docType:         parseTaskResult.docType    ?? 'partial',
        content:         docRecord.parsedContent,
        summary:         parseTaskResult.summary    ?? '',
        coveredFeatures: parseTaskResult.coveredFeatures ?? [],
        sections:        [],
      }

      const freshPL = await prisma.productLine.findUnique({ where: { id: productLineId } })
      const baselineContent = freshPL?.currentMergedContent ?? ''
      if (!baselineContent.trim()) throw new Error('产品线暂无基线文档，无法执行比对')

      const compareResult = await compareDocuments(baselineContent, fakeParseResult.content, fakeParseResult)

      await prisma.aiTask.update({
        where: { id: failedTaskId },
        data: {
          status:     AiTaskStatus.success,
          result:     JSON.stringify({
            hasConflict:   compareResult.hasConflict,
            conflictCount: compareResult.conflicts.length,
            diffCount:     compareResult.differences.length,
          }),
          finishedAt: new Date(),
        },
      })
      emitProgress(AiTaskType.compare, 'success', failedTaskId, {
        payload: {
          hasConflict:   compareResult.hasConflict,
          conflictCount: compareResult.conflicts.length,
        },
      })

      // 有冲突 → 创建工单
      if (compareResult.hasConflict && compareResult.conflicts.length > 0) {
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
          prisma.document.update({ where: { id: docId }, data: { status: DocumentStatus.conflict } }),
        ])
        const conflictData = { docId, status: DocumentStatus.conflict, conflictCount: compareResult.conflicts.length }
        io?.to(`productLine:${productLineId}`).emit('documentStatusUpdate', conflictData)
        io?.to(`doc:${docId}`).emit('documentStatusUpdate', conflictData)
        return
      }

      // 无冲突 → 继续 merge
      await retryMergeStep(docId, productLineId, baselineContent, compareResult.differences as DifferenceDto[], fakeParseResult.docType, fakeParseResult.coveredFeatures, emitProgress, markFailed)
      return
    }

    // ── merge 步骤重试 ──────────────────────────────────────────────────────
    if (failedStep === AiTaskType.merge) {
      const taskRecord = await prisma.aiTask.findUnique({
        where:  { id: failedTaskId },
        select: { resumeContext: true },
      })
      const ctx = taskRecord?.resumeContext ? JSON.parse(taskRecord.resumeContext) : {}

      // 从 DB 取最新基线（比 resumeContext 中的 snippet 更完整）
      const freshPL = await prisma.productLine.findUnique({ where: { id: productLineId } })
      const baselineContent = freshPL?.currentMergedContent ?? ''
      if (!baselineContent.trim()) throw new Error('产品线暂无基线文档')

      const parseTaskRecord = await prisma.aiTask.findFirst({
        where:   { docId, type: AiTaskType.parse, status: AiTaskStatus.success },
        orderBy: { createdAt: 'desc' },
        select:  { result: true },
      })
      const parseTaskResult = parseTaskRecord?.result ? JSON.parse(parseTaskRecord.result) : {}
      const coveredFeatures: string[] = ctx.coveredFeatures ?? parseTaskResult.coveredFeatures ?? []

      await retryMergeStep(
        docId, productLineId, baselineContent,
        ctx.differences ?? [],
        ctx.docType ?? 'partial',
        coveredFeatures,
        emitProgress, markFailed,
        failedTaskId,
      )
      return
    }

    // ── extract 步骤重试 ────────────────────────────────────────────────────
    if (failedStep === AiTaskType.extract) {
      const taskRecord = await prisma.aiTask.findUnique({
        where:  { id: failedTaskId },
        select: { resumeContext: true },
      })
      const ctx = taskRecord?.resumeContext ? JSON.parse(taskRecord.resumeContext) : {}
      const coveredFeatures: string[] = ctx.coveredFeatures ?? []

      // mergedContent：优先从 Step3 AiTask 中获取 mergedContent（保存在 result 中），
      // 如找不到则从 resumeContext 的 mergedSnippet 使用（降级方案）
      // 实际上 Step3 成功时 mergedContent 已写入产品线 currentMergedContent
      const freshPL = await prisma.productLine.findUnique({ where: { id: productLineId } })
      const mergedContent = freshPL?.currentMergedContent ?? ''
      if (!mergedContent) throw new Error('未找到合并后的文档内容')

      // 调用公共的 Step4 函数（包含进度推送 + 功能树写入 + 释放锁）
      await runStep4AndFinalize(docId, productLineId, mergedContent, coveredFeatures)
      return
    }
  } catch (err) {
    await markFailed(`手动重试失败：${String(err)}`)
    emitProgress(failedStep, 'failed', failedTaskId, { error: String(err).slice(0, 300) })
  }
}

// ─── merge 步骤执行（compare 重试后继续 / merge 直接重试共用） ─────────────────

async function retryMergeStep(
  docId: string,
  productLineId: string,
  baselineContent: string,
  differences: DifferenceDto[],
  docType: 'full' | 'partial',
  coveredFeatures: string[],
  emitProgress: Function,
  markFailed: Function,
  existingMergeTaskId?: string,
) {
  // 找到或创建 merge AiTask
  let mergeTaskId = existingMergeTaskId
  if (!mergeTaskId) {
    const mergeTask = await prisma.aiTask.create({
      data: {
        docId,
        type:        AiTaskType.merge,
        status:      AiTaskStatus.running,
        attempt:     1,
        maxAttempts: 3,
        startedAt:   new Date(),
      },
    })
    mergeTaskId = mergeTask.id
  } else {
    await prisma.aiTask.update({
      where: { id: mergeTaskId },
      data:  { status: AiTaskStatus.running, startedAt: new Date(), finishedAt: null },
    })
  }

  emitProgress(AiTaskType.merge, 'started', mergeTaskId)

  try {
    const mergeResult = await mergeDocuments(baselineContent, differences, docType)
    const mergedContent = mergeResult.mergedContent

    await prisma.aiTask.update({
      where: { id: mergeTaskId },
      data: {
        status:     AiTaskStatus.success,
        result:     JSON.stringify({ mergedLength: mergedContent.length }),
        finishedAt: new Date(),
      },
    })
    emitProgress(AiTaskType.merge, 'success', mergeTaskId, {
      payload: { mergedLength: mergedContent.length },
    })

    await runStep4AndFinalize(docId, productLineId, mergedContent, coveredFeatures)
  } catch (err) {
    await prisma.aiTask.update({
      where: { id: mergeTaskId! },
      data: {
        status:        AiTaskStatus.failed,
        error:         String(err).slice(0, 2000),
        resumeContext: JSON.stringify({ differences, docType, coveredFeatures }),
        finishedAt:    new Date(),
      },
    })
    emitProgress(AiTaskType.merge, 'failed', mergeTaskId, { error: String(err).slice(0, 300) })
    await markFailed(`Step3 合并失败：${String(err)}`)
  }
}

export default router
