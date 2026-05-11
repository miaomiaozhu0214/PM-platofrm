import path from 'path'
import { v4 as uuidv4 } from 'uuid'
import { AppError, NotFoundError, ValidationError } from '../utils/errors'
import { logger } from '../utils/logger'

type CursorSdkModule = {
  Agent: {
    prompt(message: string, options?: Record<string, unknown>): Promise<CursorRunResult>
    create(options: Record<string, unknown>): Promise<CursorAgent>
    resume(agentId: string, options?: Record<string, unknown>): Promise<CursorAgent>
  }
}

type CursorAgent = {
  readonly agentId: string
  send(message: string, options?: Record<string, unknown>): Promise<CursorRun>
  close(): void
}

type CursorRun = {
  readonly id?: string
  wait(): Promise<CursorRunResult>
  conversation?(): Promise<unknown[]>
}

type CursorRunResult = {
  id?: string
  status: 'finished' | 'error' | 'cancelled'
  result?: string
  model?: unknown
  durationMs?: number
  git?: unknown
}

export interface CursorSdkMaterial {
  title?: string
  content: string
}

export interface CursorSdkRunInput {
  prompt: string
  materials?: CursorSdkMaterial[]
  model?: string
  cwd?: string
  includeConversation?: boolean
}

export interface CursorSdkSessionCreateInput {
  initialPrompt?: string
  materials?: CursorSdkMaterial[]
  model?: string
  cwd?: string
  includeConversation?: boolean
}

export interface CursorSdkSessionResumeInput {
  agentId: string
  model?: string
}

export interface CursorSdkSessionMessageInput {
  sessionId: string
  message: string
  materials?: CursorSdkMaterial[]
  model?: string
  includeConversation?: boolean
}

export interface CursorSdkRunOutput {
  runId?: string
  agentId?: string
  status: CursorRunResult['status']
  result?: string
  model?: unknown
  durationMs?: number
  git?: unknown
  conversation?: unknown[]
}

export interface CursorSdkOneShotOutput extends CursorSdkRunOutput {
  rawPrompt: string
}

export interface CursorSdkSessionOutput {
  sessionId: string
  agentId: string
  model: string
  cwd: string
  createdAt: string
  updatedAt: string
  messageCount: number
  busy: boolean
  lastRunId?: string
  lastResult?: CursorSdkRunOutput
}

type CursorSessionRecord = {
  sessionId: string
  agentId: string
  agent: CursorAgent
  model: string
  cwd: string
  createdAt: Date
  updatedAt: Date
  messageCount: number
  busy: boolean
  lastRunId?: string
}

const activeSessions = new Map<string, CursorSessionRecord>()

function getDefaultModel(): string {
  return normalizeCursorModelId(process.env.CURSOR_SDK_MODEL)
}

function normalizeCursorModelId(model?: string): string {
  return (model?.trim() || 'composer-2').toLowerCase()
}

function getCursorApiKey(): string {
  const apiKey = process.env.CURSOR_API_KEY?.trim()
  if (!apiKey) {
    throw new ValidationError('未配置 CURSOR_API_KEY，无法调用 Cursor SDK')
  }
  return apiKey
}

function getMaxInputChars(): number {
  const value = Number(process.env.CURSOR_SDK_TEST_MAX_INPUT_CHARS || 200_000)
  return Number.isFinite(value) && value > 0 ? value : 200_000
}

function resolveWorkingDirectory(cwd?: string): string {
  const projectRoot = process.cwd()
  if (!cwd?.trim()) return projectRoot

  const resolved = path.isAbsolute(cwd)
    ? path.resolve(cwd)
    : path.resolve(projectRoot, cwd)

  if (resolved !== projectRoot && !resolved.startsWith(`${projectRoot}${path.sep}`)) {
    throw new ValidationError('Cursor SDK 测试目录必须位于当前项目目录内')
  }

  return resolved
}

