// src/routes/documents.ts
import { Router, Response , Request} from 'express'
import multer from 'multer'
import path from 'path'
import fs from 'fs'
import { z } from 'zod'
import { prisma } from '../utils/prisma'
import { authenticate, requireProductLineAccess } from '../middleware/auth'
import { AuthRequest } from '../types'
import { NotFoundError, ValidationError, AppError } from '../utils/errors'
import { enqueueDocumentJob, runStep4AndFinalize } from '../jobs/documentProcessor'
import { getFileType } from '../utils/documentParser'
import { uploadFile } from '../services/kimi.service'
import { logger } from '../utils/logger'
import { AiTaskStatus, AiTaskType, DocumentStatus } from '@prisma/client'

const router = Router()
router.use(authenticate as any)

function extractCompareSummary(result?: string | null) {
  if (!result) return null
  try {
    const parsed = JSON.parse(result)
    return {
      compareMode: parsed.compareMode ?? null,
      confidence: parsed.confidence ?? null,
      requiresManualReview: Boolean(parsed.requiresManualReview),
      manualReviewReason: parsed.manualReviewReason ?? null,
    }
  } catch {
    return null
  }
}

// ─── Multer 配置（本地临时存储，处理后上传 OSS） ──────────────────────────────

const uploadTempDir = process.env.UPLOAD_TMP_DIR || path.join(process.cwd(), 'tmp', 'plm-uploads')
fs.mkdirSync(uploadTempDir, { recursive: true })

const upload = multer({
  dest: uploadTempDir,
  limits: { fileSize: 50 * 1024 * 1024 }, // 50MB
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase()
    if (ext === '.docx' || ext === '.pdf' || ext === '.md' || ext === '.html' || ext === '.htm') {
      cb(null, true)
    } else {
      cb(new ValidationError('仅支持 .docx、.pdf、.md 和 .html 格式') as any)
    }
  },
})

// ─── 模拟 OSS 上传（实际替换为 ali-oss 或 S3） ───────────────────────────────

async function uploadToOss(localPath: string, fileName: string): Promise<string> {
  // 模拟将文件移动到 public/uploads 目录，以便我们在本地可以访问它来提取高保真 HTML
  const uploadDir = path.join(process.cwd(), 'public', 'uploads')
  if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true })
  }
  const targetName = `${Date.now()}_${fileName}`
  const targetPath = path.join(uploadDir, targetName)
  fs.copyFileSync(localPath, targetPath)
  
  // 返回相对路径，方便我们之后在 documentProcessor 中使用
  return `/uploads/${targetName}`
}

// ─── 获取文档列表 ─────────────────────────────────────────────────────────────

/**
 * GET /api/documents?productLineId=xxx&page=1&pageSize=20
 * 获取迭代文档列表（按产品线过滤）
 */
router.get('/', async (req: Request, res: Response) => {
  const { role, productLineIds } = req.user!
  const { productLineId, page = '1', pageSize = '20' } = req.query

  const skip = (Number(page) - 1) * Number(pageSize)

  const where: any = {
    ...(role !== 'admin' && { productLineId: { in: productLineIds } }),
    ...(productLineId && { productLineId }),
  }

  const [total, docs] = await Promise.all([
    prisma.document.count({ where }),
    prisma.document.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take: Number(pageSize),
      include: { 
        productLine: { select: { name: true } },
        aiTasks: { orderBy: { createdAt: 'asc' } }
      },
    }),
  ])

  res.json({
    success: true,
    data: {
      items: docs.map((d) => {
        const latestCompareTask = [...d.aiTasks].reverse().find((t) => t.type === AiTaskType.compare)
        return {
          id: d.id,
          productLineId: d.productLineId,
          productLineName: d.productLine.name,
          projectName: d.projectName,
          jiraNumbers: d.jiraNumbers,
          fileName: d.fileName,
          fileUrl: d.fileUrl,
          fileType: d.fileType,
          status: d.status,
          summary: d.summary,
          errorMessage: d.errorMessage,
          retryCount: d.retryCount,
          createdAt: d.createdAt,
          updatedAt: d.updatedAt,
          compareSummary: extractCompareSummary(latestCompareTask?.result),
          aiTasks: d.aiTasks.map(t => ({
            id: t.id,
            type: t.type,
            status: t.status,
            error: t.error
          }))
        }
      }),
      total,
      page: Number(page),
      pageSize: Number(pageSize),
    },
  })
})

/**
 * GET /api/documents/:id
 * 获取单个文档详情（含解析内容）
 */
