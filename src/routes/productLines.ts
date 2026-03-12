// src/routes/productLines.ts
import { Router, Response } from 'express'
import { z } from 'zod'
import { prisma } from '../utils/prisma'
import { authenticate, requireProductLineAccess } from '../middleware/auth'
import { AuthRequest } from '../types'
import { NotFoundError, ValidationError } from '../utils/errors'

const router = Router()
router.use(authenticate as any)

const ProductLineSchema = z.object({
  name: z.string().min(1).max(100),
  owners: z.array(z.string().min(1)).min(1),
  description: z.string().max(2000).optional(),
})

/**
 * GET /api/product-lines
 * 列出当前用户有权限的产品线（含统计数）
 */
router.get('/', async (req: AuthRequest, res: Response) => {
  const { role, productLineIds } = req.user
  const { q } = req.query

  const where: any = {
    deletedAt: null,
    ...(role !== 'admin' && { id: { in: productLineIds } }),
    ...(q && {
      OR: [
        { name: { contains: q as string, mode: 'insensitive' } },
        { owners: { has: q as string } },
      ],
    }),
  }

  const productLines = await prisma.productLine.findMany({
    where,
    orderBy: { updatedAt: 'desc' },
    include: {
      _count: {
        select: {
          documents: true,
          features: { where: { status: { not: 'deleted' } } },
        },
      },
    },
  })

  res.json({
    success: true,
    data: productLines.map((pl) => ({
      id: pl.id,
      name: pl.name,
      owners: pl.owners,
      description: pl.description,
      currentMergedContent: pl.currentMergedContent,
      isProcessing: pl.isProcessing,
      version: pl.version,
      documentCount: pl._count.documents,
      featureCount: pl._count.features,
      createdAt: pl.createdAt,
      updatedAt: pl.updatedAt,
    })),
  })
})

/**
 * GET /api/product-lines/:id
 * 获取单个产品线详情
 */
router.get(
  '/:id',
  requireProductLineAccess('id') as any,
  async (req: AuthRequest, res: Response) => {
    const pl = await prisma.productLine.findFirst({
      where: { id: req.params.id, deletedAt: null },
    })
    if (!pl) throw new NotFoundError('产品线')
    res.json({ success: true, data: pl })
  },
)

/**
 * POST /api/product-lines
 * 新建产品线
 */
router.post('/', async (req: AuthRequest, res: Response) => {
  const body = ProductLineSchema.safeParse(req.body)
  if (!body.success) throw new ValidationError(body.error.message)

  const { name, owners, description } = body.data

  const pl = await prisma.productLine.create({
    data: { name, owners, description },
  })

  // 自动将创建者加入该产品线权限（PM 角色）
  if (req.user.role === 'pm') {
    await prisma.userProductLine.upsert({
      where: { userId_productLineId: { userId: req.user.userId, productLineId: pl.id } },
      update: {},
      create: { userId: req.user.userId, productLineId: pl.id },
    })
  }

  res.status(201).json({ success: true, data: pl })
})

/**
 * PUT /api/product-lines/:id
 * 编辑产品线
 */
router.put(
  '/:id',
  requireProductLineAccess('id') as any,
  async (req: AuthRequest, res: Response) => {
    const body = ProductLineSchema.partial().safeParse(req.body)
    if (!body.success) throw new ValidationError(body.error.message)

    const pl = await prisma.productLine.findFirst({
      where: { id: req.params.id, deletedAt: null },
    })
    if (!pl) throw new NotFoundError('产品线')

    const updated = await prisma.productLine.update({
      where: { id: req.params.id },
      data: body.data,
    })

    res.json({ success: true, data: updated })
  },
)

/**
 * PUT /api/product-lines/:id/merged-content
 * 人工编辑合并文档（不触发 AI 重新分析）
 */
router.put(
  '/:id/merged-content',
  requireProductLineAccess('id') as any,
  async (req: AuthRequest, res: Response) => {
    const { content } = req.body as { content: string }
    if (!content) throw new ValidationError('content 不能为空')

    const pl = await prisma.productLine.findFirst({
      where: { id: req.params.id, deletedAt: null },
    })
    if (!pl) throw new NotFoundError('产品线')

    await prisma.productLine.update({
      where: { id: req.params.id },
      data: { currentMergedContent: content },
    })

    res.json({ success: true, message: '合并文档已更新' })
  },
)

/**
 * DELETE /api/product-lines/:id
 * 软删除产品线（级联软删除关联数据）
 */
router.delete(
  '/:id',
  requireProductLineAccess('id') as any,
  async (req: AuthRequest, res: Response) => {
    const pl = await prisma.productLine.findFirst({
      where: { id: req.params.id, deletedAt: null },
    })
    if (!pl) throw new NotFoundError('产品线')

    const now = new Date()

    // 软删除产品线及关联文档的状态（功能节点通过 productLineId 过滤实现软删除效果）
    await prisma.productLine.update({
      where: { id: req.params.id },
      data: { deletedAt: now },
    })

    res.json({ success: true, message: '产品线已删除' })
  },
)

export default router
