// src/routes/features.ts
import { Router, Response , Request} from 'express'
import { z } from 'zod'
import { prisma } from '../utils/prisma'
import { authenticate, requireProductLineAccess } from '../middleware/auth'
import { AuthRequest } from '../types'
import { NotFoundError, ValidationError, AppError } from '../utils/errors'
import { FeatureStatus, FeatureType } from '@prisma/client'
import type { FeatureNode } from '../types'

const router = Router()
router.use(authenticate as any)

function isDeletedContentBlock(block: { metadata?: unknown | null }) {
  return Boolean(
    block.metadata
      && typeof block.metadata === 'object'
      && 'deleted' in block.metadata
      && (block.metadata as { deleted?: unknown }).deleted,
  )
}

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
    contentBlocks: Array<{
      id: string; type: any; title: string | null; content: string
      metadata: any; sourceDocId: string | null; order: number
    }>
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
      images: [],
      contentBlocks: f.contentBlocks
        .filter((block) => !isDeletedContentBlock(block))
        .map((block) => ({
          id: block.id,
          type: block.type,
          title: block.title,
          content: block.content,
          metadata: block.metadata,
          sourceDocId: block.sourceDocId,
          order: block.order,
        })),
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
router.get('/', async (req: Request, res: Response) => {
  const { productLineId, search } = req.query

  if (!productLineId) throw new ValidationError('productLineId 是必填项')

  // 权限校验
  if (req.user!.role !== 'admin' && !req.user!.productLineIds.includes(productLineId as string)) {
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
      contentBlocks: { orderBy: [{ type: 'asc' }, { order: 'asc' }, { createdAt: 'asc' }] },
    },
  })

  const prismaAny = prisma as any
  const states = await prismaAny.currentKnowledgeState.findMany({
    where: { productLineId: productLineId as string },
    include: { chunk: { include: { images: true } } },
  })
  const imageByFeatureName = new Map<string, string[]>()
  for (const state of states as any[]) {
    const title = String(state?.chunk?.title || '')
    const logicalKey = String(state?.logicalChunkKey || '')
    const images = (state?.chunk?.images || []).map((img: any) => img.imageUrl)
    if (!images.length) continue
    for (const f of features) {
      if (title.includes(f.name) || logicalKey.includes(f.name.toLowerCase())) {
        const current = imageByFeatureName.get(f.name) || []
        imageByFeatureName.set(f.name, Array.from(new Set([...current, ...images])))
      }
    }
  }

  const tree = buildTree(features as any)
  const attachImages = (nodes: FeatureNode[]) => {
    for (const node of nodes) {
      node.images = imageByFeatureName.get(node.name) || []
      if (node.children.length > 0) attachImages(node.children)
    }
  }
  attachImages(tree)
  res.json({ success: true, data: tree })
})

/**
 * GET /api/features/:id/history
 * 获取单个功能节点的版本变更历史
 */