function buildAgentOptions(model?: string, cwd?: string): Record<string, unknown> {
  return {
    apiKey: getCursorApiKey(),
    model: { id: normalizeCursorModelId(model) },
    local: { cwd: resolveWorkingDirectory(cwd) },
  }
}

function buildPrompt(prompt: string, materials?: CursorSdkMaterial[]): string {
  const normalizedPrompt = prompt.trim()
  if (!normalizedPrompt) throw new ValidationError('提示词不能为空')

  const parts = [normalizedPrompt]
  const validMaterials = (materials || []).filter((item) => item.content.trim())

  if (validMaterials.length > 0) {
    parts.push(
      [
        '',
        '---',
        '',
        '以下是本次任务可使用的已有素材。请仅在任务需要时参考这些素材：',
        '',
        ...validMaterials.map((item, index) => {
          const title = item.title?.trim() || `素材 ${index + 1}`
          return [`## ${title}`, '', '```text', item.content.trim(), '```'].join('\n')
        }),
      ].join('\n'),
    )
  }

  const message = parts.join('\n')
  const maxChars = getMaxInputChars()
  if (message.length > maxChars) {
    throw new ValidationError(`Cursor SDK 测试输入过长，当前 ${message.length} 字符，限制 ${maxChars} 字符`)
  }

  return message
}

export function buildCursorSdkPromptForDebug(prompt: string, materials?: CursorSdkMaterial[]): string {
  return buildPrompt(prompt, materials)
}

async function loadCursorSdk(): Promise<CursorSdkModule> {
  try {
    // Keep native dynamic import so the CommonJS backend can load the ESM SDK.
    const dynamicImport = new Function('specifier', 'return import(specifier)') as (
      specifier: string,
    ) => Promise<CursorSdkModule>
    return await dynamicImport('@cursor/sdk')
  } catch (err) {
    logger.error('Cursor SDK 加载失败:', err as Error)
    throw new AppError('Cursor SDK 加载失败，请确认 @cursor/sdk 已安装且运行环境支持', 500, 'CURSOR_SDK_LOAD_FAILED')
  }
}

function normalizeRunOutput(
  result: CursorRunResult,
  agentId?: string,
  conversation?: unknown[],
): CursorSdkRunOutput {
  return {
    runId: result.id,
    agentId,
    status: result.status,
    result: result.result,
    model: result.model,
    durationMs: result.durationMs,
    git: result.git,
    conversation,
  }
}

function serializeSession(record: CursorSessionRecord, lastResult?: CursorSdkRunOutput): CursorSdkSessionOutput {
  return {
    sessionId: record.sessionId,
    agentId: record.agentId,
    model: record.model,
    cwd: record.cwd,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
    messageCount: record.messageCount,
    busy: record.busy,
    lastRunId: record.lastRunId,
    lastResult,
  }
}

function handleCursorError(err: unknown): never {
  if (err instanceof AppError) throw err
  logger.error('Cursor SDK 调用失败:', err as Error)
  const message = err instanceof Error ? err.message : String(err)
  throw new AppError(`Cursor SDK 调用失败：${message}`, 502, 'CURSOR_SDK_CALL_FAILED')
}

export function getCursorSdkTestStatus() {
  return {
    configured: Boolean(process.env.CURSOR_API_KEY?.trim()),
    model: getDefaultModel(),
    runtime: 'local',
    sessionCount: activeSessions.size,
    maxInputChars: getMaxInputChars(),
  }
}

export async function runCursorSdkOneShot(input: CursorSdkRunInput): Promise<CursorSdkRunOutput> {
  try {
    const { Agent } = await loadCursorSdk()
    const message = buildPrompt(input.prompt, input.materials)
    const options = buildAgentOptions(input.model, input.cwd)
    const result = await Agent.prompt(message, options)
    return normalizeRunOutput(result)
  } catch (err) {
    handleCursorError(err)
  }
}

