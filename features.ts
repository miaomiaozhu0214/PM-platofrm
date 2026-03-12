// src/routes/features.ts
import { Router, Response } from 'express'
import { z } from 'zod'
import { prisma } from '../utils/prisma'
import { authenticate, requireProductLineAccess } from '../middleware/auth'
import { AuthRequest } from '../types'
import { NotFoundError, ValidationError, AppError } from '../utils/errors'
import { FeatureStatus, FeatureType } from '@prisma/client'
import type { FeatureNode } from '../types'

const router = Router()
router.use(authenticate as any)

// ─── 构建树结构 ───────────────────────────────────────────────────────────────

function buildTree(
  features: Array<{
    id: string
    parentId: string | null
    name: string
    description: string | null
    type: FeatureType
    status: FeatureStatus
    order: number
    createdAt: Date
    histories: Array<{
      id: string; docId: string; docName: string
      type: FeatureStatus; description: string; date: Date
    }>
  }>,
): FeatureNode[] {
  const map = new Map<string, FeatureNode>()
  const roots: FeatureNode[] = []

  for (const f of features) {
    map.set(f.id, {
      id: f.id,
      productLineId: '',
      parentId: f.parentId ?? undefined,
      name: f.name,
      description: f.description ?? undefined,
      type: f.type,
      status: f.status,
      order: f.order,
      children: [],
      histories: f.histories.map((h) => ({
        id: h.id,
        docId: h.docId,
        docName: h.docName,
        type: h.type,
        description: h.description,
        date: h.date,
      })),
    })
  }

  for (const [, node] of map) {
    if (!node.parentId) {
      roots.push(node)
    } else {
      const parent = map.get(node.parentId)
      if (parent) {
        parent.children.push(node)
      } else {
        roots.push(node)
      }
    }
  }

  // 按 order 排序
  const sortNodes = (nodes: FeatureNode[]) => {
    nodes.sort((a, b) => a.order - b.order)
    for (const n of nodes) sortNodes(n.children)
  }
  sortNodes(roots)

  return roots
}

// ─── 获取功能树 ───────────────────────────────────────────────────────────────

/**
 * GET /api/features?productLineId=xxx&search=xxx
 * 获取产品线的全量功能树
 */
router.get('/', async (req: AuthRequest, res: Response) => {
  const { productLineId, search } = req.query

  if (!productLineId) throw new ValidationError('productLineId 是必填项')

  // 权限校验
  if (req.user.role !== 'admin' && !req.user.productLineIds.includes(productLineId as string)) {
    throw new AppError('无权访问此产品线', 403)
  }

  const features = await prisma.feature.findMany({
    where: {
      productLineId: productLineId as string,
      status: { not: FeatureStatus.deleted },
      ...(search && { name: { contains: search as string, mode: 'insensitive' } }),
    },
    orderBy: { order: 'asc' },
    include: {
      histories: { orderBy: { date: 'desc' } },
    },
  })

  const tree = buildTree(features as any)
  res.json({ success: true, data: tree })
})

/**
 * GET /api/features/:id/history
 * 获取单个功能节点的版本变更历史
 */
router.get('/:id/history', async (req: AuthRequest, res: Response) => {
  const feature = await prisma.feature.findUnique({
    where: { id: req.params.id },
    include: { histories: { orderBy: { date: 'desc' } } },
  })
  if (!feature) throw new NotFoundError('功能节点')

  if (req.user.role !== 'admin' && !req.user.productLineIds.includes(feature.productLineId)) {
    throw new AppError('无权访问此功能节点', 403)
  }

  res.json({ success: true, data: feature.histories })
})

// ─── 手动新增功能节点 ─────────────────────────────────────────────────────────

const CreateFeatureSchema = z.object({
  productLineId: z.string().uuid(),
  parentId: z.string().uuid().optional(),
  name: z.string().min(1).max(200),
  description: z.string().max(2000).optional(),
  type: z.nativeEnum(FeatureType).optional().default(FeatureType.feature),
})

/**
 * POST /api/features
 * 手动新增功能节点
 */