router.get('/:id', async (req: Request, res: Response) => {
  const doc = await prisma.document.findUnique({
    where: { id: req.params.id },
    include: { productLine: { select: { name: true } }, aiTasks: { orderBy: { createdAt: 'asc' } } },
  })
  if (!doc) throw new NotFoundError('文档')

  // 权限校验
  if (req.user!.role !== 'admin' && !req.user!.productLineIds.includes(doc.productLineId)) {
    throw new AppError('无权访问此文档', 403)
  }

  res.json({ success: true, data: doc })
})

// ─── 上传新文档 ───────────────────────────────────────────────────────────────

const UploadSchema = z.object({
  productLineId: z.string().uuid(),
  projectName: z.string().min(1).max(200),
  jiraNumbers: z.string().optional(), // JSON 数组字符串 or 逗号分隔
  summary: z.string().optional(),
})

/**
 * POST /api/documents
 * 上传需求文档，异步触发 AI 处理
 */
router.post(
  '/',
  upload.single('file'),
  async (req: Request, res: Response) => {
    if (!req.file) throw new ValidationError('请上传文件')

    const body = UploadSchema.safeParse(req.body)
    if (!body.success) throw new ValidationError(body.error.message)

    const { productLineId, projectName, summary } = body.data

    // 解析 JIRA 号
    let jiraNumbers: string[] = []
    if (body.data.jiraNumbers) {
      try {
        jiraNumbers = JSON.parse(body.data.jiraNumbers)
      } catch {
        jiraNumbers = body.data.jiraNumbers.split(',').map((s) => s.trim()).filter(Boolean)
      }
    }

    // 校验产品线权限
    if (req.user!.role !== 'admin' && !req.user!.productLineIds.includes(productLineId)) {
      throw new AppError('无权向此产品线上传文档', 403)
    }

    // 校验产品线存在且未被删除
    const productLine = await prisma.productLine.findFirst({
      where: { id: productLineId, deletedAt: null },
    })
    if (!productLine) throw new NotFoundError('产品线')

    // 读取文件 Buffer
    const filePath = req.file.path
    const fileBuffer = fs.readFileSync(filePath)
    
    // 修复中文文件名乱码问题 (Multer 默认使用 latin1 解码 filename)
    let originalName = req.file.originalname
    try {
      originalName = Buffer.from(originalName, 'latin1').toString('utf8')
    } catch (e) {
      // 忽略转换错误
    }
    
    const fileType = getFileType(originalName)

    // 上传到 OSS
    const fileUrl = await uploadToOss(filePath, originalName)
    
    // 上传到 Kimi Files API
    const fileId = await uploadFile(fileBuffer, originalName)

    // 清理临时文件
    fs.unlinkSync(filePath)

    // 创建文档记录
    const doc = await prisma.document.create({
      data: {
        productLineId,
        projectName,
        jiraNumbers,
        summary,
        fileName: originalName,
        fileUrl,
        fileId, // 保存 Kimi file_id
        fileType,
        fileSize: req.file.size,
        status: DocumentStatus.waiting, // 初始状态为 waiting
      },
    })

    // 入队：加入该产品线专属队列
    await enqueueDocumentJob({
      docId: doc.id,
      productLineId,
      fileId, // 传递 fileId
      fileType,
    })

    res.status(201).json({
      success: true,
      data: {
        id: doc.id,
        status: doc.status,
        message: '文档上传成功，已加入处理队列，请稍后查看结果',
      },
    })
  },
)

/**
 * PUT /api/documents/:id
 * 更新文档信息并可选重新上传文件触发重试
 */
