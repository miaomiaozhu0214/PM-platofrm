// src/routes/conflicts.ts
import { Router, Response , Request} from 'express'
import { z } from 'zod'
import { prisma } from '../utils/prisma'
import { authenticate } from '../middleware/auth'
import { AuthRequest } from '../types'
import { NotFoundError, ValidationError, AppError } from '../utils/errors'
import { ConflictOrderStatus, DocumentStatus, FeatureStatus } from '@prisma/client'
import { runStep4AndFinalize } from '../jobs/documentProcessor'
import { logger } from '../utils/logger'
import { io } from '../index'
import { getRelatedEntities } from '../utils/neo4j'
import { buildStep4InputFromDiffs, persistManualConflictKnowledge } from '../services/knowledge.service'

const router = Router()
router.use(authenticate as any)

function extractCompareMeta(result?: string | null) {
  if (!result) return null
  try {
    const parsed = JSON.parse(result)
    return {
      compareMode: parsed.compareMode ?? null,
      confidence: parsed.confidence ?? null,
      requiresManualReview: Boolean(parsed.requiresManualReview),
      manualReviewReason: parsed.manualReviewReason ?? null,
      evidenceSummary: parsed.evidenceSummary ?? null,
    }
  } catch {
    return null
  }
}

// ─── 辅助：权限校验 ───────────────────────────────────────────────────────────

function assertAccess(req: Request, productLineId: string) {
  if (req.user!.role !== 'admin' && !req.user!.productLineIds.includes(productLineId)) {
    throw new AppError('无权访问此工单', 403)
  }
}

// ─── 获取冲突工单列表 ─────────────────────────────────────────────────────────

/**
 * GET /api/conflicts?productLineId=xxx&status=pending
 */
router.get('/', async (req: Request, res: Response) => {
  const { role, productLineIds } = req.user!
  const { productLineId, status } = req.query

  const where: any = {
    ...(role !== 'admin' && { productLineId: { in: productLineIds } }),
    ...(productLineId && { productLineId }),
    ...(status && { status }),
  }

  const orders = await prisma.conflictOrder.findMany({
    where,
    orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
    include: {
      document: { select: { fileName: true, projectName: true, jiraNumbers: true } },
      productLine: { select: { name: true } },
      items: { select: { id: true, resolved: true, description: true } },
    },
  })

  res.json({
    success: true,
    data: orders.map((o) => ({
      id: o.id,
      docId: o.docId,
      productLineId: o.productLineId,
      productLineName: o.productLine.name,
      fileName: o.document.fileName,
      projectName: o.document.projectName,
      jiraNumbers: o.document.jiraNumbers,
      status: o.status,
      totalCount: o.items.length,
      resolvedCount: o.items.filter((i) => i.resolved).length,
      unresolvedCount: o.items.filter((i) => !i.resolved).length,
      firstConflictDesc: o.items[0]?.description ?? '',
      createdAt: o.createdAt,
      resolvedAt: o.resolvedAt,
    })),
  })
})

/**
 * GET /api/conflicts/:id
 * 获取冲突工单详情（含所有冲突条目）
 */
router.get('/:id', async (req: Request, res: Response) => {
  const order = await prisma.conflictOrder.findUnique({
    where: { id: req.params.id },
    include: {
      document: { select: { fileName: true, projectName: true, parsedContent: true } },
      productLine: { select: { name: true, currentMergedContent: true } },
      items: { orderBy: { id: 'asc' } },
    },
  })
  if (!order) throw new NotFoundError('冲突工单')
  assertAccess(req, order.productLineId)
  const compareTask = await prisma.aiTask.findFirst({
    where: { docId: order.docId, type: 'compare', status: 'success' },
    orderBy: { createdAt: 'desc' },
    select: { result: true },
  })

  res.json({
    success: true,
    data: {
      id: order.id,
      docId: order.docId,
      productLineId: order.productLineId,
      productLineName: order.productLine.name,
      fileName: order.document.fileName,
      projectName: order.document.projectName,
      status: order.status,
      compareMeta: extractCompareMeta(compareTask?.result),
      items: order.items,
      createdAt: order.createdAt,
      resolvedAt: order.resolvedAt,
    },
  })
})

