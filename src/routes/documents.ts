// src/routes/documents.ts
import { Router, Response } from 'express'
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
import { DocumentStatus, AiTaskType, AiTaskStatus } from '@prisma/client'

const router = Router()
router.use(authenticate as any)

// ─── Multer 配置（本地临时存储，处理后上传 OSS） ──────────────────────────────

const upload = multer({
  dest: '/tmp/plm-uploads/',
  limits: { fileSize: 50 * 1024 * 1024 }, // 50MB
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase()
    if (ext === '.docx' || ext === '.pdf') {
      cb(null, true)
    } else {
      cb(new ValidationError('仅支持 .docx 和 .pdf 格式') as any)
    }
  },
})

// ─── 模拟 OSS 上传（实际替换为 ali-oss 或 S3） ───────────────────────────────

async function uploadToOss(localPath: string, fileName: string): Promise<string> {
  // TODO: 替换为真实 OSS 上传逻辑
  // const client = new OSS({ ... })
  // const result = await client.put(`docs/${Date.now()}_${fileName}`, localPath)
  // return result.url
  return `${process.env.OSS_BASE_URL}/docs/${Date.now()}_${fileName}`
}

// ─── 获取文档列表 ─────────────────────────────────────────────────────────────

/**
 * GET /api/documents?productLineId=xxx&page=1&pageSize=20
 * 获取迭代文档列表（按产品线过滤）
 */
