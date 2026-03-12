// src/routes/conflicts.ts
import { Router, Response } from 'express'
import { z } from 'zod'
import { prisma } from '../utils/prisma'
import { authenticate } from '../middleware/auth'
import { AuthRequest } from '../types'
import { NotFoundError, ValidationError, AppError } from '../utils/errors'
import { ConflictOrderStatus, DocumentStatus, FeatureStatus } from '@prisma/client'
import { mergeAfterConflictResolution } from '../services/kimi.service'
import { runStep4AndFinalize } from '../jobs/documentProcessor'
import { logger } from '../utils/logger'
import { io } from '../index'

const router = Router()
router.use(authenticate as any)

// ─── 辅助：权限校验 ───────────────────────────────────────────────────────────

function assertAccess(req: AuthRequest, productLineId: string) {
  if (req.user.role !== 'admin' && !req.user.productLineIds.includes(productLineId)) {
    throw new AppError('无权访问此工单', 403)
  }
}

// ─── 获取冲突工单列表 ─────────────────────────────────────────────────────────

/**
 * GET /api/conflicts?productLineId=xxx&status=pending
 */
router.get('/', async (req: AuthRequest, res: Response) => {
  const { role, productLineIds } = req.user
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
      document: { select: { fileName: true, projectName: true } },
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
router.get('/:id', async (req: AuthRequest, res: Response) => {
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
      items: order.items,
      createdAt: order.createdAt,
      resolvedAt: order.resolvedAt,
    },
  })
})

// ─── 解决单条冲突条目 ─────────────────────────────────────────────────────────

const ResolveItemSchema = z.object({
  resolutionText: z.string().min(1, '请填写处理方案'),
})

/**
 * PUT /api/conflicts/:id/items/:itemId/resolve
 * 产品经理确认解决单条冲突
 */
router.put('/:id/items/:itemId/resolve', async (req: AuthRequest, res: Response) => {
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

  // 更新条目
  await prisma.conflictItem.update({
    where: { id: req.params.itemId },
    data: { resolved: true, resolutionText: body.data.resolutionText },
  })

  // 检查是否全部解决
  const remaining = order.items.filter((i) => i.id !== req.params.itemId && !i.resolved).length

  if (remaining === 0) {
    // 所有条目已解决，触发合并流程
    await triggerPostConflictMerge(req.params.id, order.productLineId, order.docId)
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
) {
  // 异步执行，不阻塞请求响应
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

      // Step 3b: 冲突解决后合并（传入 docType 给 Kimi）
      const { mergedContent } = await mergeAfterConflictResolution(
        productLine.currentMergedContent ?? '',
        resolutions,
        differences,
        docType,
      )

      // 先更新冲突工单状态
      await prisma.$transaction([
        prisma.conflictOrder.update({
          where: { id: conflictId },
          data: { status: ConflictOrderStatus.resolved, resolvedAt: new Date() },
        }),
        prisma.document.update({
          where: { id: docId },
          data: { status: DocumentStatus.success },
        }),
      ])

      // Step 4: 调用统一的功能树更新函数（含解锁产品线 → 自动推进队列）
      await runStep4AndFinalize(docId, productLineId, mergedContent, coveredFeatures)

      // 推送 WebSocket 通知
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
