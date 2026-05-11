import { prisma } from '../utils/prisma'
import { appendMessage, getSessionWithRecentMessages } from './sessionEngine.service'

export type LlmProfile = 'job' | 'chat'
export type LlmStoreMode = 'preview' | 'full'

export interface LlmSessionOptions {
  sessionId?: string
  profile: LlmProfile
  // job 默认 preview；chat 默认 full（但仍会在内部做裁剪，防止大字段写爆）
  storeMode?: LlmStoreMode
  // 是否把会话上下文注入到 prompt
  injectHistory?: boolean
  maxRecentMessages?: number
  // 每条写入 ChatMessage 的最大字符（用于 preview）
  maxStoredChars?: number
  /** 调试日志：触发方用户（HTTP 请求）；后台任务可用 system */
  debugActorUserId?: string | null
  debugActorUsername?: string | null
  /** 业务来源，如 document-job、qa、generate-baseline、ai-task-retry */
  debugSource?: string | null
  debugProductLineId?: string | null
  debugDocumentId?: string | null
}

function clip(text: string, limit: number): string {
  if (!text) return ''
  if (text.length <= limit) return text
  return `${text.slice(0, Math.max(0, limit))}\n\n...(truncated, total=${text.length})`
}

export async function buildInjectedHistoryPrefix(opts: LlmSessionOptions): Promise<string> {
  if (!opts.sessionId) return ''
  if (!opts.injectHistory) return ''

  const maxRecent = Math.min(Math.max(opts.maxRecentMessages ?? 12, 1), 40)
  const { session, messages } = await getSessionWithRecentMessages({ sessionId: opts.sessionId, limit: 200 })
  const recent = messages.filter((m) => !m.isCompacted).slice(-maxRecent)

  const parts: string[] = []
  if (session.summary) {
    parts.push(`【会话长期摘要】\n${clip(session.summary, 8_000)}`)
  }
  if (recent.length > 0) {
    parts.push(
      `【最近对话】\n${recent
        .map((m) => `${m.role}: ${clip(String(m.content || ''), 800)}`)
        .join('\n')}`,
    )
  }
  if (parts.length === 0) return ''
  return `${parts.join('\n\n')}\n\n---分隔线---\n\n`
}

export async function auditLlmCall(params: {
  opts: LlmSessionOptions
  taskName: string
  model: string
  systemPrompt: string
  userContent: string
  assistantContent: string
  diagnosticMeta?: Record<string, unknown>
}) {
  const { opts } = params
  if (!opts.sessionId) return

  // 只要提供 sessionId，就记录一份审计（job/chat 通用）
  const storeMode: LlmStoreMode =
    opts.storeMode ?? (opts.profile === 'job' ? 'preview' : 'full')
  const maxStored = Math.min(Math.max(opts.maxStoredChars ?? (storeMode === 'preview' ? 2500 : 20_000), 500), 50_000)

  const sys = clip(params.systemPrompt, maxStored)
  const usr = clip(params.userContent, maxStored)
  const asst = clip(params.assistantContent, maxStored)
  const meta = params.diagnosticMeta ? clip(JSON.stringify(params.diagnosticMeta), Math.min(maxStored, 8000)) : ''

  // 用 tool 角色写一条“调用记录”，便于检索（不把 systemPrompt 混进聊天语义）
  const toolMsg = [
    `LLM_CALL ${params.taskName}`,
    `model=${params.model}`,
    meta ? `meta=${meta}` : '',
    `systemPrompt:\n${sys}`,
    `userContent:\n${usr}`,
    `assistantContent:\n${asst}`,
  ]
    .filter(Boolean)
    .join('\n\n')

  // 避免把超长内容写爆 DB
  await appendMessage({
    sessionId: opts.sessionId,
    role: 'tool',
    content: clip(toolMsg, Math.min(maxStored * 3, 60_000)),
  })

  // 更新会话更新时间（补一层“被使用过”的信号）
  await prisma.chatSession.update({
    where: { id: opts.sessionId },
    data: { updatedAt: new Date() },
  })
}