router.put(
  '/:id',
  upload.single('file'),
  async (req: Request, res: Response) => {
    const doc = await prisma.document.findUnique({
      where: { id: req.params.id },
      include: { productLine: true },
    })
    if (!doc) throw new NotFoundError('文档')
    
    // Only allow editing in waiting, conflict, failed states as per requirements
    if (['success', 'processing'].includes(doc.status)) {
      throw new ValidationError('当前状态的文档无法编辑')
    }

    if (req.user!.role !== 'admin' && !req.user!.productLineIds.includes(doc.productLineId)) {
      throw new AppError('无权操作此文档', 403)
    }

    const { projectName, summary } = req.body
    let jiraNumbers: string[] = []
    
    if (req.body.jiraNumbers) {
      if (Array.isArray(req.body.jiraNumbers)) {
        jiraNumbers = req.body.jiraNumbers
      } else {
        try {
          jiraNumbers = JSON.parse(req.body.jiraNumbers)
        } catch {
          jiraNumbers = req.body.jiraNumbers.split(',').map((s: string) => s.trim()).filter(Boolean)
        }
      }
    }

    let fileType = doc.fileType as 'docx' | 'pdf' | 'md' | 'html'
    let fileUrl = doc.fileUrl
    let fileId = doc.fileId
    let fileName = doc.fileName
    let fileSize = doc.fileSize

    // If new file is uploaded
    if (req.file) {
      const fileBuffer = fs.readFileSync(req.file.path)
      
      // 修复中文文件名乱码问题
      let originalName = req.file.originalname
      try {
        originalName = Buffer.from(originalName, 'latin1').toString('utf8')
      } catch (e) {
        // ignore
      }
      
      fileName = originalName
      fileSize = req.file.size
      fileType = getFileType(originalName)
      fileUrl = await uploadToOss(req.file.path, originalName)
      // Upload to Kimi
      fileId = await uploadFile(fileBuffer, originalName)
      fs.unlinkSync(req.file.path)
    }

    if (!fileId) {
       throw new AppError('文档缺少 fileId，无法重试，请重新上传', 400)
    }

    // Update document data and reset status to waiting to trigger processing again
    await prisma.document.update({
      where: { id: doc.id },
      data: {
        projectName: projectName || doc.projectName,
        jiraNumbers: jiraNumbers.length > 0 ? jiraNumbers : doc.jiraNumbers,
        summary: summary || doc.summary,
        fileName,
        fileSize,
        fileType,
        fileUrl,
        fileId,
        status: DocumentStatus.waiting,
        errorMessage: null,
        retryCount: { increment: 1 },
      },
    })

    // Re-enqueue the document for processing
    await enqueueDocumentJob({
      docId: doc.id,
      productLineId: doc.productLineId,
      fileId,
      fileType,
    })

    res.json({ success: true, message: '文档已更新并重新进入比对队列' })
  },
)

// ─── 编辑/重试文档（处理失败时） ─────────────────────────────────────────────

/**
 * PUT /api/documents/:id/retry
 * 重新上传文件并触发重试（仅 failed 状态可用）
 */
router.put(
  '/:id/retry',
  upload.single('file'),
  async (req: Request, res: Response) => {
    const doc = await prisma.document.findUnique({
      where: { id: req.params.id },
      include: { productLine: true },
    })
    if (!doc) throw new NotFoundError('文档')
    if (doc.status !== DocumentStatus.failed && doc.status !== DocumentStatus.graph_failed) {
      throw new ValidationError('只有处理失败的文档才能重试')
    }

    if (req.user!.role !== 'admin' && !req.user!.productLineIds.includes(doc.productLineId)) {
      throw new AppError('无权操作此文档', 403)
    }

    // 检查是否有排在前面的未完成文档
    const previousPendingDocs = await prisma.document.findFirst({
      where: {
        productLineId: doc.productLineId,
        createdAt: { lt: doc.createdAt },
        status: { in: [DocumentStatus.waiting, DocumentStatus.processing, DocumentStatus.graph_processing, DocumentStatus.conflict] }
      }
    })
    if (previousPendingDocs) {
      throw new AppError('存在排在前面的未完成文档，请先处理完之前的文档再重试此文档。', 400)
    }

    let fileType = doc.fileType as 'docx' | 'pdf' | 'md' | 'html'
    let fileUrl = doc.fileUrl
    let fileId = doc.fileId // 复用原有 fileId

    if (req.file) {
      const fileBuffer = fs.readFileSync(req.file.path)
      
      // 修复中文文件名乱码问题
      let originalName = req.file.originalname
      try {
        originalName = Buffer.from(originalName, 'latin1').toString('utf8')
      } catch (e) {
        // ignore
      }
      
      fileType = getFileType(originalName)
      fileUrl = await uploadToOss(req.file.path, originalName)
      // 重新上传到 Kimi
      fileId = await uploadFile(fileBuffer, originalName)
      fs.unlinkSync(req.file.path)
    }

    if (!fileId) {
       throw new AppError('文档缺少 fileId，无法重试，请重新上传', 400)
    }

    await prisma.document.update({
      where: { id: doc.id },
      data: {
        status: DocumentStatus.waiting, // 重置为 waiting
        errorMessage: null,
        retryCount: { increment: 1 },
        fileUrl,
        fileId,
        fileType,
      },
    })

    await enqueueDocumentJob({
      docId: doc.id,
      productLineId: doc.productLineId,
      fileId,
      fileType,
    })

    res.json({ success: true, message: '文档重试已触发' })
  },
)

