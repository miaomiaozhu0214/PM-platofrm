import { Router, Request, Response } from 'express'
import { z } from 'zod'
import { prisma } from '../utils/prisma'
import { authenticate, requireAdmin } from '../middleware/auth'
import { NotFoundError, ValidationError } from '../utils/errors'
import { isLlmPromptDebugLogEnabled } from '../services/llmPromptDebugLog.service'

const router = Router()
router.use(authenticate as any)
router.use(requireAdmin as any)

router.get('/status', (_req: Request, res: Response) => {
  res.json({
    success: true,
    data: {
      enabled: isLlmPromptDebugLogEnabled(),
      hint: '设置环境变量 LLM_PROMPT_DEBUG_LOG=1（或 true）后，才会在每次大模型请求前写入完整 system + user 文本。',
    },
  })
})

const ListQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
  trigger: z.string().max(200).optional(),
  source: z.string().max(120).optional(),
})

router.get('/', async (req: Request, res: Response) => {
  const q = ListQuery.safeParse(req.query)
  if (!q.success) throw new ValidationError(q.error.message)

  const { page, pageSize, trigger, source } = q.data
  const where: Record<string, unknown> = {}
  if (trigger?.trim()) {
    where.trigger = { contains: trigger.trim(), mode: 'insensitive' as const }
  }
  if (source?.trim()) {
    where.source = { contains: source.trim(), mode: 'insensitive' as const }
  }

  const [total, items] = await Promise.all([
    prisma.llmPromptDebugLog.count({ where }),
    prisma.llmPromptDebugLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        actorUserId: true,
        actorUsername: true,
        source: true,
        trigger: true,
        productLineId: true,
        documentId: true,
        chatSessionId: true,
        model: true,
        temperature: true,
        requestCharCount: true,
        createdAt: true,
      },
    }),
  ])

  res.json({
    success: true,
    data: { items, total, page, pageSize },
  })
})

router.get('/:id', async (req: Request, res: Response) => {
  const id = req.params.id
  if (!id || id === 'status') throw new ValidationError('无效的记录 ID')

  const row = await prisma.llmPromptDebugLog.findUnique({ where: { id } })
  if (!row) throw new NotFoundError('调试日志')

  res.json({ success: true, data: row })
})

export default router
