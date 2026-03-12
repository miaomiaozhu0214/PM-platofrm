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

// ─── Express App ─────────────────────────────────────────────────────────────

const app = express()
const httpServer = http.createServer(app)

// ─── Socket.IO（WebSocket 实时通知） ─────────────────────────────────────────

export const io = new SocketServer(httpServer, {
  cors: { origin: process.env.FRONTEND_URL || 'http://localhost:5173', credentials: true },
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

app.use(helmet())
app.use(cors({ origin: process.env.FRONTEND_URL || 'http://localhost:5173', credentials: true }))
app.use(express.json({ limit: '10mb' }))
app.use(express.urlencoded({ extended: true }))
app.use(morgan('combined', { stream: { write: (msg) => logger.info(msg.trim()) } }))

// 全局限流
app.use(
  rateLimit({
    windowMs: 15 * 60 * 1000, // 15 分钟
    max: 500,
    message: { success: false, error: '请求过于频繁，请稍后再试' },
  }),
)

// ─── 路由 ────────────────────────────────────────────────────────────────────

app.use('/api/auth', authRouter)
app.use('/api/dashboard', dashboardRouter)
app.use('/api/product-lines', productLinesRouter)
app.use('/api/documents', documentsRouter)
app.use('/api/features', featuresRouter)
app.use('/api/conflicts', conflictsRouter)
app.use('/api/ai-tasks', aiTasksRouter)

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

httpServer.listen(PORT, () => {
  logger.info(`🚀 服务已启动：http://localhost:${PORT}`)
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
