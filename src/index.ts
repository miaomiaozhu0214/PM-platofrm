// src/index.ts
import 'express-async-errors'
import 'dotenv/config'
import express from 'express'
import http from 'http'
import { Server as SocketServer } from 'socket.io'
import cors from 'cors'
import helmet from 'helmet'
import morgan from 'morgan'
import rateLimit from 'express-rate-limit'

import { logger } from './utils/logger'
import { errorHandler } from './utils/errors'
import { restoreActiveWorkers, closeAllWorkers } from './jobs/documentProcessor'

import authRouter from './routes/auth'
import dashboardRouter from './routes/dashboard'
import productLinesRouter from './routes/productLines'
import documentsRouter from './routes/documents'
import featuresRouter from './routes/features'
import conflictsRouter from './routes/conflicts'
import aiTasksRouter from './routes/aiTasks'
import usersRouter from './routes/users'
import qaRouter from './routes/qa'
import chatSessionsRouter from './routes/chatSessions'
import platformSettingsRouter from './routes/platformSettings'
import llmPromptDebugLogsRouter from './routes/llmPromptDebugLogs'
import cursorSdkTestRouter from './routes/cursorSdkTest'
import featureLibraryAiRouter from './routes/featureLibraryAi'
import { applyPlatformSettingsToProcessEnv } from './services/platformSettings.service'

// ─── Express App ─────────────────────────────────────────────────────────────

const app = express()
const httpServer = http.createServer(app)
app.set('trust proxy', 1)

// ─── Socket.IO（WebSocket 实时通知） ─────────────────────────────────────────

export const io = new SocketServer(httpServer, {
  cors: { origin: true, credentials: true },
})

io.on('connection', (socket) => {
  logger.info(`[WS] 客户端连接: ${socket.id}`)

  // 订阅产品线房间：接收该产品线所有文档的状态 + 进度事件
  socket.on('subscribe:productLine', (productLineId: string) => {
    socket.join(`productLine:${productLineId}`)
    logger.debug(`[WS] ${socket.id} 订阅产品线 ${productLineId}`)
  })
  socket.on('unsubscribe:productLine', (productLineId: string) => {
    socket.leave(`productLine:${productLineId}`)
  })

  // 订阅单文档房间：仅接收该文档的 aiTaskProgress 事件（文档详情页使用）
  socket.on('subscribe:doc', (docId: string) => {
    socket.join(`doc:${docId}`)
    logger.debug(`[WS] ${socket.id} 订阅文档 ${docId}`)
  })
  socket.on('unsubscribe:doc', (docId: string) => {
    socket.leave(`doc:${docId}`)
  })

  socket.on('disconnect', () => {
    logger.info(`[WS] 客户端断开: ${socket.id}`)
  })
})

// ─── 中间件 ──────────────────────────────────────────────────────────────────

// 使用 helmet 时需要放开图片加载的跨域限制（跨端口加载 localhost:3000 的图片在前端 localhost:5173 会被拦截）
app.use(
  helmet({
    crossOriginResourcePolicy: false,
    crossOriginOpenerPolicy: false,
  }),
)
app.use(cors({ origin: true, credentials: true }))
app.use(express.json({ limit: '10mb' }))
app.use(express.urlencoded({ extended: true }))
app.use(morgan('combined', { stream: { write: (msg) => logger.info(msg.trim()) } }))

const disableRateLimit = process.env.DISABLE_RATE_LIMIT === 'true'
const globalLimitMax = Number(process.env.RATE_LIMIT_GLOBAL_MAX || 3000)
const loginLimitMax = Number(process.env.RATE_LIMIT_LOGIN_MAX || 20)
const aiLimitMax = Number(process.env.RATE_LIMIT_AI_MAX || 30)

if (!disableRateLimit) {
  app.use(
    rateLimit({
      windowMs: 15 * 60 * 1000,
      max: Number.isFinite(globalLimitMax) && globalLimitMax > 0 ? globalLimitMax : 3000,
      skip: (req) => req.path === '/health',
      message: { success: false, error: '请求过于频繁，请稍后再试' },
    }),
  )
  app.use(
    '/api/auth/login',
    rateLimit({
      windowMs: 5 * 60 * 1000,
      max: Number.isFinite(loginLimitMax) && loginLimitMax > 0 ? loginLimitMax : 20,
      message: { success: false, error: '登录尝试过于频繁，请稍后再试' },
    }),
  )
  app.use(
    ['/api/ai-tasks', '/api/documents/:id/retry', '/api/documents/:id/steps/:step/retry'],
    rateLimit({
      windowMs: 60 * 1000,
      max: Number.isFinite(aiLimitMax) && aiLimitMax > 0 ? aiLimitMax : 30,
      message: { success: false, error: 'AI任务触发过于频繁，请稍后再试' },
    }),
  )
} else {
  logger.warn('⚠️ 已关闭全局限流（DISABLE_RATE_LIMIT=true）')
}

// ─── 路由 ────────────────────────────────────────────────────────────────────

// 静态文件服务：对外暴露 public 目录，供前端访问图片等资源
import path from 'path'

// 由于上面已经配置了全局的 app.use(cors(...))，这里只需要挂载静态路由
// 给 uploads 增加一个专门的路由前缀，这样前端请求 /uploads/xxx 时会映射到本地 public/uploads 目录
app.use('/uploads', express.static(path.join(process.cwd(), 'public/uploads')))

app.use('/api/auth', authRouter)
app.use('/api/dashboard', dashboardRouter)
app.use('/api/product-lines', productLinesRouter)
app.use('/api/documents', documentsRouter)
app.use('/api/features', featuresRouter)
app.use('/api/conflicts', conflictsRouter)
app.use('/api/ai-tasks', aiTasksRouter)
app.use('/api/users', usersRouter)
app.use('/api/qa', qaRouter)
app.use('/api/chat-sessions', chatSessionsRouter)
app.use('/api/platform-settings', platformSettingsRouter)
app.use('/api/llm-prompt-debug-logs', llmPromptDebugLogsRouter)
app.use('/api/cursor-sdk-test', cursorSdkTestRouter)
app.use('/api/feature-library-ai', featureLibraryAiRouter)

// 健康检查
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() })
})

// 404
app.use((_req, res) => {
  res.status(404).json({ success: false, error: '接口不存在' })
})

// 错误处理
app.use(errorHandler as any)

// ─── 启动 ────────────────────────────────────────────────────────────────────

const PORT = Number(process.env.PORT) || 3000

// 启动时加载平台参数到内存 env（管理员在“平台参数配置”里维护）
applyPlatformSettingsToProcessEnv().catch(() => {
  // ignore
})

httpServer.listen(PORT, '0.0.0.0', () => {
  logger.info(`🚀 服务已启动：http://0.0.0.0:${PORT}`)
  logger.info(`📡 WebSocket 已就绪`)
})

// 恢复服务重启前的产品线 Worker（处理断点续传）
restoreActiveWorkers().then(() => {
  logger.info('⚡ 文档处理 Worker 已就绪')
})

// 优雅退出
async function shutdown() {
  logger.info('正在关闭服务...')
  await closeAllWorkers()
  httpServer.close(() => {
    logger.info('服务已关闭')
    process.exit(0)
  })
}

process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