router.get('/:id/history', async (req: Request, res: Response) => {
  const feature = await prisma.feature.findUnique({
    where: { id: req.params.id },
    include: { histories: { orderBy: { date: 'desc' } } },
  })
  if (!feature) throw new NotFoundError('功能节点')

  if (req.user!.role !== 'admin' && !req.user!.productLineIds.includes(feature.productLineId)) {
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
router.post('/', async (req: Request, res: Response) => {
  const body = CreateFeatureSchema.safeParse(req.body)
  if (!body.success) throw new ValidationError(body.error.message)

  const { productLineId, parentId, name, description, type } = body.data

  if (req.user!.role !== 'admin' && !req.user!.productLineIds.includes(productLineId)) {
    throw new AppError('无权在此产品线新增功能', 403)
  }

  if (parentId) {
    const parent = await prisma.feature.findFirst({
      where: {
        id: parentId,
        productLineId,
        status: { not: FeatureStatus.deleted },
      },
    })
    if (!parent) throw new NotFoundError('父功能节点')
  }

  const lastSibling = await prisma.feature.findFirst({
    where: { productLineId, parentId: parentId ?? null, status: { not: FeatureStatus.deleted } },
    orderBy: { order: 'desc' },
  })
  const order = (lastSibling?.order ?? -1) + 1

  const feature = await prisma.feature.create({
    data: { productLineId, parentId, name, description, type, status: FeatureStatus.added, order },
  })

  // 辅助函数：查找根节点 ID
  async function findRootId(startId: string): Promise<string> {
    let currentId = startId;
    while (true) {
      const node = await prisma.feature.findUnique({
        where: { id: currentId },
        select: { id: true, parentId: true },
      });
      if (!node) throw new NotFoundError('Feature node not found');
      if (!node.parentId) return node.id;
      currentId = node.parentId;
    }
  }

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

  // 若有父节点，将记录写入根节点
  if (parentId) {
    const rootId = await findRootId(parentId);
    await prisma.featureHistory.create({
      data: {
        featureId: rootId,
        docId: feature.id,
        docName: '新增子节点',
        type: FeatureStatus.added, // 记录为新增类型
        description: `新增子节点 "${name}"`,
      },
    })
  }

  res.status(201).json({ success: true, data: feature })
})

// ─── 手动编辑功能节点 ─────────────────────────────────────────────────────────

const UpdateFeatureSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  description: z.string().max(2000).optional(),
  parentId: z.string().uuid().optional().nullable(),
  type: z.nativeEnum(FeatureType).optional(),
}).refine((data) => data.name !== undefined || data.description !== undefined || data.parentId !== undefined || data.type !== undefined, {
  message: '至少提供一个可修改字段',
})

/**
 * PUT /api/features/:id
 * 手动编辑功能节点名称/描述/父节点/类型
 */
router.put('/:id', async (req: Request, res: Response) => {
  const body = UpdateFeatureSchema.safeParse(req.body)
  if (!body.success) throw new ValidationError(body.error.message)

  const feature = await prisma.feature.findUnique({ where: { id: req.params.id } })
  if (!feature || feature.status === FeatureStatus.deleted) throw new NotFoundError('功能节点')

  if (req.user!.role !== 'admin' && !req.user!.productLineIds.includes(feature.productLineId)) {
    throw new AppError('无权编辑此功能节点', 403)
  }

  const { name, description, parentId, type } = body.data;

  // 检查移动逻辑（如果有修改 parentId）
  if (parentId !== undefined && parentId !== feature.parentId) {
    if (parentId !== null) {
      if (parentId === feature.id) {
        throw new ValidationError('目标父节点不能是自己');
      }
      
      // 递归获取目标节点的所有祖先，检查是否包含当前节点（防循环引用）
      let currentParentId: string | null = parentId;
      while (currentParentId) {
        if (currentParentId === feature.id) {
          throw new ValidationError('目标父节点不能是自己的后代节点');
        }
        const parentNodeInfo: { parentId: string | null } | null = await prisma.feature.findUnique({ where: { id: currentParentId }, select: { parentId: true } });
        if (!parentNodeInfo) throw new NotFoundError('目标父节点不存在');
        currentParentId = parentNodeInfo.parentId;
      }
    }
  }

  // 同层级唯一性校验
  const newName = name ?? feature.name;
  const newParentId = parentId !== undefined ? parentId : feature.parentId;

  if (name !== undefined || parentId !== undefined) {
    const existingSibling = await prisma.feature.findFirst({
      where: {
        productLineId: feature.productLineId,
        parentId: newParentId === undefined ? null : newParentId,
        name: newName,
        id: { not: feature.id },
        status: { not: FeatureStatus.deleted }
      }
    });
    if (existingSibling) {
      throw new ValidationError(`同一父节点下已存在同名节点 "${newName}"`);
    }
  }

  let newOrder = feature.order;
  let dataToUpdate: any = { status: FeatureStatus.modified };
  
  if (name !== undefined) dataToUpdate.name = name;
  if (description !== undefined) dataToUpdate.description = description;
  if (type !== undefined) dataToUpdate.type = type;
  
  if (parentId !== undefined && parentId !== feature.parentId) {
    const lastSibling = await prisma.feature.findFirst({
      where: { productLineId: feature.productLineId, parentId: newParentId === undefined ? null : newParentId, status: { not: FeatureStatus.deleted } },
      orderBy: { order: 'desc' },
    })
    newOrder = (lastSibling?.order ?? -1) + 1;
    dataToUpdate.parentId = newParentId;
    dataToUpdate.order = newOrder;
  }

  // Debug log
  console.log(`Updating feature ${req.params.id} with data:`, dataToUpdate);

  const updated = await prisma.feature.update({
    where: { id: req.params.id },
    data: dataToUpdate,
  })

  // 辅助函数：查找根节点 ID
  async function findRootId(startId: string): Promise<string> {
    let currentId = startId;
    while (true) {
      const node = await prisma.feature.findUnique({
        where: { id: currentId },
        select: { id: true, parentId: true },
      });
      if (!node) throw new NotFoundError('Feature node not found');
      if (!node.parentId) return node.id;
      currentId = node.parentId;
    }
  }

  const descParts = [];
  if (name !== undefined && name !== feature.name) descParts.push(`名称改为 "${name}"`);
  if (description !== undefined && description !== feature.description) descParts.push(`修改了描述`);
  if (type !== undefined && type !== feature.type) descParts.push(`类型改为 ${type === 'module' ? '业务模块' : '具体功能'}`);
  if (parentId !== undefined && parentId !== feature.parentId) {
    if (parentId === null) {
      descParts.push(`移动为根节点`);
    } else {
      const newParentNode = await prisma.feature.findUnique({ where: { id: parentId }, select: { name: true } });
      descParts.push(`移动至 "${newParentNode?.name}" 下`);
    }
  }

  const descStr = descParts.length > 0 ? descParts.join('，') : '无修改内容';

  await prisma.featureHistory.create({
    data: {
      featureId: feature.id,
      docId: feature.id,
      docName: '手动编辑',
      type: FeatureStatus.modified,
      description: descStr,
    },
  })

  // 若有新父节点，父节点也增加一条“编辑子节点”记录
  if (updated.parentId) {
    const rootId = await findRootId(updated.parentId);
    await prisma.featureHistory.create({
      data: {
        featureId: rootId,
        docId: feature.id,
        docName: '编辑子节点',
        type: FeatureStatus.modified,
        description: `编辑子节点 "${updated.name}": ${descStr}`,
      },
    })
  }

  res.json({ success: true, data: updated })
})

// ─── 移动/排序功能节点 ───────────────────────────────────────────────────────

const MoveFeatureSchema = z.object({
  parentId: z.string().uuid().nullable(),
  index: z.number().int().min(0),
})

/**
 * PUT /api/features/:id/move
 * 拖拽移动节点：支持调整同级顺序，也支持改变父子级关系
 */
router.put('/:id/move', async (req: Request, res: Response) => {
  const body = MoveFeatureSchema.safeParse(req.body)
  if (!body.success) throw new ValidationError(body.error.message)

  const feature = await prisma.feature.findUnique({ where: { id: req.params.id } })
  if (!feature || feature.status === FeatureStatus.deleted) throw new NotFoundError('功能节点')

  if (req.user!.role !== 'admin' && !req.user!.productLineIds.includes(feature.productLineId)) {
    throw new AppError('无权移动此功能节点', 403)
  }

  const { parentId, index } = body.data
  if (parentId === feature.id) {
    throw new ValidationError('目标父节点不能是自己')
  }

  if (parentId) {
    const parent = await prisma.feature.findFirst({
      where: {
        id: parentId,
        productLineId: feature.productLineId,
        status: { not: FeatureStatus.deleted },
      },
      select: { id: true, parentId: true },
    })
    if (!parent) throw new NotFoundError('目标父节点')

    let currentParentId: string | null = parentId
    while (currentParentId) {
      if (currentParentId === feature.id) {
        throw new ValidationError('目标父节点不能是自己的后代节点')
      }
      const parentNodeInfo: { parentId: string | null } | null = await prisma.feature.findUnique({
        where: { id: currentParentId },
        select: { parentId: true },
      })
      if (!parentNodeInfo) throw new NotFoundError('目标父节点不存在')
      currentParentId = parentNodeInfo.parentId
    }
  }

  const updated = await prisma.$transaction(async (tx) => {
    const reorderSiblings = async (siblingParentId: string | null, movingId?: string, insertIndex?: number) => {
      const siblings = await tx.feature.findMany({
        where: {
          productLineId: feature.productLineId,
          parentId: siblingParentId,
          status: { not: FeatureStatus.deleted },
          id: movingId ? { not: movingId } : undefined,
        },
        orderBy: [{ order: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true },
      })

      const orderedIds = siblings.map((item) => item.id)
      if (movingId && insertIndex !== undefined) {
        const safeIndex = Math.max(0, Math.min(insertIndex, orderedIds.length))
        orderedIds.splice(safeIndex, 0, movingId)
      }

      await Promise.all(
        orderedIds.map((id, order) =>
          tx.feature.update({
            where: { id },
            data: { order },
          }),
        ),
      )
    }

    if (feature.parentId !== parentId) {
      await reorderSiblings(feature.parentId, feature.id)
    }

    await tx.feature.update({
      where: { id: feature.id },
      data: {
        parentId,
        status: FeatureStatus.modified,
      },
    })

    await reorderSiblings(parentId, feature.id, index)

    const moved = await tx.feature.findUnique({ where: { id: feature.id } })
    if (!moved) throw new NotFoundError('功能节点')

    await tx.featureHistory.create({
      data: {
        featureId: feature.id,
        docId: feature.id,
        docName: '手动拖拽',
        type: FeatureStatus.modified,
        description: parentId ? `拖拽移动到新的父节点下，排序位置 ${index + 1}` : `拖拽移动为根节点，排序位置 ${index + 1}`,
      },
    })

    return moved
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
router.delete('/:id', async (req: Request, res: Response) => {
  const feature = await prisma.feature.findUnique({
    where: { id: req.params.id },
    include: { children: true },
  })
  if (!feature || feature.status === FeatureStatus.deleted) throw new NotFoundError('功能节点')

  if (req.user!.role !== 'admin' && !req.user!.productLineIds.includes(feature.productLineId)) {
    throw new AppError('无权删除此功能节点', 403)
  }

  if (!feature.parentId) {
    throw new ValidationError('根节点不支持删除，请改为编辑名称或调整子节点')
  }
  const parentFeatureId = feature.parentId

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

  // 辅助函数：查找根节点 ID
  async function findRootId(startId: string): Promise<string> {
    let currentId = startId;
    while (true) {
      const node = await prisma.feature.findUnique({
        where: { id: currentId },
        select: { id: true, parentId: true },
      });
      if (!node) throw new NotFoundError('Feature node not found');
      if (!node.parentId) return node.id;
      currentId = node.parentId;
    }
  }

  await prisma.$transaction(async (tx) => {
    // 软删除节点及其子孙
    await tx.feature.updateMany({
      where: { id: { in: allIds } },
      data: { status: FeatureStatus.deleted },
    })

    const rootId = await findRootId(parentFeatureId);
    await tx.featureHistory.create({
      data: {
        featureId: rootId,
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