// ─── 解决单条冲突条目 ─────────────────────────────────────────────────────────

const ResolveItemSchema = z.object({
  resolutionText: z.string().optional(),
  ignored: z.boolean().optional().default(false),
})

/**
 * PUT /api/conflicts/:id/items/:itemId/resolve
 * 产品经理确认解决单条冲突
 */
router.put('/:id/items/:itemId/resolve', async (req: Request, res: Response) => {
  const body = ResolveItemSchema.safeParse(req.body)
  if (!body.success) throw new ValidationError(body.error.message)

  const order = await prisma.conflictOrder.findUnique({
    where: { id: req.params.id },
    include: { items: true },
  })
  if (!order) throw new NotFoundError('冲突工单')
  if (order.status === ConflictOrderStatus.resolved) {
    throw new ValidationError('工单已全部解决')
  }
  assertAccess(req, order.productLineId)

  const item = order.items.find((i) => i.id === req.params.itemId)
  if (!item) throw new NotFoundError('冲突条目')
  if (item.resolved) throw new ValidationError('该条目已解决')

  const { resolutionText, ignored } = body.data

  if (!ignored && !resolutionText) {
    throw new ValidationError('请填写处理方案')
  }

  // 如果忽略，我们构造一个包含双方内容的 resolutionText 用于合并，或者直接使用
  const finalResolutionText = ignored 
    ? `【保留基线版本】：\n${item.originalText}\n\n【保留新提交版本】：\n${item.targetText}` 
    : resolutionText

  // 更新条目
  await prisma.conflictItem.update({
    where: { id: req.params.itemId },
    data: { 
      resolved: true, 
      ignored: ignored,
      resolutionText: finalResolutionText 
    },
  })

  // 检查是否全部解决
  const remaining = order.items.filter((i) => i.id !== req.params.itemId && !i.resolved).length

  if (remaining === 0) {
    // 所有条目已解决，触发合并流程
    await triggerPostConflictMerge(req.params.id, order.productLineId, order.docId, req.user?.userId)
  }

  res.json({
    success: true,
    message: remaining === 0 ? '全部冲突已解决，正在生成新版本...' : `已解决，剩余 ${remaining} 条`,
    data: { remainingCount: remaining },
  })
})

// ─── 冲突解决后触发合并（异步） ──────────────────────────────────────────────