export async function runCursorSdkOneShotWithPrompt(input: CursorSdkRunInput): Promise<CursorSdkOneShotOutput> {
  try {
    const { Agent } = await loadCursorSdk()
    const message = buildPrompt(input.prompt, input.materials)
    const options = buildAgentOptions(input.model, input.cwd)
    const result = await Agent.prompt(message, options)
    return { ...normalizeRunOutput(result), rawPrompt: message }
  } catch (err) {
    handleCursorError(err)
  }
}

export async function createCursorSdkSession(
  input: CursorSdkSessionCreateInput,
): Promise<CursorSdkSessionOutput> {
  try {
    const { Agent } = await loadCursorSdk()
    const model = normalizeCursorModelId(input.model)
    const cwd = resolveWorkingDirectory(input.cwd)
    const agent = await Agent.create(buildAgentOptions(model, cwd))
    const now = new Date()
    const record: CursorSessionRecord = {
      sessionId: uuidv4(),
      agentId: agent.agentId,
      agent,
      model,
      cwd,
      createdAt: now,
      updatedAt: now,
      messageCount: 0,
      busy: false,
    }
    activeSessions.set(record.sessionId, record)

    if (!input.initialPrompt?.trim()) {
      return serializeSession(record)
    }

    const lastResult = await sendCursorSdkSessionMessage({
      sessionId: record.sessionId,
      message: input.initialPrompt,
      materials: input.materials,
      model,
      includeConversation: input.includeConversation,
    })

    return serializeSession(record, lastResult)
  } catch (err) {
    handleCursorError(err)
  }
}

export async function resumeCursorSdkSession(
  input: CursorSdkSessionResumeInput,
): Promise<CursorSdkSessionOutput> {
  try {
    const { Agent } = await loadCursorSdk()
    const model = normalizeCursorModelId(input.model)
    const agent = await Agent.resume(input.agentId.trim(), {
      apiKey: getCursorApiKey(),
      model: { id: model },
    })
    const now = new Date()
    const record: CursorSessionRecord = {
      sessionId: uuidv4(),
      agentId: agent.agentId,
      agent,
      model,
      cwd: process.cwd(),
      createdAt: now,
      updatedAt: now,
      messageCount: 0,
      busy: false,
    }
    activeSessions.set(record.sessionId, record)
    return serializeSession(record)
  } catch (err) {
    handleCursorError(err)
  }
}

export async function sendCursorSdkSessionMessage(
  input: CursorSdkSessionMessageInput,
): Promise<CursorSdkRunOutput> {
  const record = activeSessions.get(input.sessionId)
  if (!record) throw new NotFoundError('Cursor SDK 测试会话')
  if (record.busy) throw new AppError('当前 Cursor SDK 测试会话正在运行，请等待上一轮完成', 409, 'CURSOR_SESSION_BUSY')

  try {
    record.busy = true
    const message = buildPrompt(input.message, input.materials)
    const sendOptions = input.model?.trim()
      ? { model: { id: normalizeCursorModelId(input.model) } }
      : undefined
    const run = await record.agent.send(message, sendOptions)
    const result = await run.wait()
    const conversation = input.includeConversation && run.conversation
      ? await run.conversation()
      : undefined

    record.updatedAt = new Date()
    record.messageCount += 1
    record.lastRunId = result.id || run.id
    if (input.model?.trim()) record.model = normalizeCursorModelId(input.model)

    return normalizeRunOutput({ ...result, id: result.id || run.id }, record.agentId, conversation)
  } catch (err) {
    handleCursorError(err)
  } finally {
    record.busy = false
  }
}

export function listCursorSdkSessions(): CursorSdkSessionOutput[] {
  return Array.from(activeSessions.values()).map((record) => serializeSession(record))
}

export function closeCursorSdkSession(sessionId: string): CursorSdkSessionOutput {
  const record = activeSessions.get(sessionId)
  if (!record) throw new NotFoundError('Cursor SDK 测试会话')
  record.agent.close()
  activeSessions.delete(sessionId)
  return serializeSession({ ...record, busy: false })
}
