// src/routes/dashboard.ts
import { Router, Response , Request} from 'express'
import { prisma } from '../utils/prisma'
import { authenticate } from '../middleware/auth'
import { AuthRequest } from '../types'
import { DocumentStatus, ConflictOrderStatus } from '@prisma/client'

const router = Router()
router.use(authenticate as any)

/**
 * GET /api/dashboard/stats
 * 顶部 4 个统计卡片数据
 */
router.get('/stats', async (req: Request, res: Response) => {
  const { role, productLineIds } = req.user!
  const plFilter = role === 'admin' ? {} : { id: { in: productLineIds } }
  const plIdFilter = role === 'admin' ? {} : { productLineId: { in: productLineIds } }

  const [productLineCount, documentCount, featureNodeCount, pendingConflictCount] =
    await Promise.all([
      prisma.productLine.count({ where: { ...plFilter, deletedAt: null } }),
      prisma.document.count({ where: { ...plIdFilter } }),
      prisma.feature.count({ where: { ...plIdFilter, status: { not: 'deleted' } } }),
      prisma.conflictOrder.count({
        where: { ...plIdFilter, status: ConflictOrderStatus.pending },
      }),
    ])

  res.json({
    success: true,
    data: { productLineCount, documentCount, featureNodeCount, pendingConflictCount },
  })
})

/**
 * GET /api/dashboard/recent-documents
 * 左栏：最近上传文档（最多5条）
 */
router.get('/recent-documents', async (req: Request, res: Response) => {
  const { role, productLineIds } = req.user!
  const plIdFilter = role === 'admin' ? {} : { productLineId: { in: productLineIds } }

  const docs = await prisma.document.findMany({
    where: { ...plIdFilter },
    orderBy: { updatedAt: 'desc' },
    take: 5,
    select: {
      id: true,
      fileName: true,
      projectName: true,
      jiraNumbers: true,
      status: true,
      updatedAt: true,
      productLine: { select: { id: true, name: true } },
    },
  })

  res.json({
    success: true,
    data: docs.map((d) => ({
      id: d.id,
      fileName: d.fileName,
      projectName: d.projectName,
      jiraNumbers: d.jiraNumbers,
      status: d.status,
      updatedAt: d.updatedAt,
      productLineId: d.productLine.id,
      productLineName: d.productLine.name,
    })),
  })
})

/**
 * GET /api/dashboard/pending-conflicts
 * 右栏：所有待处理冲突工单
 */
router.get('/pending-conflicts', async (req: Request, res: Response) => {
  const { role, productLineIds } = req.user!
  const plIdFilter = role === 'admin' ? {} : { productLineId: { in: productLineIds } }

  const orders = await prisma.conflictOrder.findMany({
    where: { ...plIdFilter, status: ConflictOrderStatus.pending },
    orderBy: { createdAt: 'desc' },
    include: {
      document: { select: { fileName: true, projectName: true } },
      productLine: { select: { name: true } },
      items: {
        select: { id: true, description: true, resolved: true },
        orderBy: { id: 'asc' },
        take: 1, // 只取第一条用于摘要展示
      },
    },
  })

  res.json({
    success: true,
    data: orders.map((o) => ({
      id: o.id,
      docId: o.docId,
      fileName: o.document.fileName,
      productLineName: o.productLine.name,
      unresolvedCount: o.items.filter((i) => !i.resolved).length,
      firstConflictDesc: o.items[0]?.description ?? '',
    })),
  })
})

export default router