router.get('/', async (req: AuthRequest, res: Response) => {
  const { role, productLineIds } = req.user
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
      include: { productLine: { select: { name: true } } },
    }),
  ])

  res.json({
    success: true,
    data: {
      items: docs.map((d) => ({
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
      })),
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
router.get('/:id', async (req: AuthRequest, res: Response) => {
  const doc = await prisma.document.findUnique({
    where: { id: req.params.id },
    include: { productLine: { select: { name: true } }, aiTasks: { orderBy: { createdAt: 'asc' } } },
  })
  if (!doc) throw new NotFoundError('文档')

  // 权限校验
  if (req.user.role !== 'admin' && !req.user.productLineIds.includes(doc.productLineId)) {
    throw new AppError('无权访问此文档', 403)
  }

  res.json({ success: true, data: doc })
})

// ─── 上传新文档 ───────────────────────────────────────────────────────────────

const UploadSchema = z.object({
  productLineId: z.string().uuid(),
  projectName: z.string().min(1).max(200),
  jiraNumbers: z.string().optional(), // JSON 数组字符串 or 逗号分隔
})

/**
 * POST /api/documents
 * 上传需求文档，异步触发 AI 处理
 */
router.post(
  '/',
  upload.single('file'),
  async (req: AuthRequest, res: Response) => {
    if (!req.file) throw new ValidationError('请上传文件')

    const body = UploadSchema.safeParse(req.body)
    if (!body.success) throw new ValidationError(body.error.message)

    const { productLineId, projectName } = body.data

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
    if (req.user.role !== 'admin' && !req.user.productLineIds.includes(productLineId)) {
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
    const fileType = getFileType(req.file.originalname)

    // 上传到 OSS
    const fileUrl = await uploadToOss(filePath, req.file.originalname)

    // 清理临时文件
    fs.unlinkSync(filePath)

    // 创建文档记录（不锁定产品线，Worker 执行时才锁定）
    const doc = await prisma.document.create({
      data: {
        productLineId,
        projectName,
        jiraNumbers,
        fileName: req.file.originalname,
        fileUrl,
        fileType,
        fileSize: req.file.size,
        status: DocumentStatus.processing,
      },
    })

    // 入队：加入该产品线专属队列（串行执行，自动等待前序任务完成）
    await enqueueDocumentJob({
      docId: doc.id,
      productLineId,
      fileBuffer: fileBuffer as any,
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

// ─── 编辑/重试文档（处理失败时） ─────────────────────────────────────────────

/**
 * PUT /api/documents/:id/retry
 * 重新上传文件并触发重试（仅 failed 状态可用）
 */
router.put(
  '/:id/retry',
  upload.single('file'),
  async (req: AuthRequest, res: Response) => {
    const doc = await prisma.document.findUnique({
      where: { id: req.params.id },
      include: { productLine: true },
    })
    if (!doc) throw new NotFoundError('文档')
    if (doc.status !== DocumentStatus.failed) {
      throw new ValidationError('只有处理失败的文档才能重试')
    }

    if (req.user.role !== 'admin' && !req.user.productLineIds.includes(doc.productLineId)) {
      throw new AppError('无权操作此文档', 403)
    }

    let fileBuffer = fs.readFileSync(req.file?.path ?? '')
    let fileType = doc.fileType as 'docx' | 'pdf'
    let fileUrl = doc.fileUrl

    if (req.file) {
      fileBuffer = fs.readFileSync(req.file.path)
      fileType = getFileType(req.file.originalname)
      fileUrl = await uploadToOss(req.file.path, req.file.originalname)
      fs.unlinkSync(req.file.path)
    }

    await prisma.document.update({
      where: { id: doc.id },
      data: {
        status: DocumentStatus.processing,
        errorMessage: null,
        retryCount: { increment: 1 },
        fileUrl,
        fileType,
      },
    })

    await enqueueDocumentJob({
      docId: doc.id,
      productLineId: doc.productLineId,
      fileBuffer: fileBuffer as any,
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
 * 支持的 step 值：parse | compare | merge | extract
 *
 * 恢复逻辑：
 *   - parse：需要重新上传文件或使用已有 fileBuffer（从头执行）
 *   - compare/merge/extract：从 AiTask.resumeContext 读取上次存储的中间结果，续跑
 *   - extract 是特例：直接调用 runStep4AndFinalize，传入上次的 mergedContent
 */
router.post('/:id/steps/:step/retry', async (req: AuthRequest, res: Response) => {
  const { id: docId, step } = req.params

  // 校验 step 参数
  const validSteps: string[] = ['parse', 'compare', 'merge', 'extract']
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
  if (req.user.role !== 'admin' && !req.user.productLineIds.includes(doc.productLineId)) {
    throw new AppError('无权操作此文档', 403)
  }

  // 只允许对 failed 文档执行手动重试
  if (doc.status !== DocumentStatus.failed) {
    throw new ValidationError('只有处理失败（failed）状态的文档才能手动重试步骤')
  }

  // 查找该 step 最新的失败 AiTask，读取 resumeContext
  const failedTask = await prisma.aiTask.findFirst({
    where: { docId, type: stepType, status: AiTaskStatus.failed },
    orderBy: { createdAt: 'desc' },
  })
  if (!failedTask) {
    throw new NotFoundError(`未找到 ${step} 步骤的失败记录`)
  }
  const resumeCtx = failedTask.resumeContext ? JSON.parse(failedTask.resumeContext) : {}

  // 将文档重置为 processing
  await prisma.document.update({
    where: { id: docId },
    data: { status: DocumentStatus.processing, errorMessage: null },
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
        // Step4 专用重试：从 resumeContext 恢复 mergedContent
        const mergedContentSource = await (async () => {
          // 优先从 merge task 的结果读取 mergedContent
          const mergeTask = await prisma.aiTask.findFirst({
            where: { docId, type: AiTaskType.merge, status: AiTaskStatus.success },
            orderBy: { createdAt: 'desc' },
          })
          if (mergeTask?.result) {
            // mergeTask.result 里只保存了 mergedLength，实际 mergedContent 在 productLine
            // 因此从冲突解决后的合并结果或 productLine 最新版本中读取
          }
          // fallback：使用产品线当前合并文档（可能是上一版本，但仍可用）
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
          failedTask.id, // 复用已有 AiTask 记录，保留历史错误信息
        )
      } else if (stepType === AiTaskType.merge) {
        // Step3 重试：从 resumeContext 读取 differences 和 docType
        // 需要重新执行 mergeDocuments 然后继续 Step4
        const differences = resumeCtx.differences ?? []
        const docType = resumeCtx.docType ?? 'partial'
        const coveredFeatures: string[] = resumeCtx.coveredFeatures ?? []
        const pl = await prisma.productLine.findUnique({ where: { id: doc.productLineId } })
        const baselineContent = pl?.currentMergedContent ?? ''

        const { mergeDocuments } = await import('../services/kimi.service')
        let mergedContent = ''
        try {
          const r = await mergeDocuments(baselineContent, differences, docType)
          mergedContent = r.mergedContent
          // 更新已有 AiTask 记录为成功
          await prisma.aiTask.update({
            where: { id: failedTask.id },
            data: {
              status: AiTaskStatus.success,
              result: JSON.stringify({ mergedLength: mergedContent.length }),
              finishedAt: new Date(),
            },
          })
          await runStep4AndFinalize(docId, doc.productLineId, mergedContent, coveredFeatures)
        } catch (err) {
          await prisma.aiTask.update({
            where: { id: failedTask.id },
            data: { status: AiTaskStatus.failed, error: String(err).slice(0, 2000), finishedAt: new Date() },
          })
          await prisma.$transaction([
            prisma.document.update({ where: { id: docId }, data: { status: DocumentStatus.failed, errorMessage: String(err).slice(0, 500) } }),
            prisma.productLine.update({ where: { id: doc.productLineId }, data: { isProcessing: false } }),
          ])
        }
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
          await enqueue({
            ...existingJob.data,
            docId,
          })
        } else {
          // 无法从队列恢复：告知前端需要重新上传文件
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
      await prisma.$transaction([
        prisma.document.update({ where: { id: docId }, data: { status: DocumentStatus.failed, errorMessage: errMsg.slice(0, 500) } }),
        prisma.productLine.update({ where: { id: doc.productLineId }, data: { isProcessing: false } }),
      ]).catch(() => {})
    }
  })
})

// ─── 删除文档 ─────────────────────────────────────────────────────────────────

/**
 * DELETE /api/documents/:id
 */
router.delete('/:id', async (req: AuthRequest, res: Response) => {
  const doc = await prisma.document.findUnique({ where: { id: req.params.id } })
  if (!doc) throw new NotFoundError('文档')

  if (req.user.role !== 'admin' && !req.user.productLineIds.includes(doc.productLineId)) {
    throw new AppError('无权删除此文档', 403)
  }

  if (doc.status === DocumentStatus.processing) {
    throw new ValidationError('处理中的文档无法删除')
  }

  await prisma.document.delete({ where: { id: req.params.id } })
  res.json({ success: true, message: '文档已删除' })
})

export default router
