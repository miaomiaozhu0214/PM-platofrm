import { prisma } from '../utils/prisma'

export type ChatRole = 'user' | 'assistant' | 'tool' | 'system'

export interface AppendMessageInput {
  sessionId: string
  role: ChatRole
  content: string
}

export interface SessionPolicy {
  // 超过该条数后触发压缩（只压缩最老的一段）
  maxRawMessages: number
  // 超过该字符数后触发压缩
  maxRawChars: number
  // 压缩时至少保留最近多少条原文消息
  keepLastMessages: number
  // 每次压缩最多处理多少条老消息（避免一次事务过大）
  compactBatchMessages: number
}

export const DEFAULT_POLICY: SessionPolicy = {
  maxRawMessages: 30,
  maxRawChars: 40_000,
  keepLastMessages: 12,
  compactBatchMessages: 40,
}

function normalizeSummaryText(input: string): string {
  return input.replace(/\s+/g, ' ').trim()
}

function naiveSummarize(messages: Array<{ role: string; content: string }>): string {
  // MVP：纯本地压缩（不依赖 LLM），保证“底层能力可跑通、可观测”。
  // 后续再替换为 LLM compaction（responses.compact / 自研总结 prompt）。
  const lines: string[] = []
  const userAsks = messages.filter((m) => m.role === 'user').slice(-8)
  const assistantAnswers = messages.filter((m) => m.role === 'assistant').slice(-8)
  if (userAsks.length > 0) {
    lines.push('用户近期诉求：')
    userAsks.forEach((m, i) => lines.push(`${i + 1}. ${normalizeSummaryText(m.content).slice(0, 200)}`))
  }
  if (assistantAnswers.length > 0) {
    lines.push('已给出的结论/决定：')
    assistantAnswers.forEach((m, i) => lines.push(`${i + 1}. ${normalizeSummaryText(m.content).slice(0, 220)}`))
  }
  return lines.join('\n')
}

async function recomputeCounters(sessionId: string) {
  const count = await prisma.chatMessage.count({ where: { sessionId, isCompacted: false } })
  // Prisma 不支持直接 SUM length(content)，因此用取回轻量字段再算（仅限未压缩消息，数量已被控制）
  const msgs = await prisma.chatMessage.findMany({
    where: { sessionId, isCompacted: false },
    select: { content: true },
    take: 2000,
    orderBy: { createdAt: 'asc' },
  })
  const chars = msgs.reduce((acc, m) => acc + (m.content?.length ?? 0), 0)
  await prisma.chatSession.update({
    where: { id: sessionId },
    data: { messageCount: count, charCount: chars },
  })
}

export async function createSession(params: { userId: string; productLineId?: string | null; title?: string | null }) {
  const created = await prisma.chatSession.create({
    data: {
      userId: params.userId,
      productLineId: params.productLineId ?? null,
      title: params.title ?? null,
    },
  })
  return created
}

export async function appendMessage(input: AppendMessageInput, policy: SessionPolicy = DEFAULT_POLICY) {
  if (!input.content || !input.content.trim()) {
    throw new Error('content 不能为空')
  }

  const session = await prisma.chatSession.findUnique({ where: { id: input.sessionId } })
  if (!session) {
    throw new Error('会话不存在')
  }

  await prisma.chatMessage.create({
    data: {
      sessionId: input.sessionId,
      role: input.role,
      content: input.content,
    },
  })

  // 先更新计数（粗略），压缩后会再精确重算
  await recomputeCounters(input.sessionId)

  await maybeCompact(input.sessionId, policy)
}

export async function getSessionWithRecentMessages(params: { sessionId: string; limit?: number }) {
  const limit = params.limit ?? 50
  const session = await prisma.chatSession.findUnique({ where: { id: params.sessionId } })
  if (!session) throw new Error('会话不存在')
  const messages = await prisma.chatMessage.findMany({
    where: { sessionId: params.sessionId },
    orderBy: { createdAt: 'asc' },
    take: Math.min(Math.max(limit, 1), 200),
  })
  return { session, messages }
}

export async function maybeCompact(sessionId: string, policy: SessionPolicy = DEFAULT_POLICY) {
  const session = await prisma.chatSession.findUnique({ where: { id: sessionId } })
  if (!session) return

  const needsCompact =
    (session.messageCount ?? 0) > policy.maxRawMessages ||
    (session.charCount ?? 0) > policy.maxRawChars

  if (!needsCompact) return

  const rawMessages = await prisma.chatMessage.findMany({
    where: { sessionId, isCompacted: false },
    orderBy: { createdAt: 'asc' },
    take: policy.compactBatchMessages,
  })

  if (rawMessages.length <= policy.keepLastMessages) return

  // 留下最后 keepLastMessages 条，压缩更早的
  const toCompact = rawMessages.slice(0, Math.max(rawMessages.length - policy.keepLastMessages, 0))
  if (toCompact.length === 0) return

  const compactedUntil = toCompact[toCompact.length - 1].createdAt
  const newSummaryChunk = naiveSummarize(toCompact.map((m) => ({ role: m.role, content: m.content })))

  await prisma.$transaction(async (tx) => {
    // 标记被压缩的消息
    await tx.chatMessage.updateMany({
      where: { id: { in: toCompact.map((m) => m.id) } },
      data: { isCompacted: true },
    })

    // 合并进 session.summary（长期摘要）
    const mergedSummary = [session.summary, newSummaryChunk].filter(Boolean).join('\n\n---\n\n')
    await tx.chatSession.update({
      where: { id: sessionId },
      data: {
        summary: mergedSummary,
        compactedUntil,
      },
    })
  })

  await recomputeCounters(sessionId)
}