// ─── 手动重试失败的 AI Step ──────────────────────────────────────────────────

/**
 * POST /api/documents/:id/steps/:step/retry
 *
 * 当某个 AI Step 自动重试全部耗尽后，前端展示"手动重试"按钮，
 * 点击后调用此接口，从失败节点（而非从头）继续执行。
 *
 * 支持的 step 值：parse | compare | extract | graph
 *
 * 恢复逻辑：
 *   - parse：需要重新上传文件或使用已有 fileBuffer（从头执行）
 *   - compare/merge/extract：从 AiTask.resumeContext 读取上次存储的中间结果，续跑
 *   - extract 是特例：直接调用 runStep4AndFinalize，传入上次的 mergedContent
 */
router.post('/:id/steps/:step/retry', async (req: Request, res: Response) => {
  const { id: docId, step } = req.params

  // 校验 step 参数
  const validSteps: string[] = ['parse', 'compare', 'extract', 'graph']
  if (!validSteps.includes(step)) {
    throw new ValidationError(`step 参数无效，可选值：${validSteps.join('、')}`)
  }
  const stepType = step as AiTaskType

  // 获取文档
  const doc = await prisma.document.findUnique({
    where: { id: docId },
    include: { productLine: true },
  })
  if (!doc) throw new NotFoundError('文档')

  // 权限校验
  if (req.user!.role !== 'admin' && !req.user!.productLineIds.includes(doc.productLineId)) {
    throw new AppError('无权操作此文档', 403)
  }

  // 只允许对 failed 文档执行手动重试
  if (doc.status !== DocumentStatus.failed && doc.status !== DocumentStatus.graph_failed) {
    throw new ValidationError('只有处理失败（failed 或 graph_failed）状态的文档才能手动重试步骤')
  }

  // 检查是否有排在前面的未完成文档
  const previousPendingDocs = await prisma.document.findFirst({
    where: {
      productLineId: doc.productLineId,
      createdAt: { lt: doc.createdAt },
      status: { in: [DocumentStatus.waiting, DocumentStatus.processing, DocumentStatus.graph_processing, DocumentStatus.conflict] }
    }
  })
  if (previousPendingDocs) {
    throw new AppError('存在排在前面的未完成文档，请先处理完之前的文档再重试此文档。', 400)
  }

  // 查找该 step 的最新的 AiTask（不再强求它必须是 failed，因为可能因为异常被卡在 running 状态）
  const failedTask = await prisma.aiTask.findFirst({
    where: { docId, type: stepType },
    orderBy: { createdAt: 'desc' },
  })
  
  // 如果数据库里根本没有这个任务，我们也可以优雅地处理，而不是直接抛 404
  const resumeCtx = failedTask?.resumeContext ? JSON.parse(failedTask.resumeContext) : {}

  // 将文档重置为 processing 或 graph_processing
  await prisma.document.update({
    where: { id: docId },
    data: { status: stepType === AiTaskType.graph ? DocumentStatus.graph_processing : DocumentStatus.processing, errorMessage: null },
  })
  // 重新锁定产品线
  await prisma.productLine.update({
    where: { id: doc.productLineId },
    data: { isProcessing: true },
  })

  res.json({ success: true, message: `${step} 步骤手动重试已触发` })

  // ── 异步执行，不阻塞响应 ──────────────────────────────────────────────────
  setImmediate(async () => {
    try {
      if (stepType === AiTaskType.extract) {
        // Step4 专用重试：从产品线当前基线恢复输入
        const mergedContentSource = await (async () => {
          const pl = await prisma.productLine.findUnique({ where: { id: doc.productLineId } })
          return pl?.currentMergedContent ?? ''
        })()

        // 从 parse task 读取 coveredFeatures
        const parseTask = await prisma.aiTask.findFirst({
          where: { docId, type: AiTaskType.parse, status: AiTaskStatus.success },
          orderBy: { createdAt: 'desc' },
        })
        const parseResult = parseTask?.result ? JSON.parse(parseTask.result) : {}
        const coveredFeatures: string[] = parseResult.coveredFeatures ?? resumeCtx.coveredFeatures ?? []

        await runStep4AndFinalize(
          docId,
          doc.productLineId,
          mergedContentSource,
          coveredFeatures,
          failedTask?.id, // 复用已有 AiTask 记录，保留历史错误信息
        )
            } else if (stepType === AiTaskType.graph) {
        const pl = await prisma.productLine.findUnique({ where: { id: doc.productLineId } })
        const mergedContent = pl?.currentMergedContent ?? ''
        const { runStep5AndFinalize } = await import('../jobs/documentProcessor')
        await runStep5AndFinalize(docId, doc.productLineId, mergedContent, failedTask?.id)
      } else {
        // parse 或 compare 失败：需要从头执行整个文档处理流程
        // 将文件重新入队（若是 parse 失败，fileBuffer 在 BullMQ 中仍存在）
        const existingJob = await (async () => {
          const { getProductLineQueue } = await import('../jobs/documentProcessor')
          const queue = getProductLineQueue(doc.productLineId)
          const jobs = await queue.getJobs(['completed', 'failed', 'active', 'waiting'])
          await queue.close()
          return jobs.find(j => j.data?.docId === docId)
        })()

        if (existingJob?.data) {
          const { enqueueDocumentJob: enqueue } = await import('../jobs/documentProcessor')
          // 清除旧 job ID，允许重新入队
          logger.info(`[Retry] 从 Redis 队列恢复文档任务 docId=${docId}`)
          await enqueue({
            ...existingJob.data,
            docId,
          })
        } else {
          // 无法从队列恢复：告知前端需要重新上传文件
          logger.warn(`[Retry] 无法从 BullMQ 队列找到旧任务 docId=${docId}，无法直接恢复 parse/compare`)
          await prisma.$transaction([
            prisma.document.update({
              where: { id: docId },
              data: { status: DocumentStatus.failed, errorMessage: '无法恢复处理上下文，请重新上传文件后重试' },
            }),
            prisma.productLine.update({ where: { id: doc.productLineId }, data: { isProcessing: false } }),
          ])
        }
      }
    } catch (err) {
      const errMsg = `手动重试 ${step} 失败：${String(err)}`
      logger.error(`[Retry] ${errMsg}`, err)
      await prisma.$transaction([
        prisma.document.update({ where: { id: docId }, data: { status: DocumentStatus.failed, errorMessage: errMsg.slice(0, 500) } }),
        prisma.productLine.update({ where: { id: doc.productLineId }, data: { isProcessing: false } }),
      ]).catch((txErr) => {
        logger.error(`[Retry] 重试失败后更新状态事务也失败 docId=${docId}`, txErr)
      })
    }
  })
})

