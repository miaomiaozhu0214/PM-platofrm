// src/routes/documents.ts
import { Router, Response , Request} from 'express'
import multer from 'multer'
import path from 'path'
import fs from 'fs'
import { z } from 'zod'
import { prisma } from '../utils/prisma'
import { authenticate } from '../middleware/auth'
import { NotFoundError, ValidationError, AppError } from '../utils/errors'
import {
  buildFeatureExtractionCommitPreview,
  enqueueDocumentJob,
  finalizeFeatureExtractionAndPersistKnowledge,
  runStep4AndFinalize,
} from '../jobs/documentProcessor'
import { getFileType } from '../utils/documentParser'
import { logger } from '../utils/logger'
import { AiTaskStatus, AiTaskType, DocumentStatus, FeatureStatus } from '@prisma/client'
import { preprocessDocument } from '../services/documentPreprocess.service'
import { getPromptTemplateContent } from '../services/promptTemplates.service'
import { runCursorSdkOneShotWithPrompt } from '../services/cursorSdkTest.service'
import {
  buildFeatureCandidateUserContent,
  buildFeatureExtractionContext,
  buildFeatureMergeUserContent,
  compareDocuments,
  compareDocumentsWithCursor,
  extractFeatureCandidates,
  extractFeatureChanges,
  mergeFeatureCandidates,
  parseDocumentContent,
  toFeatureCandidates,
  type NormalizedFeatureCandidate,
  type RawFeatureCandidate,
} from '../services/kimi.service'
import { saveLlmPromptDebugLog } from '../services/llmPromptDebugLog.service'
import type { CompareResult, ExtractResult, ParseResult } from '../types'
import type { LlmSessionOptions } from '../services/llmSessionAdapter.service'
import { buildFeatureTreeSummary } from '../utils/documentParser'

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

function getLocalPathFromFileUrl(fileUrl: string): string {
  if (fileUrl.startsWith('/uploads/')) {
    return path.join(process.cwd(), 'public', fileUrl)
  }
  return path.join(process.cwd(), fileUrl)
}

function readMarkdownFromFile(filePath: string): string {
  const markdown = fs.readFileSync(filePath, 'utf8')
  if (!markdown.trim()) {
    throw new ValidationError('Markdown 文件内容为空')
  }
  return markdown
}

async function runPreprocessInBackground(docId: string, fileUrl: string, fileType: string) {
  setImmediate(async () => {
    try {
      const rawFilePath = getLocalPathFromFileUrl(fileUrl)
      const result = await preprocessDocument(docId, rawFilePath, fileType)
      await prisma.document.update({
        where: { id: docId },
        data: {
          preprocessedMarkdown: result.markdown,
          preprocessStatus: 'completed',
          preprocessError: result.warnings.length ? result.warnings.join('\n') : null,
          parsedContent: result.markdown,
          status: DocumentStatus.waiting_ai,
        },
      })
      logger.info(`[Documents] 文档预处理完成 docId=${docId}`)
    } catch (error) {
      const message = String(error)
      logger.error(`[Documents] 文档预处理失败 docId=${docId}: ${message}`)
      await prisma.document.update({
        where: { id: docId },
        data: {
          preprocessStatus: 'failed',
          preprocessError: message.slice(0, 2000),
          status: DocumentStatus.failed,
          errorMessage: message.slice(0, 1000),
        },
      }).catch((updateError) => {
        logger.error(`[Documents] 写入预处理失败状态也失败 docId=${docId}: ${String(updateError)}`)
      })
    }
  })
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
          preprocessStatus: d.preprocessStatus,
          preprocessedMarkdown: d.preprocessedMarkdown,
          preprocessError: d.preprocessError,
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
            error: t.error,
            result: t.result,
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

const WorkbenchParseWithCursorSchema = z.object({
  inputs: z.array(z.object({
    id: z.string().min(1).max(200),
    label: z.string().min(1).max(200),
    source: z.string().optional(),
    content: z.string().min(1),
  })).min(1),
})

const WorkbenchParseWithKimiSchema = WorkbenchParseWithCursorSchema
const WorkbenchCompareWithCursorSchema = WorkbenchParseWithCursorSchema
const WorkbenchCompareWithKimiSchema = WorkbenchParseWithCursorSchema
const WorkbenchExtractWithCursorSchema = WorkbenchParseWithCursorSchema
const WorkbenchExtractWithKimiSchema = WorkbenchParseWithCursorSchema
const WorkbenchCommitExtractSchema = WorkbenchParseWithCursorSchema.extend({
  taskId: z.string().min(1),
  targetSelections: z.array(z.object({
    changeIndex: z.number().int().min(0),
    featureId: z.string().min(1).optional(),
    createNew: z.boolean().optional(),
  })).optional(),
})
const WORKBENCH_PARSE_MAX_CHARS = 150_000

const WorkbenchParseResultSchema = z.object({
  docType: z.enum(['full', 'partial']),
  summary: z.string(),
  coveredFeatures: z.array(z.string()),
  sections: z.array(z.string()),
})

const WorkbenchExtractResultSchema = z.object({
  changes: z.array(z.object({
    path: z.array(z.string()),
    nodeType: z.enum(['module', 'feature']).default('feature'),
    type: z.enum(['added', 'modified', 'deleted', 'unchanged']).optional(),
    changeType: z.enum(['added', 'modified', 'deleted', 'unchanged']).optional(),
    name: z.string(),
    description: z.string().optional(),
    contentUpdates: z.array(z.object({
      blockType: z.enum(['overview', 'screenshot', 'rule', 'field', 'api']).optional(),
      operation: z.enum(['append', 'replace', 'delete']).optional(),
      title: z.string().optional(),
      content: z.string().optional(),
      targetHint: z.string().optional(),
      evidence: z.string().optional(),
      reason: z.string().optional(),
    })).optional(),
  })).transform((changes) => changes.map((change) => ({
    path: change.path,
    nodeType: change.nodeType,
    type: change.type || change.changeType || 'modified',
    name: change.name,
    description: change.description,
    contentUpdates: change.contentUpdates,
  }))),
})

const WorkbenchFeatureCandidatesResultSchema = z.object({
  candidates: z.array(z.object({
    path: z.array(z.string()).optional(),
    nodeType: z.enum(['module', 'feature']).optional(),
    changeType: z.enum(['added', 'modified', 'deleted', 'unchanged']).optional(),
    type: z.enum(['added', 'modified', 'deleted', 'unchanged']).optional(),
    name: z.string(),
    sourceAnchor: z.string().optional(),
    summary: z.string().optional(),
    evidence: z.string().optional(),
  })),
})

function normalizeJsonLikeText(text: string): string {
  return text
    .replace(/，/g, ',')
    .replace(/：/g, ':')
    .replace(/“|”/g, '"')
    .replace(/‘|’/g, "'")
    .replace(/,\s*([}\]])/g, '$1')
}