router.post('/', async (req: AuthRequest, res: Response) => {
  const body = CreateFeatureSchema.safeParse(req.body)
  if (!body.success) throw new ValidationError(body.error.message)

  const { productLineId, parentId, name, description, type } = body.data

  if (req.user.role !== 'admin' && !req.user.productLineIds.includes(productLineId)) {
    throw new AppError('无权在此产品线新增功能', 403)
  }

  // 计算排序号
  const lastSibling = await prisma.feature.findFirst({
    where: { productLineId, parentId: parentId ?? null },
    orderBy: { order: 'desc' },
  })
  const order = (lastSibling?.order ?? -1) + 1

  const feature = await prisma.feature.create({
    data: { productLineId, parentId, name, description, type, status: FeatureStatus.added, order },
  })

  // 写入变更历史
  await prisma.featureHistory.create({
    data: {
      featureId: feature.id,
      docId: feature.id, // 手动操作无关联文档，用节点 ID 占位
      docName: '手动新增',
      type: FeatureStatus.added,
      description: description ?? name,
    },
  })

  res.status(201).json({ success: true, data: feature })
})

// ─── 手动编辑功能节点 ─────────────────────────────────────────────────────────

const UpdateFeatureSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  description: z.string().max(2000).optional(),
})

/**
 * PUT /api/features/:id
 * 手动编辑功能节点名称/描述
 */
router.put('/:id', async (req: AuthRequest, res: Response) => {
  const body = UpdateFeatureSchema.safeParse(req.body)
  if (!body.success) throw new ValidationError(body.error.message)

  const feature = await prisma.feature.findUnique({ where: { id: req.params.id } })
  if (!feature || feature.status === FeatureStatus.deleted) throw new NotFoundError('功能节点')

  if (req.user.role !== 'admin' && !req.user.productLineIds.includes(feature.productLineId)) {
    throw new AppError('无权编辑此功能节点', 403)
  }

  const updated = await prisma.feature.update({
    where: { id: req.params.id },
    data: { ...body.data, status: FeatureStatus.modified },
  })

  await prisma.featureHistory.create({
    data: {
      featureId: feature.id,
      docId: feature.id,
      docName: '手动编辑',
      type: FeatureStatus.modified,
      description: `名称: ${body.data.name ?? feature.name}，描述: ${body.data.description ?? feature.description ?? ''}`,
    },
  })

  res.json({ success: true, data: updated })
})

// ─── 手动删除功能节点 ─────────────────────────────────────────────────────────

/**
 * DELETE /api/features/:id
 * 手动删除功能节点
 * - 叶子节点：直接软删除
 * - 含子节点的父级节点：软删除所有子孙，并在父节点写入删除记录
 */
router.delete('/:id', async (req: AuthRequest, res: Response) => {
  const feature = await prisma.feature.findUnique({
    where: { id: req.params.id },
    include: { children: true },
  })
  if (!feature || feature.status === FeatureStatus.deleted) throw new NotFoundError('功能节点')

  if (req.user.role !== 'admin' && !req.user.productLineIds.includes(feature.productLineId)) {
    throw new AppError('无权删除此功能节点', 403)
  }

  // 递归获取所有子孙 ID
  async function getAllDescendantIds(parentId: string): Promise<string[]> {
    const children = await prisma.feature.findMany({
      where: { parentId },
      select: { id: true },
    })
    const ids: string[] = children.map((c) => c.id)
    for (const child of children) {
      ids.push(...(await getAllDescendantIds(child.id)))
    }
    return ids
  }

  const descendantIds = await getAllDescendantIds(feature.id)
  const allIds = [feature.id, ...descendantIds]

  await prisma.$transaction(async (tx) => {
    // 软删除节点及其子孙
    await tx.feature.updateMany({
      where: { id: { in: allIds } },
      data: { status: FeatureStatus.deleted },
    })

    // 在父节点（若有）写入删除记录；若无父节点则在自身写入
    const targetId = feature.parentId ?? feature.id
    await tx.featureHistory.create({
      data: {
        featureId: targetId,
        docId: feature.id,
        docName: '手动删除',
        type: FeatureStatus.deleted,
        description: `功能节点"${feature.name}"（含 ${descendantIds.length} 个子节点）已删除`,
      },
    })
  })

  res.json({ success: true, message: '功能节点已删除' })
})

export default router
