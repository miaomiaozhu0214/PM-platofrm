import { Router, Request, Response } from 'express'
import { z } from 'zod'
import { prisma } from '../utils/prisma'
import { authenticate } from '../middleware/auth'
import { AppError, ValidationError } from '../utils/errors'
import { searchKnowledge } from '../services/knowledge.service'
import { answerQuestionByKnowledge } from '../services/kimi.service'
import { appendMessage, createSession, getSessionWithRecentMessages } from '../services/sessionEngine.service'

const router = Router()
router.use(authenticate as any)

const AskSchema = z.object({
  productLineId: z.string().uuid(),
  question: z.string().min(2).max(2000),
  sessionId: z.string().uuid().optional(),
})

router.post('/ask', async (req: Request, res: Response) => {
  const body = AskSchema.safeParse(req.body)
  if (!body.success) throw new ValidationError(body.error.message)

  const { productLineId, question } = body.data
  if (req.user!.role !== 'admin' && !req.user!.productLineIds.includes(productLineId)) {
    throw new AppError('无权访问此产品线', 403)
  }

  // 绑定会话：若未传 sessionId，则自动新建（保证“会话/上下文底座”可直接落地到现有 LLM 节点）
  const sessionId =
    body.data.sessionId ??
    (
      await createSession({
        userId: req.user!.userId,
        productLineId,
        title: `Knowledge QA - ${new Date().toISOString().slice(0, 10)}`,
      })
    ).id

  const { session } = await getSessionWithRecentMessages({ sessionId, limit: 40 })
  if (session.userId !== req.user!.userId) throw new AppError('无权访问该会话', 403)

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

  await appendMessage({ sessionId, role: 'user', content: question })
  const { session: sessionAfterUser, messages: recent } = await getSessionWithRecentMessages({ sessionId, limit: 40 })

  const actor = await prisma.user.findUnique({
    where: { id: req.user!.userId },
    select: { username: true },
  })

  const qa = await answerQuestionByKnowledge({
    question,
    chunks,
    facts,
    sessionContext: {
      summary: sessionAfterUser.summary,
      recentMessages: recent
        .filter((m) => !m.isCompacted)
        .slice(-12)
        .map((m) => ({ role: m.role, content: m.content })),
    },
    llmSession: {
      sessionId,
      profile: 'chat',
      injectHistory: false,
      storeMode: 'full',
      maxStoredChars: 20_000,
      debugActorUserId: req.user!.userId,
      debugActorUsername: actor?.username ?? null,
      debugSource: 'qa',
      debugProductLineId: productLineId,
    },
  })

  await appendMessage({ sessionId, role: 'assistant', content: qa.answer })

  res.json({
    success: true,
    data: {
      answer: qa.answer,
      citations: qa.citations,
      degraded: false,
      sessionId,
    },
  })
})

export default router