function extractJsonObjectText(raw: string): string {
  const stripped = raw
    .replace(/^```(?:json)?\s*/im, '')
    .replace(/\s*```\s*$/m, '')
    .trim()
  const first = stripped.indexOf('{')
  const last = stripped.lastIndexOf('}')
  if (first < 0 || last <= first) {
    throw new ValidationError('Cursor SDK 返回内容中未找到 JSON 对象')
  }
  return stripped.slice(first, last + 1)
}

function parseWorkbenchParseJson(raw: string) {
  const jsonText = extractJsonObjectText(raw)
  let parsed: unknown
  try {
    parsed = JSON.parse(jsonText)
  } catch {
    parsed = JSON.parse(normalizeJsonLikeText(jsonText))
  }
  const result = WorkbenchParseResultSchema.safeParse(parsed)
  if (!result.success) {
    throw new ValidationError(`文档解析结果 JSON 结构不符合要求：${result.error.message}`)
  }
  return result.data
}

function parseWorkbenchExtractJson(raw: string) {
  const jsonText = extractJsonObjectText(raw)
  let parsed: unknown
  try {
    parsed = JSON.parse(jsonText)
  } catch {
    parsed = JSON.parse(normalizeJsonLikeText(jsonText))
  }
  const result = WorkbenchExtractResultSchema.safeParse(parsed)
  if (!result.success) {
    throw new ValidationError(`功能提取结果 JSON 结构不符合要求：${result.error.message}`)
  }
  return result.data
}

function parseWorkbenchFeatureCandidatesJson(raw: string) {
  const jsonText = extractJsonObjectText(raw)
  let parsed: unknown
  try {
    parsed = JSON.parse(jsonText)
  } catch {
    parsed = JSON.parse(normalizeJsonLikeText(jsonText))
  }
  const result = WorkbenchFeatureCandidatesResultSchema.safeParse(parsed)
  if (!result.success) {
    throw new ValidationError(`候选提取结果 JSON 结构不符合要求：${result.error.message}`)
  }
  return result.data
}

function buildWorkbenchParseTaskResult(provider: 'kimi' | 'cursor', parsed: z.infer<typeof WorkbenchParseResultSchema>, meta?: Record<string, unknown>) {
  return {
    provider,
    docType: parsed.docType,
    summary: parsed.summary,
    coveredFeatures: parsed.coveredFeatures,
    sections: parsed.sections,
    ...(meta || {}),
  }
}

async function saveWorkbenchParseTask(docId: string, result: ReturnType<typeof buildWorkbenchParseTaskResult>) {
  return prisma.aiTask.create({
    data: {
      docId,
      type: AiTaskType.parse,
      status: AiTaskStatus.success,
      result: JSON.stringify(result),
      startedAt: new Date(),
      finishedAt: new Date(),
    },
  })
}

function buildSelectedContent(inputs: z.infer<typeof WorkbenchParseWithCursorSchema>['inputs'], maxChars = WORKBENCH_PARSE_MAX_CHARS) {
  return inputs
    .map((input, index) => [
      `【输入产物 ${index + 1}：${input.label}】`,
      input.source ? `来源：${input.source}` : '',
      input.content,
    ].filter(Boolean).join('\n'))
    .join('\n\n---\n\n')
    .slice(0, maxChars)
}

function tryParseInputJson(content: string): any | null {
  try {
    return JSON.parse(content)
  } catch {
    try {
      return JSON.parse(normalizeJsonLikeText(extractJsonObjectText(content)))
    } catch {
      return null
    }
  }
}

function buildWorkbenchCompareParseResult(inputs: z.infer<typeof WorkbenchParseWithCursorSchema>['inputs'], fallbackContent: string): ParseResult {
  const parseInput = inputs.find((input) => input.id.includes('parse') || input.label.includes('文档解析'))
  const parsed = parseInput ? tryParseInputJson(parseInput.content) : null
  return {
    docType: parsed?.docType === 'full' ? 'full' : 'partial',
    summary: typeof parsed?.summary === 'string' ? parsed.summary : '',
    coveredFeatures: Array.isArray(parsed?.coveredFeatures) ? parsed.coveredFeatures.filter((item: unknown) => typeof item === 'string') : [],
    sections: Array.isArray(parsed?.sections) ? parsed.sections.filter((item: unknown) => typeof item === 'string') : [],
    content: fallbackContent,
  }
}

