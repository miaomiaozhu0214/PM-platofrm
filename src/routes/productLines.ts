// src/routes/productLines.ts
import { Router, Response , Request} from 'express'
import { z } from 'zod'
import { prisma } from '../utils/prisma'
import { authenticate, requireProductLineAccess, requireAdmin } from '../middleware/auth'
// @ts-ignore
import HTMLToDOCX from 'html-to-docx'
import { clearProductLineGraph } from '../utils/neo4j'
import { writeOntologyToNeo4j } from '../utils/neo4j'
import { AuthRequest } from '../types'
import { NotFoundError, ValidationError } from '../utils/errors'
import { getCurrentKnowledgeSnapshot } from '../services/knowledge.service'
import { synthesizeBaselineFromKnowledge, extractGraphTriplets } from '../services/kimi.service'
import { marked } from 'marked'
import { logger } from '../utils/logger'

const router = Router()
router.use(authenticate as any)

const ProductLineSchema = z.object({
  name: z.string().min(1).max(100),
  owners: z.array(z.string().min(1)).min(1),
  description: z.string().max(2000).optional(),
})

const UpdateMergedContentSchema = z.object({
  content: z.string().min(1).max(2_000_000),
})

/**
 * GET /api/product-lines
 * 列出当前用户有权限的产品线（含统计数）
 */
router.get('/', async (req: Request, res: Response) => {
  const { role, productLineIds } = req.user!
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
  async (req: Request, res: Response) => {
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
router.post('/', requireAdmin as any, async (req: Request, res: Response) => {
  const body = ProductLineSchema.safeParse(req.body)
  if (!body.success) throw new ValidationError(body.error.message)

  const { name, owners, description } = body.data

  const pl = await prisma.productLine.create({
    data: { name, owners, description },
  })

  res.status(201).json({ success: true, data: pl })
})

/**
 * PUT /api/product-lines/:id
 * 编辑产品线
 */
router.put(
  '/:id',
  requireAdmin as any,
  async (req: Request, res: Response) => {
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
  async (req: Request, res: Response) => {
    const body = UpdateMergedContentSchema.safeParse(req.body)
    if (!body.success) throw new ValidationError(body.error.message)

    const { content } = body.data
    if (!/<\/?[a-z][\s\S]*>/i.test(content)) {
      throw new ValidationError('content 需为 HTML 富文本')
    }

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

router.post(
  '/:id/generate-baseline',
  requireProductLineAccess('id') as any,
  async (req: Request, res: Response) => {
    const pl = await prisma.productLine.findFirst({
      where: { id: req.params.id, deletedAt: null },
    })
    if (!pl) throw new NotFoundError('产品线')

    const snapshot = await getCurrentKnowledgeSnapshot(pl.id)
    if (snapshot.length < 2) {
      throw new ValidationError('当前有效知识分片不足 2 条，无法生成基线')
    }
    const knowledgeUnits = snapshot.map((item: any) => ({
      logicalChunkKey: item.logicalChunkKey,
      title: item.chunk.title,
      content: item.chunk.content,
    }))
    const generated = await synthesizeBaselineFromKnowledge({
      existingBaseline: pl.currentMergedContent ?? '',
      knowledgeUnits,
    })
    const markdown = generated.content.replace(/!\[[^\]]*\]\([^)]+\)/g, '')
    const html = (await marked.parse(markdown)).replace(/<img[\s\S]*?>/gi, '')

    await prisma.productLine.update({
      where: { id: pl.id },
      data: {
        currentMergedContent: html,
        version: { increment: 1 },
      },
    })

    setImmediate(async () => {
      try {
        await clearProductLineGraph(pl.id)
        const graphResult = await extractGraphTriplets(html)
        if (graphResult.relations.length > 0) {
          await writeOntologyToNeo4j(pl.id, graphResult.relations)
        }
      } catch (err) {
        logger.error(`[BaselineGraph] 图谱异步提取失败 productLineId=${pl.id}: ${String(err)}`)
      }
    })

    res.json({
      success: true,
      data: {
        content: html,
        coverage: generated.coverage,
        chunkCount: knowledgeUnits.length,
      },
      message: '基线已按知识快照生成，图谱任务已异步触发',
    })
  },
)

/**
 * DELETE /api/product-lines/:id
 * 软删除产品线（级联软删除关联数据，并释放产品线名称）
 */
router.delete(
  '/:id',
  requireAdmin as any,
  async (req: Request, res: Response) => {
    const pl = await prisma.productLine.findFirst({
      where: { id: req.params.id, deletedAt: null },
    })
    if (!pl) throw new NotFoundError('产品线')

    const now = new Date()

    // 软删除产品线，并给名称加上已删除的后缀以释放名称
    await prisma.productLine.update({
      where: { id: req.params.id },
      data: { 
        deletedAt: now,
        name: `${pl.name}_deleted_${now.getTime()}` 
      },
    })

    // 异步清理关联的知识图谱数据，释放 Neo4j 空间
    clearProductLineGraph(req.params.id).catch(err => {
      console.error(`[Neo4j] Failed to clear graph for deleted productLine ${req.params.id}:`, err)
    })

    res.json({ success: true, message: '产品线已删除' })
  },
)

/**
 * GET /api/product-lines/:id/download
 * 导出/下载当前产品线的基线文档
 */
router.get(
  '/:id/download',
  requireProductLineAccess('id') as any,
  async (req: Request, res: Response) => {
    const pl = await prisma.productLine.findFirst({
      where: { id: req.params.id, deletedAt: null },
    })
    
    if (!pl) throw new NotFoundError('产品线')
    if (!pl.currentMergedContent) {
      throw new ValidationError('该产品线暂无基线文档内容可下载')
    }

    // 转换图片路径为绝对路径
    // 当 HTML 被下载到本地打开时，如果没有绝对域名，/uploads/images/... 这样的相对路径会指向 C:/uploads/... 导致图片丢失
    const host = req.get('host') || 'localhost:3000'
    const protocol = req.protocol || 'http'
    const baseUrl = `${protocol}://${host}`
    
    const processedContent = pl.currentMergedContent.replace(
      /src="(\/uploads\/images\/[^"]+)"/g, 
      `src="${baseUrl}$1"`
    )

    // 将 HTML 内容包装为一个基础的 HTML 文件结构，方便用户在浏览器或 Word 中直接打开
    const htmlContent = `
<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <title>${pl.name} - 基准文档</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; line-height: 1.6; padding: 20px; max-width: 800px; margin: 0 auto; color: #333; }
    h1, h2, h3 { color: #1a1a1a; margin-top: 1.5em; }
    table { border-collapse: collapse; width: 100%; margin-bottom: 1em; }
    table, th, td { border: 1px solid #ddd; }
    th, td { padding: 8px 12px; text-align: left; }
    th { background-color: #f5f5f5; }
    p { margin-bottom: 1em; }
    img { max-width: 100%; height: auto; display: block; margin: 10px 0; }
  </style>
</head>
<body>
  ${processedContent}
</body>
</html>
    `

    // 将 HTML 转换为 DOCX Buffer
    const fileBuffer = await HTMLToDOCX(htmlContent, null, {
      table: { row: { cantSplit: true } },
      footer: true,
      pageNumber: true,
    })

    // 生成安全的文件名（移除特殊字符）
    const safeName = pl.name.replace(/[^a-zA-Z0-9\u4e00-\u9fa5]/g, '_')
    const fileName = `${safeName}_基准文档.docx`

    // 设置响应头为附件下载 (Word 文档类型)
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(fileName)}"`)
    
    // 发送二进制文件内容
    res.send(fileBuffer)
  }
)

export default router
