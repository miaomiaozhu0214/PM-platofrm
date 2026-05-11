import { Router, Request, Response } from 'express'
import { z } from 'zod'
import { authenticate, requireAdmin } from '../middleware/auth'
import { ValidationError } from '../utils/errors'
import {
  closeCursorSdkSession,
  createCursorSdkSession,
  getCursorSdkTestStatus,
  listCursorSdkSessions,
  resumeCursorSdkSession,
  runCursorSdkOneShot,
  sendCursorSdkSessionMessage,
} from '../services/cursorSdkTest.service'

const router = Router()
router.use(authenticate as any)
router.use(requireAdmin as any)

const MaterialSchema = z.object({
  title: z.string().max(200).optional(),
  content: z.string().min(1, '素材内容不能为空').max(100_000, '单个素材最多 100000 字符'),
})

const CommonRunOptionsSchema = z.object({
  materials: z.array(MaterialSchema).max(20, '最多传入 20 个素材').optional(),
  model: z.string().min(1).max(100).optional(),
  cwd: z.string().min(1).max(500).optional(),
  includeConversation: z.boolean().optional(),
})

const OneShotSchema = CommonRunOptionsSchema.extend({
  prompt: z.string().min(1, '提示词不能为空').max(100_000, '提示词最多 100000 字符'),
})

const CreateSessionSchema = CommonRunOptionsSchema.extend({
  initialPrompt: z.string().min(1).max(100_000).optional(),
})

const ResumeSessionSchema = z.object({
  agentId: z.string().min(1, 'Cursor agentId 不能为空').max(200),
  model: z.string().min(1).max(100).optional(),
})

const SendMessageSchema = z.object({
  message: z.string().min(1, '消息不能为空').max(100_000, '消息最多 100000 字符'),
  materials: z.array(MaterialSchema).max(20, '最多传入 20 个素材').optional(),
  model: z.string().min(1).max(100).optional(),
  includeConversation: z.boolean().optional(),
})

router.get('/status', (_req: Request, res: Response) => {
  res.json({ success: true, data: getCursorSdkTestStatus() })
})

router.post('/one-shot', async (req: Request, res: Response) => {
  const body = OneShotSchema.safeParse(req.body)
  if (!body.success) throw new ValidationError(body.error.message)

  const result = await runCursorSdkOneShot(body.data)
  res.json({ success: true, data: result })
})

router.get('/sessions', (_req: Request, res: Response) => {
  res.json({ success: true, data: { items: listCursorSdkSessions() } })
})

router.post('/sessions', async (req: Request, res: Response) => {
  const body = CreateSessionSchema.safeParse(req.body)
  if (!body.success) throw new ValidationError(body.error.message)

  const session = await createCursorSdkSession(body.data)
  res.json({ success: true, data: session })
})

router.post('/sessions/resume', async (req: Request, res: Response) => {
  const body = ResumeSessionSchema.safeParse(req.body)
  if (!body.success) throw new ValidationError(body.error.message)

  const session = await resumeCursorSdkSession(body.data)
  res.json({ success: true, data: session })
})

router.post('/sessions/:sessionId/messages', async (req: Request, res: Response) => {
  const body = SendMessageSchema.safeParse(req.body)
  if (!body.success) throw new ValidationError(body.error.message)

  const result = await sendCursorSdkSessionMessage({
    sessionId: req.params.sessionId,
    ...body.data,
  })
  res.json({ success: true, data: result })
})

router.delete('/sessions/:sessionId', (req: Request, res: Response) => {
  const session = closeCursorSdkSession(req.params.sessionId)
  res.json({ success: true, data: session })
})

export default router