function buildWorkbenchCompareTaskResult(provider: 'kimi' | 'cursor', result: CompareResult, meta?: Record<string, unknown>) {
  return {
    provider,
    hasConflict: result.hasConflict,
    conflicts: result.conflicts ?? [],
    differences: result.differences ?? [],
    compareMode: result.compareMode ?? null,
    confidence: result.confidence ?? null,
    requiresManualReview: result.requiresManualReview ?? false,
    manualReviewReason: result.manualReviewReason ?? null,
    evidenceSummary: result.evidenceSummary ?? null,
    ...(meta || {}),
  }
}

async function saveWorkbenchCompareTask(docId: string, result: ReturnType<typeof buildWorkbenchCompareTaskResult>) {
  return prisma.aiTask.create({
    data: {
      docId,
      type: AiTaskType.compare,
      status: AiTaskStatus.success,
      result: JSON.stringify(result),
      startedAt: new Date(),
      finishedAt: new Date(),
    },
  })
}

function buildWorkbenchExtractTaskResult(provider: 'kimi' | 'cursor', result: ExtractResult, meta?: Record<string, unknown>) {
  return {
    provider,
    changes: result.changes ?? [],
    ...(meta || {}),
  }
}

function buildWorkbenchCandidateTaskResult(provider: 'kimi' | 'cursor', candidates: NormalizedFeatureCandidate[], meta?: Record<string, unknown>) {
  return {
    provider,
    phase: 'candidate',
    candidates,
    ...(meta || {}),
  }
}

async function saveWorkbenchExtractTask(docId: string, result: ReturnType<typeof buildWorkbenchExtractTaskResult>) {
  return prisma.aiTask.create({
    data: {
      docId,
      type: AiTaskType.extract,
      status: AiTaskStatus.success,
      result: JSON.stringify(result),
      startedAt: new Date(),
      finishedAt: new Date(),
    },
  })
}

async function saveWorkbenchCandidateTask(docId: string, result: ReturnType<typeof buildWorkbenchCandidateTaskResult>) {
  return prisma.aiTask.create({
    data: {
      docId,
      type: AiTaskType.extract,
      status: AiTaskStatus.success,
      result: JSON.stringify(result),
      startedAt: new Date(),
      finishedAt: new Date(),
    },
  })
}

function buildWorkbenchCoveredFeatures(inputs: z.infer<typeof WorkbenchParseWithCursorSchema>['inputs']): string[] {
  const values = new Set<string>()
  for (const input of inputs) {
    const parsed = tryParseInputJson(input.content)
    if (Array.isArray(parsed?.coveredFeatures)) {
      parsed.coveredFeatures.forEach((item: unknown) => {
        if (typeof item === 'string' && item.trim()) values.add(item.trim())
      })
    }
    if (Array.isArray(parsed?.differences)) {
      parsed.differences.forEach((item: any) => {
        if (typeof item?.featurePath === 'string' && item.featurePath.trim()) values.add(item.featurePath.trim())
      })
    }
  }
  return Array.from(values)
}

function buildWorkbenchCandidateInput(inputs: z.infer<typeof WorkbenchParseWithCursorSchema>['inputs']): NormalizedFeatureCandidate[] {
  const candidates: NormalizedFeatureCandidate[] = []
  inputs.forEach((input, index) => {
    const parsed = tryParseInputJson(input.content)
    if (!Array.isArray(parsed?.candidates)) return
    const rawCandidates = parsed.candidates.map((item: any) => ({
      path: item.path,
      nodeType: item.nodeType,
      changeType: item.changeType || item.type,
      name: item.name,
      sourceAnchor: item.sourceAnchor,
      summary: item.summary,
      evidence: item.evidence,
    })) as RawFeatureCandidate[]
    candidates.push(...toFeatureCandidates(rawCandidates, index + 1, rawCandidates.length || 100))
  })
  return candidates
}

async function getFeatureTreeSummary(productLineId: string) {
  const existingFeatures = await prisma.feature.findMany({
    where: { productLineId, status: { not: FeatureStatus.deleted } },
    select: { id: true, parentId: true, name: true, description: true },
  })
  return buildFeatureTreeSummary(existingFeatures)
}

async function buildWorkbenchDebugSession(req: Request, doc: { id: string; productLineId: string }, source: string): Promise<LlmSessionOptions> {
  return {
    profile: 'job',
    storeMode: 'preview',
    injectHistory: false,
    debugActorUserId: req.user!.userId,
    debugActorUsername: await getActorUsername(req.user!.userId),
    debugSource: source,
    debugProductLineId: doc.productLineId,
    debugDocumentId: doc.id,
  }
}

async function getActorUsername(userId: string): Promise<string | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { username: true },
  })
  return user?.username ?? null
}