// ─── 删除文档 ─────────────────────────────────────────────────────────────────

/**
 * DELETE /api/documents/:id
 */
router.delete('/:id', async (req: Request, res: Response) => {
  const doc = await prisma.document.findUnique({ where: { id: req.params.id } })
  if (!doc) throw new NotFoundError('文档')

  if (req.user!.role !== 'admin' && !req.user!.productLineIds.includes(doc.productLineId)) {
    throw new AppError('无权删除此文档', 403)
  }

  if (doc.status === DocumentStatus.success) {
    throw new ValidationError('已合并状态的文档无法删除')
  }

  // Transaction to delete AiTasks, ConflictOrders (and their cascaded items), then the document
  await prisma.$transaction([
    prisma.aiTask.deleteMany({ where: { docId: req.params.id } }),
    prisma.conflictOrder.deleteMany({ where: { docId: req.params.id } }),
    prisma.document.delete({ where: { id: req.params.id } })
  ])
  res.json({ success: true, message: '文档已删除' })
})

// ─── 下载文档 ─────────────────────────────────────────────────────────────────

/**
 * GET /api/documents/:id/download
 */
router.get('/:id/download', async (req: Request, res: Response) => {
  const doc = await prisma.document.findUnique({ where: { id: req.params.id } })
  if (!doc) throw new NotFoundError('文档')

  if (req.user!.role !== 'admin' && !req.user!.productLineIds.includes(doc.productLineId)) {
    throw new AppError('无权下载此文档', 403)
  }

  // document.fileUrl in this project is stored as "/uploads/filename.docx"
  // Need to map this back to physical file path
  if (!doc.fileUrl) {
    throw new NotFoundError('未找到文件路径')
  }

  const path = require('path')
  const fs = require('fs')
  
  // Example: fileUrl = "/uploads/168123456789-test.docx"
  // Physical path: "public/uploads/168123456789-test.docx"
  const fileName = doc.fileUrl.split('/').pop()
  if (!fileName) {
    throw new NotFoundError('文件路径解析失败')
  }
  
  const physicalPath = path.join(process.cwd(), 'public', 'uploads', fileName)
  
  if (!fs.existsSync(physicalPath)) {
    throw new NotFoundError('服务器上的实体文件已丢失')
  }

  res.download(physicalPath, doc.fileName)
})

export default router
