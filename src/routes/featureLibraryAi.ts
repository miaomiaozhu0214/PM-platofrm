import { Router, Request, Response } from 'express'
import { z } from 'zod'
import { authenticate } from '../middleware/auth'
import { AppError, ValidationError } from '../utils/errors'
import { searchFeatureLibraryContext } from '../services/featureLibraryAi.service'
import { runCursorSdkOneShot } from '../services/cursorSdkTest.service'

const router = Router()
router.use(authenticate as any)

const SearchSchema = z.object({
  productLineId: z.string().uuid('请选择有效的产品线'),
  question: z.string().min(1, '问题不能为空').max(5000, '问题最多 5000 字符'),
  limit: z.coerce.number().int().min(1).max(20).optional(),
})

function assertProductLineAccess(req: Request, productLineId: string) {
  if (req.user!.role !== 'admin' && !req.user!.productLineIds.includes(productLineId)) {
    throw new AppError('无权访问此产品线', 403)
  }
}

function buildFeatureLibraryQuestionPrompt(question: string) {
  return [
    '你是产品功能库分析助手。请只基于“功能库上下文”回答用户问题。',
    '',
    '要求：',
    '1. 优先直接回答问题，不要编造上下文中不存在的信息。',
    '2. 如果证据不足，请明确说明“当前功能库证据不足”。',
    '3. 回答中尽量引用功能节点路径、内容分类（概述、规则说明、字段清单、接口等）。',
    '4. 如果涉及多个功能节点，请分点说明。',
    '',
    `用户问题：${question}`,
  ].join('\n')
}

router.post('/search', async (req: Request, res: Response) => {
  const body = SearchSchema.safeParse(req.body)
  if (!body.success) throw new ValidationError(body.error.message)

  assertProductLineAccess(req, body.data.productLineId)
  const result = await searchFeatureLibraryContext(body.data)
  res.json({ success: true, data: result })
})

router.post('/ask-with-cursor', async (req: Request, res: Response) => {
  const body = SearchSchema.safeParse(req.body)
  if (!body.success) throw new ValidationError(body.error.message)

  assertProductLineAccess(req, body.data.productLineId)
  const context = await searchFeatureLibraryContext(body.data)
  const answer = await runCursorSdkOneShot({
    prompt: buildFeatureLibraryQuestionPrompt(body.data.question),
    materials: context.materials,
  })

  res.json({
    success: true,
    data: {
      context,
      answer,
    },
  })
})

export default router
