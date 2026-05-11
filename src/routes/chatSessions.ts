import { Router, Request, Response } from 'express'
import { z } from 'zod'
import { authenticate } from '../middleware/auth'
import { AppError, ValidationError } from '../utils/errors'
import { appendMessage, createSession, getSessionWithRecentMessages, maybeCompact } from '../services/sessionEngine.service'

const router = Router()
router.use(authenticate as any)

const CreateSessionSchema = z.object({
  productLineId: z.string().uuid().optional(),
  title: z.string().max(200).optional(),
})

router.post('/', async (req: Request, res: Response) => {
  const body = CreateSessionSchema.safeParse(req.body)
  if (!body.success) throw new ValidationError(body.error.message)

  const session = await createSession({
    userId: req.user!.userId,
    productLineId: body.data.productLineId ?? null,
    title: body.data.title ?? null,
  })
  res.status(201).json({ success: true, data: session })
})

router.get('/:id', async (req: Request, res: Response) => {
  const id = req.params.id
  const { session, messages } = await getSessionWithRecentMessages({ sessionId: id, limit: 200 })
  if (session.userId !== req.user!.userId) throw new AppError('无权访问该会话', 403)
  res.json({ success: true, data: { session, messages } })
})

const AppendMessageSchema = z.object({
  role: z.enum(['user', 'assistant', 'tool', 'system']).default('user'),
  content: z.string().min(1).max(200_000),
  // 可选：调试时手动触发 compaction
  forceCompact: z.boolean().optional(),
})

router.post('/:id/messages', async (req: Request, res: Response) => {
  const id = req.params.id
  const body = AppendMessageSchema.safeParse(req.body)
  if (!body.success) throw new ValidationError(body.error.message)

  const { session } = await getSessionWithRecentMessages({ sessionId: id, limit: 1 })
  if (session.userId !== req.user!.userId) throw new AppError('无权访问该会话', 403)

  await appendMessage({
    sessionId: id,
    role: body.data.role,
    content: body.data.content,
  })

  if (body.data.forceCompact) {
    await maybeCompact(id)
  }

  const updated = await getSessionWithRecentMessages({ sessionId: id, limit: 200 })
  res.json({ success: true, data: updated })
})

export default router

