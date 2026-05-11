import { prisma } from '../utils/prisma'
import { logger } from '../utils/logger'

export function isLlmPromptDebugLogEnabled(): boolean {
  const v = (process.env.LLM_PROMPT_DEBUG_LOG || '').toLowerCase().trim()
  return v === '1' || v === 'true' || v === 'yes'
}

export async function saveLlmPromptDebugLog(input: {
  actorUserId: string
  actorUsername?: string | null
  source: string
  trigger: string
  productLineId?: string | null
  documentId?: string | null
  chatSessionId?: string | null
  model: string
  temperature: number | null
  systemPrompt: string
  userContent: string
}): Promise<void> {
  if (!isLlmPromptDebugLogEnabled()) return

  try {
    await prisma.llmPromptDebugLog.create({
      data: {
        actorUserId: input.actorUserId,
        actorUsername: input.actorUsername ?? null,
        source: input.source.slice(0, 120),
        trigger: input.trigger.slice(0, 200),
        productLineId: input.productLineId ?? null,
        documentId: input.documentId ?? null,
        chatSessionId: input.chatSessionId ?? null,
        model: input.model.slice(0, 120),
        temperature: input.temperature,
        requestCharCount: input.userContent.length,
        systemPrompt: input.systemPrompt,
        userContent: input.userContent,
      },
    })
  } catch (e) {
    logger.warn(`[LlmPromptDebug] 写入失败（不影响主流程）: ${String(e)}`)
  }
}
