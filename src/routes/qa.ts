import { Router, Request, Response } from 'express'
import { z } from 'zod'
import { authenticate } from '../middleware/auth'
import { AppError, ValidationError } from '../utils/errors'
import { searchKnowledge } from '../services/knowledge.service'
import { answerQuestionByKnowledge } from '../services/kimi.service'

const router = Router()
router.use(authenticate as any)

const AskSchema = z.object({
  productLineId: z.string().uuid(),
  question: z.string().min(2).max(2000),
})

router.post('/ask', async (req: Request, res: Response) => {
  const body = AskSchema.safeParse(req.body)
  if (!body.success) throw new ValidationError(body.error.message)

  const { productLineId, question } = body.data
  if (req.user!.role !== 'admin' && !req.user!.productLineIds.includes(productLineId)) {
    throw new AppError('无权访问此产品线', 403)
  }

  const retrieval = await searchKnowledge({ productLineId, question })
  const chunks = retrieval.matchedChunks.map((x: any) => ({
    id: x.state.chunk.id,
    logicalChunkKey: x.state.logicalChunkKey,
    title: x.state.chunk.title,
    content: x.state.chunk.content.slice(0, 4000),
  }))
  const facts = retrieval.facts.map((f: any) => ({
    id: f.id,
    subject: f.subject,
    predicate: f.predicate,
    object: f.object.slice(0, 1000),
  }))

  if (chunks.length === 0 && facts.length === 0) {
    res.json({
      success: true,
      data: {
        answer: '当前知识库中未检索到足够证据，请补充文档或调整提问关键词。',
        citations: [],
        degraded: true,
      },
    })
    return
  }

  const qa = await answerQuestionByKnowledge({
    question,
    chunks,
    facts,
  })

  res.json({
    success: true,
    data: {
      answer: qa.answer,
      citations: qa.citations,
      degraded: false,
    },
  })
})

export default router