/**
 * POST /api/documents
 * 上传需求文档，先预处理为 Markdown，后续 AI 处理由用户显式触发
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

    const filePath = req.file.path
    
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
    const rawMarkdown = fileType === 'md' ? readMarkdownFromFile(filePath) : null
    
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
        fileId: null,
        fileType,
        fileSize: req.file.size,
        status: rawMarkdown ? DocumentStatus.waiting_ai : DocumentStatus.preprocessing,
        preprocessStatus: rawMarkdown ? 'completed' : 'processing',
        preprocessError: null,
        parsedContent: rawMarkdown,
        preprocessedMarkdown: rawMarkdown,
      },
    })

    if (!rawMarkdown) {
      await runPreprocessInBackground(doc.id, fileUrl, fileType)
    }

    res.status(201).json({
      success: true,
      data: {
        id: doc.id,
        status: doc.status,
        message: rawMarkdown ? 'Markdown 文档上传成功，可开始迭代处理' : '文档上传成功，正在预处理为 Markdown',
      },
    })
  },
)

router.post('/:id/start-ai-processing', async (req: Request, res: Response) => {
  const doc = await prisma.document.findUnique({ where: { id: req.params.id } })
  if (!doc) throw new NotFoundError('文档')

  if (req.user!.role !== 'admin' && !req.user!.productLineIds.includes(doc.productLineId)) {
    throw new AppError('无权操作此文档', 403)
  }
  if (doc.preprocessStatus !== 'completed' || !doc.preprocessedMarkdown?.trim()) {
    throw new ValidationError('文档尚未完成预处理，无法开始 AI 处理')
  }
  if (doc.status !== DocumentStatus.waiting_ai && doc.status !== DocumentStatus.failed) {
    throw new ValidationError('当前状态无法开始 AI 处理')
  }

  await prisma.document.update({
    where: { id: doc.id },
    data: { status: DocumentStatus.waiting, errorMessage: null },
  })

  await enqueueDocumentJob({
    docId: doc.id,
    productLineId: doc.productLineId,
    fileId: doc.fileId,
    fileType: doc.fileType as any,
  })

  res.json({ success: true, message: '已开始 AI 处理' })
})

router.post('/:id/repreprocess', async (req: Request, res: Response) => {
  const doc = await prisma.document.findUnique({ where: { id: req.params.id } })
  if (!doc) throw new NotFoundError('文档')

  if (req.user!.role !== 'admin' && !req.user!.productLineIds.includes(doc.productLineId)) {
    throw new AppError('无权操作此文档', 403)
  }

  await prisma.document.update({
    where: { id: doc.id },
    data: {
      status: DocumentStatus.preprocessing,
      preprocessStatus: 'processing',
      preprocessError: null,
      errorMessage: null,
    },
  })
  await runPreprocessInBackground(doc.id, doc.fileUrl, doc.fileType)

  res.json({ success: true, message: '已重新开始文档预处理' })
})

router.post('/:id/workbench/parse-with-cursor', async (req: Request, res: Response) => {
  const doc = await prisma.document.findUnique({ where: { id: req.params.id } })
  if (!doc) throw new NotFoundError('文档')

  if (req.user!.role !== 'admin' && !req.user!.productLineIds.includes(doc.productLineId)) {
    throw new AppError('无权操作此文档', 403)
  }
  if (doc.preprocessStatus !== 'completed' || !doc.preprocessedMarkdown?.trim()) {
    throw new ValidationError('文档尚未完成预处理，无法执行文档解析')
  }

  const body = WorkbenchParseWithCursorSchema.safeParse(req.body)
  if (!body.success) throw new ValidationError(body.error.message)

  const firstDoc = await prisma.document.findFirst({
    where: { productLineId: doc.productLineId },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true },
  })
  const forcedDocType = firstDoc?.id === doc.id ? 'full' : 'partial'
  const forcedTypeText = `【文档类型约束】\n本次文档类型已由系统规则确定，必须输出 docType="${forcedDocType}"。`
  const selectedContent = body.data.inputs
    .map((input, index) => [
      `【输入产物 ${index + 1}：${input.label}】`,
      input.source ? `来源：${input.source}` : '',
      input.content,
    ].filter(Boolean).join('\n'))
    .join('\n\n---\n\n')
    .slice(0, WORKBENCH_PARSE_MAX_CHARS)
  const systemPrompt = await getPromptTemplateContent('document.parse.system')
  const prompt = [
    systemPrompt,
    '',
    forcedTypeText,
    '',
    '请解析以下文档内容：',
    '',
    selectedContent,
  ].join('\n')

  void saveLlmPromptDebugLog({
    actorUserId: req.user!.userId,
    actorUsername: await getActorUsername(req.user!.userId),
    source: 'iteration-workbench-cursor',
    trigger: '文档解析-Cursor SDK 单次调用',
    productLineId: doc.productLineId,
    documentId: doc.id,
    model: process.env.CURSOR_SDK_MODEL || 'cursor-sdk',
    temperature: null,
    systemPrompt,
    userContent: [
      forcedTypeText,
      '',
      '请解析以下文档内容：',
      '',
      selectedContent,
    ].join('\n'),
  })

  const output = await runCursorSdkOneShotWithPrompt({ prompt })
  const parsed = parseWorkbenchParseJson(output.result || '')
  const comparableResult = buildWorkbenchParseTaskResult('cursor', parsed, {
    runId: output.runId,
    durationMs: output.durationMs,
    inputCount: body.data.inputs.length,
    forcedDocType,
  })
  const task = await saveWorkbenchParseTask(doc.id, comparableResult)

  res.json({
    success: true,
    data: {
      status: output.status,
      result: JSON.stringify(comparableResult, null, 2),
      rawResult: output.result || '',
      parsed: comparableResult,
      rawPrompt: output.rawPrompt,
      model: output.model,
      runId: output.runId,
      durationMs: output.durationMs,
      inputCount: body.data.inputs.length,
      forcedDocType,
      task: {
        id: task.id,
        type: task.type,
        status: task.status,
        result: task.result,
      },
    },
  })
})

router.post('/:id/workbench/parse-with-kimi', async (req: Request, res: Response) => {
  const doc = await prisma.document.findUnique({ where: { id: req.params.id } })
  if (!doc) throw new NotFoundError('文档')

  if (req.user!.role !== 'admin' && !req.user!.productLineIds.includes(doc.productLineId)) {
    throw new AppError('无权操作此文档', 403)
  }
  if (doc.preprocessStatus !== 'completed' || !doc.preprocessedMarkdown?.trim()) {
    throw new ValidationError('文档尚未完成预处理，无法执行文档解析')
  }

  const body = WorkbenchParseWithKimiSchema.safeParse(req.body)
  if (!body.success) throw new ValidationError(body.error.message)

  const firstDoc = await prisma.document.findFirst({
    where: { productLineId: doc.productLineId },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true },
  })
  const forcedDocType = firstDoc?.id === doc.id ? 'full' : 'partial'
  const selectedContent = body.data.inputs
    .map((input, index) => [
      `【输入产物 ${index + 1}：${input.label}】`,
      input.source ? `来源：${input.source}` : '',
      input.content,
    ].filter(Boolean).join('\n'))
    .join('\n\n---\n\n')
    .slice(0, WORKBENCH_PARSE_MAX_CHARS)

  const parsed = await parseDocumentContent(selectedContent, forcedDocType)
  const comparableResult = buildWorkbenchParseTaskResult('kimi', {
    docType: parsed.docType,
    summary: parsed.summary,
    coveredFeatures: parsed.coveredFeatures,
    sections: parsed.sections,
  }, {
    inputCount: body.data.inputs.length,
    forcedDocType,
  })
  const task = await saveWorkbenchParseTask(doc.id, comparableResult)

  res.json({
    success: true,
    data: {
      status: 'finished',
      result: JSON.stringify(comparableResult, null, 2),
      parsed: comparableResult,
      inputCount: body.data.inputs.length,
      forcedDocType,
      task: {
        id: task.id,
        type: task.type,
        status: task.status,
        result: task.result,
      },
    },
  })
})

router.post('/:id/workbench/compare-with-cursor', async (req: Request, res: Response) => {
  const doc = await prisma.document.findUnique({
    where: { id: req.params.id },
    include: { productLine: true },
  })
  if (!doc) throw new NotFoundError('文档')

  if (req.user!.role !== 'admin' && !req.user!.productLineIds.includes(doc.productLineId)) {
    throw new AppError('无权操作此文档', 403)
  }

  const body = WorkbenchCompareWithCursorSchema.safeParse(req.body)
  if (!body.success) throw new ValidationError(body.error.message)

  const selectedContent = buildSelectedContent(body.data.inputs)
  const parseResult = buildWorkbenchCompareParseResult(body.data.inputs, selectedContent)
  const compareResult = await compareDocumentsWithCursor({
    baselineContent: doc.productLine.currentMergedContent || '',
    targetContent: selectedContent,
    parseResult,
    session: await buildWorkbenchDebugSession(req, doc, 'iteration-workbench-cursor'),
  })
  const comparableResult = buildWorkbenchCompareTaskResult('cursor', compareResult, {
    inputCount: body.data.inputs.length,
  })
  const task = await saveWorkbenchCompareTask(doc.id, comparableResult)

  res.json({
    success: true,
    data: {
      status: 'finished',
      result: JSON.stringify(comparableResult, null, 2),
      parsed: comparableResult,
      inputCount: body.data.inputs.length,
      task: {
        id: task.id,
        type: task.type,
        status: task.status,
        result: task.result,
      },
    },
  })
})

router.post('/:id/workbench/compare-with-kimi', async (req: Request, res: Response) => {
  const doc = await prisma.document.findUnique({
    where: { id: req.params.id },
    include: { productLine: true },
  })
  if (!doc) throw new NotFoundError('文档')

  if (req.user!.role !== 'admin' && !req.user!.productLineIds.includes(doc.productLineId)) {
    throw new AppError('无权操作此文档', 403)
  }

  const body = WorkbenchCompareWithKimiSchema.safeParse(req.body)
  if (!body.success) throw new ValidationError(body.error.message)

  const selectedContent = buildSelectedContent(body.data.inputs)
  const parseResult = buildWorkbenchCompareParseResult(body.data.inputs, selectedContent)
  const compareResult = await compareDocuments({
    baselineContent: doc.productLine.currentMergedContent || '',
    targetContent: selectedContent,
    parseResult,
    session: await buildWorkbenchDebugSession(req, doc, 'iteration-workbench-kimi'),
  })
  const comparableResult = buildWorkbenchCompareTaskResult('kimi', compareResult, {
    inputCount: body.data.inputs.length,
  })
  const task = await saveWorkbenchCompareTask(doc.id, comparableResult)

  res.json({
    success: true,
    data: {
      status: 'finished',
      result: JSON.stringify(comparableResult, null, 2),
      parsed: comparableResult,
      inputCount: body.data.inputs.length,
      task: {
        id: task.id,
        type: task.type,
        status: task.status,
        result: task.result,
      },
    },
  })
})

router.post('/:id/workbench/extract-candidates-with-cursor', async (req: Request, res: Response) => {
  const doc = await prisma.document.findUnique({ where: { id: req.params.id } })
  if (!doc) throw new NotFoundError('文档')

  if (req.user!.role !== 'admin' && !req.user!.productLineIds.includes(doc.productLineId)) {
    throw new AppError('无权操作此文档', 403)
  }

  const body = WorkbenchExtractWithCursorSchema.safeParse(req.body)
  if (!body.success) throw new ValidationError(body.error.message)

  const selectedContent = buildSelectedContent(body.data.inputs)
  const coveredFeatures = buildWorkbenchCoveredFeatures(body.data.inputs)
  const featureTreeSummary = await getFeatureTreeSummary(doc.productLineId)
  const systemPrompt = await getPromptTemplateContent('feature.extract.candidate.system')
  const context = buildFeatureExtractionContext(selectedContent, featureTreeSummary, coveredFeatures)
  const candidates: NormalizedFeatureCandidate[] = []
  const rawResults: string[] = []

  for (let i = 0; i < context.chunks.length; i++) {
    const chunk = context.chunks[i]
    const userContent = buildFeatureCandidateUserContent({
      chunk,
      chunkIndex: i + 1,
      chunkCount: context.chunks.length,
      coveredText: context.coveredText,
      structureText: context.structureText,
      featureTreeText: context.featureTreeText,
      maxCandidatesPerChunk: context.maxCandidatesPerChunk,
    })
    const prompt = [
      systemPrompt,
      '',
      '重要输出约束：只输出一个合法 JSON 对象，不要输出 markdown 代码块，不要输出解释性文字。',
      'JSON 顶层字段必须为 candidates。',
      '',
      userContent,
    ].join('\n')

    void saveLlmPromptDebugLog({
      actorUserId: req.user!.userId,
      actorUsername: await getActorUsername(req.user!.userId),
      source: 'iteration-workbench-cursor',
      trigger: context.chunks.length > 1 ? `功能提取4a-Cursor SDK 候选提取-分块${i + 1}` : '功能提取4a-Cursor SDK 候选提取',
      productLineId: doc.productLineId,
      documentId: doc.id,
      model: process.env.CURSOR_SDK_MODEL || 'cursor-sdk',
      temperature: null,
      systemPrompt,
      userContent,
    })

    const output = await runCursorSdkOneShotWithPrompt({ prompt })
    rawResults.push(output.result || '')
    const parsed = parseWorkbenchFeatureCandidatesJson(output.result || '')
    candidates.push(...toFeatureCandidates(parsed.candidates, i + 1, context.maxCandidatesPerChunk))
  }

  const comparableResult = buildWorkbenchCandidateTaskResult('cursor', candidates, {
    chunkCount: context.chunks.length,
    inputCount: body.data.inputs.length,
    coveredFeatures,
  })
  const task = await saveWorkbenchCandidateTask(doc.id, comparableResult)

  res.json({
    success: true,
    data: {
      status: 'finished',
      result: JSON.stringify(comparableResult, null, 2),
      rawResult: rawResults.join('\n\n---\n\n'),
      parsed: comparableResult,
      inputCount: body.data.inputs.length,
      task: {
        id: task.id,
        type: task.type,
        status: task.status,
        result: task.result,
      },
    },
  })
})

router.post('/:id/workbench/extract-candidates-with-kimi', async (req: Request, res: Response) => {
  const doc = await prisma.document.findUnique({ where: { id: req.params.id } })
  if (!doc) throw new NotFoundError('文档')

  if (req.user!.role !== 'admin' && !req.user!.productLineIds.includes(doc.productLineId)) {
    throw new AppError('无权操作此文档', 403)
  }

  const body = WorkbenchExtractWithKimiSchema.safeParse(req.body)
  if (!body.success) throw new ValidationError(body.error.message)

  const selectedContent = buildSelectedContent(body.data.inputs)
  const coveredFeatures = buildWorkbenchCoveredFeatures(body.data.inputs)
  const featureTreeSummary = await getFeatureTreeSummary(doc.productLineId)
  const candidateResult = await extractFeatureCandidates(
    selectedContent,
    featureTreeSummary,
    coveredFeatures,
    await buildWorkbenchDebugSession(req, doc, 'iteration-workbench-kimi'),
  )
  const comparableResult = buildWorkbenchCandidateTaskResult('kimi', candidateResult.candidates, {
    chunkCount: candidateResult.chunkCount,
    inputCount: body.data.inputs.length,
    coveredFeatures,
  })
  const task = await saveWorkbenchCandidateTask(doc.id, comparableResult)

  res.json({
    success: true,
    data: {
      status: 'finished',
      result: JSON.stringify(comparableResult, null, 2),
      parsed: comparableResult,
      inputCount: body.data.inputs.length,
      task: {
        id: task.id,
        type: task.type,
        status: task.status,
        result: task.result,
      },
    },
  })
})

router.post('/:id/workbench/merge-candidates-with-cursor', async (req: Request, res: Response) => {
  const doc = await prisma.document.findUnique({ where: { id: req.params.id } })
  if (!doc) throw new NotFoundError('文档')

  if (req.user!.role !== 'admin' && !req.user!.productLineIds.includes(doc.productLineId)) {
    throw new AppError('无权操作此文档', 403)
  }

  const body = WorkbenchExtractWithCursorSchema.safeParse(req.body)
  if (!body.success) throw new ValidationError(body.error.message)

  const candidates = buildWorkbenchCandidateInput(body.data.inputs)
  if (candidates.length === 0) {
    throw new ValidationError('请先选择 4a 候选提取结果作为输入')
  }

  const selectedContent = buildSelectedContent(body.data.inputs)
  const coveredFeatures = buildWorkbenchCoveredFeatures(body.data.inputs)
  const featureTreeSummary = await getFeatureTreeSummary(doc.productLineId)
  const systemPrompt = await getPromptTemplateContent('feature.extract.merge.system')
  const context = buildFeatureExtractionContext(selectedContent, featureTreeSummary, coveredFeatures)
  const { mergeContent, mergeCandidates, compactCandidateJson } = buildFeatureMergeUserContent({
    candidates,
    coveredText: context.coveredText,
    featureTreeText: context.featureTreeText,
    structureText: context.structureText,
    maxMergeCandidates: context.maxMergeCandidates,
  })
  const prompt = [
    systemPrompt,
    '',
    '重要输出约束：只输出一个合法 JSON 对象，不要输出 markdown 代码块，不要输出解释性文字。',
    'JSON 顶层字段必须为 changes。',
    '',
    mergeContent,
  ].join('\n')

  void saveLlmPromptDebugLog({
    actorUserId: req.user!.userId,
    actorUsername: await getActorUsername(req.user!.userId),
    source: 'iteration-workbench-cursor',
    trigger: '功能提取4b-Cursor SDK 全局归并',
    productLineId: doc.productLineId,
    documentId: doc.id,
    model: process.env.CURSOR_SDK_MODEL || 'cursor-sdk',
    temperature: null,
    systemPrompt,
    userContent: mergeContent,
  })

  const output = await runCursorSdkOneShotWithPrompt({ prompt })
  const parsed = parseWorkbenchExtractJson(output.result || '')
  const comparableResult = buildWorkbenchExtractTaskResult('cursor', parsed, {
    phase: 'merge',
    runId: output.runId,
    durationMs: output.durationMs,
    inputCount: body.data.inputs.length,
    coveredFeatures,
    candidateCount: candidates.length,
    usedCandidateCount: mergeCandidates.length,
    candidateChars: compactCandidateJson.length,
  })
  const task = await saveWorkbenchExtractTask(doc.id, comparableResult)
  const commitPreview = await buildFeatureExtractionCommitPreview({
    productLineId: doc.productLineId,
    changes: parsed.changes,
  })

  res.json({
    success: true,
    data: {
      status: output.status,
      result: JSON.stringify(comparableResult, null, 2),
      rawResult: output.result || '',
      parsed: comparableResult,
      inputCount: body.data.inputs.length,
      committed: false,
      commitPreview,
      task: {
        id: task.id,
        type: task.type,
        status: task.status,
        result: task.result,
      },
    },
  })
})

router.post('/:id/workbench/merge-candidates-with-kimi', async (req: Request, res: Response) => {
  const doc = await prisma.document.findUnique({ where: { id: req.params.id } })
  if (!doc) throw new NotFoundError('文档')

  if (req.user!.role !== 'admin' && !req.user!.productLineIds.includes(doc.productLineId)) {
    throw new AppError('无权操作此文档', 403)
  }

  const body = WorkbenchExtractWithKimiSchema.safeParse(req.body)
  if (!body.success) throw new ValidationError(body.error.message)

  const candidates = buildWorkbenchCandidateInput(body.data.inputs)
  if (candidates.length === 0) {
    throw new ValidationError('请先选择 4a 候选提取结果作为输入')
  }

  const selectedContent = buildSelectedContent(body.data.inputs)
  const coveredFeatures = buildWorkbenchCoveredFeatures(body.data.inputs)
  const featureTreeSummary = await getFeatureTreeSummary(doc.productLineId)
  const extractResult = await mergeFeatureCandidates(
    candidates,
    selectedContent,
    featureTreeSummary,
    coveredFeatures,
    await buildWorkbenchDebugSession(req, doc, 'iteration-workbench-kimi'),
  )
  const comparableResult = buildWorkbenchExtractTaskResult('kimi', extractResult, {
    phase: 'merge',
    inputCount: body.data.inputs.length,
    coveredFeatures,
    candidateCount: candidates.length,
  })
  const task = await saveWorkbenchExtractTask(doc.id, comparableResult)
  const commitPreview = await buildFeatureExtractionCommitPreview({
    productLineId: doc.productLineId,
    changes: extractResult.changes,
  })

  res.json({
    success: true,
    data: {
      status: 'finished',
      result: JSON.stringify(comparableResult, null, 2),
      parsed: comparableResult,
      inputCount: body.data.inputs.length,
      committed: false,
      commitPreview,
      task: {
        id: task.id,
        type: task.type,
        status: task.status,
        result: task.result,
      },
    },
  })
})

router.post('/:id/workbench/extract-with-cursor', async (req: Request, res: Response) => {
  throw new ValidationError('工作台功能提取已拆分为 4a 候选提取与 4b 全局归并，请分别调用对应接口')
})

router.post('/:id/workbench/commit-extract', async (req: Request, res: Response) => {
  const doc = await prisma.document.findUnique({ where: { id: req.params.id } })
  if (!doc) throw new NotFoundError('文档')

  if (req.user!.role !== 'admin' && !req.user!.productLineIds.includes(doc.productLineId)) {
    throw new AppError('无权操作此文档', 403)
  }

  const body = WorkbenchCommitExtractSchema.safeParse(req.body)
  if (!body.success) throw new ValidationError(body.error.message)

  const task = await prisma.aiTask.findFirst({
    where: {
      id: body.data.taskId,
      docId: doc.id,
      type: AiTaskType.extract,
      status: AiTaskStatus.success,
    },
  })
  if (!task?.result) {
    throw new ValidationError('未找到可写入的 4b 全局归并结果')
  }

  const parsed = tryParseInputJson(task.result)
  const result = WorkbenchExtractResultSchema.safeParse(parsed)
  if (!result.success) {
    throw new ValidationError('所选任务不是可写入的功能提取结果')
  }

  const selectedContent = buildSelectedContent(body.data.inputs)
  await finalizeFeatureExtractionAndPersistKnowledge({
    docId: doc.id,
    productLineId: doc.productLineId,
    sourceContent: selectedContent,
    changes: result.data.changes,
    targetSelections: body.data.targetSelections || [],
    sourceTaskId: task.id,
    commitSource: 'workbench_extract_commit',
  })
  const commitPreview = await buildFeatureExtractionCommitPreview({
    productLineId: doc.productLineId,
    changes: result.data.changes,
  })

  res.json({
    success: true,
    data: {
      committed: true,
      commitPreview,
      task: {
        id: task.id,
        type: task.type,
        status: task.status,
        result: task.result,
      },
    },
    message: '功能提取结果已写入功能库与知识快照',
  })
})

router.post('/:id/workbench/extract-with-kimi', async (req: Request, res: Response) => {
  const doc = await prisma.document.findUnique({ where: { id: req.params.id } })
  if (!doc) throw new NotFoundError('文档')

  if (req.user!.role !== 'admin' && !req.user!.productLineIds.includes(doc.productLineId)) {
    throw new AppError('无权操作此文档', 403)
  }

  const body = WorkbenchExtractWithKimiSchema.safeParse(req.body)
  if (!body.success) throw new ValidationError(body.error.message)

  const selectedContent = buildSelectedContent(body.data.inputs)
  const coveredFeatures = buildWorkbenchCoveredFeatures(body.data.inputs)
  const featureTreeSummary = await getFeatureTreeSummary(doc.productLineId)
  const extractResult = await extractFeatureChanges(
    selectedContent,
    featureTreeSummary,
    coveredFeatures,
    await buildWorkbenchDebugSession(req, doc, 'iteration-workbench-kimi'),
  )
  const comparableResult = buildWorkbenchExtractTaskResult('kimi', extractResult, {
    inputCount: body.data.inputs.length,
    coveredFeatures,
  })
  const task = await saveWorkbenchExtractTask(doc.id, comparableResult)
  const commitPreview = await buildFeatureExtractionCommitPreview({
    productLineId: doc.productLineId,
    changes: extractResult.changes,
  })

  res.json({
    success: true,
    data: {
      status: 'finished',
      result: JSON.stringify(comparableResult, null, 2),
      parsed: comparableResult,
      inputCount: body.data.inputs.length,
      committed: false,
      commitPreview,
      task: {
        id: task.id,
        type: task.type,
        status: task.status,
        result: task.result,
      },
    },
  })
})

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
    let fileName = doc.fileName
    let fileSize = doc.fileSize
    let shouldPreprocess = false
    let rawMarkdown: string | null = null

    // If new file is uploaded
    if (req.file) {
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
      rawMarkdown = fileType === 'md' ? readMarkdownFromFile(req.file.path) : null
      fs.unlinkSync(req.file.path)
      shouldPreprocess = !rawMarkdown
    }

    if (!req.file && fileType === 'md' && doc.preprocessStatus !== 'completed') {
      rawMarkdown = readMarkdownFromFile(getLocalPathFromFileUrl(fileUrl))
    }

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
        fileId: req.file ? null : doc.fileId,
        status: rawMarkdown ? DocumentStatus.waiting_ai : shouldPreprocess ? DocumentStatus.preprocessing : doc.status,
        preprocessStatus: rawMarkdown ? 'completed' : shouldPreprocess ? 'processing' : doc.preprocessStatus,
        preprocessError: rawMarkdown || shouldPreprocess ? null : doc.preprocessError,
        preprocessedMarkdown: rawMarkdown ?? (shouldPreprocess ? null : doc.preprocessedMarkdown),
        parsedContent: rawMarkdown ?? (shouldPreprocess ? null : doc.parsedContent),
        errorMessage: null,
        retryCount: { increment: 1 },
      },
    })

    if (shouldPreprocess) {
      await runPreprocessInBackground(doc.id, fileUrl, fileType)
    }

    res.json({ success: true, message: shouldPreprocess ? '文档已更新并重新开始预处理' : '文档信息已更新' })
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
        status: { in: [DocumentStatus.waiting, DocumentStatus.preprocessing, DocumentStatus.waiting_ai, DocumentStatus.processing, DocumentStatus.graph_processing, DocumentStatus.conflict] }
      }
    })
    if (previousPendingDocs) {
      throw new AppError('存在排在前面的未完成文档，请先处理完之前的文档再重试此文档。', 400)
    }

    let fileType = doc.fileType as 'docx' | 'pdf' | 'md' | 'html'
    let fileUrl = doc.fileUrl
    let fileName = doc.fileName
    let fileSize = doc.fileSize
    let shouldPreprocess = false
    let rawMarkdown: string | null = null

    if (req.file) {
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
      rawMarkdown = fileType === 'md' ? readMarkdownFromFile(req.file.path) : null
      fs.unlinkSync(req.file.path)
      shouldPreprocess = !rawMarkdown
    }

    if (!req.file && fileType === 'md' && doc.preprocessStatus !== 'completed') {
      rawMarkdown = readMarkdownFromFile(getLocalPathFromFileUrl(fileUrl))
    }

    if (rawMarkdown) {
      await prisma.document.update({
        where: { id: doc.id },
        data: {
          status: DocumentStatus.waiting_ai,
          preprocessStatus: 'completed',
          preprocessError: null,
          preprocessedMarkdown: rawMarkdown,
          parsedContent: rawMarkdown,
          errorMessage: null,
          retryCount: { increment: 1 },
          fileName,
          fileSize,
          fileUrl,
          fileId: null,
          fileType,
        },
      })
    } else if (shouldPreprocess || doc.preprocessStatus !== 'completed') {
      await prisma.document.update({
        where: { id: doc.id },
        data: {
          status: DocumentStatus.preprocessing,
          preprocessStatus: 'processing',
          preprocessError: null,
          preprocessedMarkdown: shouldPreprocess ? null : doc.preprocessedMarkdown,
          parsedContent: shouldPreprocess ? null : doc.parsedContent,
          errorMessage: null,
          retryCount: { increment: 1 },
          fileName,
          fileSize,
          fileUrl,
          fileId: shouldPreprocess ? null : doc.fileId,
          fileType,
        },
      })
      await runPreprocessInBackground(doc.id, fileUrl, fileType)
    } else {
      await prisma.document.update({
        where: { id: doc.id },
        data: { status: DocumentStatus.waiting, errorMessage: null, retryCount: { increment: 1 } },
      })
      await enqueueDocumentJob({
        docId: doc.id,
        productLineId: doc.productLineId,
        fileId: doc.fileId,
        fileType,
      })
    }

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
 *   - parse：从已保存的预处理 Markdown 或原文件上下文从头执行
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
      status: { in: [DocumentStatus.waiting, DocumentStatus.preprocessing, DocumentStatus.waiting_ai, DocumentStatus.processing, DocumentStatus.graph_processing, DocumentStatus.conflict] }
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
        // 将文件重新入队，处理器会优先使用预处理 Markdown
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