async function triggerPostConflictMerge(
  conflictId: string,
  productLineId: string,
  docId: string,
  actorUserId?: string,
) {
  // 先在主线程中执行状态更新和推送（避免异步回调导致前端延迟）
  await prisma.$transaction([
    prisma.conflictOrder.update({
      where: { id: conflictId },
      data: { status: ConflictOrderStatus.resolved, resolvedAt: new Date() },
    }),
    prisma.document.update({
      where: { id: docId },
      data: { status: DocumentStatus.processing },
    }),
  ])

  // 立即推送 WebSocket 通知前端进入合并中状态
  io?.to(`productLine:${productLineId}`).emit('documentStatusUpdate', {
    docId,
    status: DocumentStatus.processing,
    conflictId,
    conflictStatus: ConflictOrderStatus.resolved,
  })

  // 异步执行后续耗时任务，不阻塞请求响应
  setImmediate(async () => {
    try {
      logger.info(`[Conflict] 开始冲突解决后合并 conflictId=${conflictId}`)

      const [order, productLine] = await Promise.all([
        prisma.conflictOrder.findUnique({
          where: { id: conflictId },
          include: { items: true },
        }),
        prisma.productLine.findUnique({ where: { id: productLineId } }),
      ])

      if (!order || !productLine) return

      // 从 Step1 任务记录中读取 coveredFeatures（功能范围，用于 Step4）
      const parseTask = await prisma.aiTask.findFirst({
        where: { docId, type: 'parse', status: 'success' },
        orderBy: { createdAt: 'desc' },
      })
      const parseTaskResult = parseTask?.result ? JSON.parse(parseTask.result) : null
      const coveredFeatures: string[] = parseTaskResult?.coveredFeatures ?? []
      const docType: 'full' | 'partial' = parseTaskResult?.docType ?? 'partial'

      // 从 Step2 任务记录中读取无冲突差异
      const compareTask = await prisma.aiTask.findFirst({
        where: { docId, type: 'compare', status: 'success' },
        orderBy: { createdAt: 'desc' },
      })
      const compareResult = compareTask?.result ? JSON.parse(compareTask.result) : null
      const differences = compareResult?.differences ?? []

      const resolutions = order.items.map((i) => ({
        description: i.description,
        resolutionText: i.resolutionText ?? '',
      }))

      // ==== 查询 Neo4j 图谱关联实体 ====
      let relatedEntities: string[] = []
      if (coveredFeatures && coveredFeatures.length > 0) {
        try {
          const queryWords = coveredFeatures
            .map(f => {
              const parts = f.split(/[>（）()、，,]/).map(s => s.trim()).filter(Boolean)
              return parts.length > 0 ? parts[parts.length - 1] : f
            })
            .filter(w => w.length > 1 && !['新增', '修改', '删除', '取消'].includes(w))
          
          if (queryWords.length > 0) {
            relatedEntities = await getRelatedEntities(productLineId, queryWords)
            if (relatedEntities.length > 0) {
              logger.info(`[Conflict] 冲突后步骤注入图谱知识: 发现 ${relatedEntities.length} 个潜在相关下游节点`)
            }
          }
        } catch (graphErr) {
          logger.error(`[Conflict] 冲突后图谱查询失败 (可忽略): ${graphErr}`)
        }
      }

      const baselineContent = productLine.currentMergedContent ?? ''
      const manualResolutions = order.items.map((i) => ({
        description: i.description,
        resolutionText: i.resolutionText ?? '',
        ignored: i.ignored,
      }))
      const step4Input = buildStep4InputFromDiffs(
        baselineContent,
        differences,
        manualResolutions,
      )
      await persistManualConflictKnowledge({
        productLineId,
        docId,
        conflictItems: manualResolutions,
      })
      const actor = actorUserId
        ? await prisma.user.findUnique({ where: { id: actorUserId }, select: { username: true } })
        : null
      await runStep4AndFinalize(docId, productLineId, step4Input, coveredFeatures, undefined, undefined, {
        profile: 'job',
        storeMode: 'preview',
        injectHistory: false,
        debugActorUserId: actorUserId ?? 'system',
        debugActorUsername: actor?.username ?? '冲突解决后台流程',
        debugSource: 'document-conflict',
        debugProductLineId: productLineId,
        debugDocumentId: docId,
      })

      // 再次推送 WebSocket 通知前端彻底完成
      io?.to(`productLine:${productLineId}`).emit('documentStatusUpdate', {
        docId,
        status: DocumentStatus.success,
        conflictId,
        conflictStatus: ConflictOrderStatus.resolved,
      })

      logger.info(`[Conflict] 冲突解决后处理全部完成 conflictId=${conflictId}`)
    } catch (err) {
      logger.error(`[Conflict] 冲突解决后合并失败 conflictId=${conflictId}:`, err)
      // 记录错误，但不回滚已解决的条目
      
      // 更新文档状态为 fail，让用户可以在前端重试
      try {
        await prisma.document.update({
          where: { id: docId },
          data: { status: DocumentStatus.failed },
        })
        io?.to(`productLine:${productLineId}`).emit('documentStatusUpdate', {
          docId,
          status: DocumentStatus.failed,
          conflictId,
        })
      } catch (docErr) {
        logger.error('[Conflict] 标记文档失败状态出错:', docErr)
      }

      // 需要手动释放产品线锁，否则队列永久阻塞
      try {
        await prisma.productLine.update({
          where: { id: productLineId },
          data: { isProcessing: false },
        })
        logger.info(`[Conflict] 已强制释放产品线锁 productLineId=${productLineId}`)
      } catch (unlockErr) {
        logger.error('[Conflict] 释放产品线锁失败:', unlockErr)
      }
    }
  })
}

export default router
