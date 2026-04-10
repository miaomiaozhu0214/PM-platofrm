// src/utils/wsEvents.ts
/**
 * WebSocket 事件统一发送工具
 *
 * 事件清单：
 *   ai:progress      — 某个 AI 步骤状态变化（运行中/成功/失败/重试中）
 *   doc:status       — 文档整体状态变化
 *   conflict:created — 新冲突工单创建
 *   conflict:done    — 冲突工单全部解决完成
 */

import { AiTaskStatus, AiTaskType, DocumentStatus } from '@prisma/client'
import { io } from '../index'

// ─── 类型定义 ─────────────────────────────────────────────────────────────────

export interface AiProgressPayload {
  docId: string
  productLineId: string
  taskId: string
  step: AiTaskType                // parse | compare | merge | extract
  stepIndex: number               // 1-4，方便前端渲染进度条
  stepLabel: string               // 中文标签
  status: AiTaskStatus            // running | success | failed | retrying
  attempt: number                 // 当前第几次尝试
  maxAttempts: number
  error?: string                  // 仅 failed/retrying 时携带
  durationMs?: number             // 仅 success 时携带（本次耗时）
}

export interface DocStatusPayload {
  docId: string
  productLineId: string
  status: DocumentStatus
  conflictCount?: number          // 仅 conflict 状态时携带
}

export interface ConflictCreatedPayload {
  docId: string
  productLineId: string
  conflictId: string
  conflictCount: number
}

export interface ConflictDonePayload {
  docId: string
  productLineId: string
  conflictId: string
}

// ─── Step 元数据（顺序与标签） ────────────────────────────────────────────────

export const STEP_META: Record<string, { index: number; label: string }> = {
  [AiTaskType.parse]:   { index: 1, label: '文档解析' },
  [AiTaskType.compare]: { index: 2, label: '版本比对与冲突检测' },
  [AiTaskType.merge]:   { index: 3, label: '历史兼容-文档合并' },
  [AiTaskType.extract]: { index: 4, label: '功能库变更提取' },
  [AiTaskType.graph]:   { index: 5, label: '图谱提取' },
}

// ─── 发送函数 ─────────────────────────────────────────────────────────────────

/** 发送 AI 步骤进度事件 */
export function emitAiProgress(payload: AiProgressPayload) {
  io?.to(`productLine:${payload.productLineId}`).emit('ai:progress', payload)
  // 同时发送到文档专属房间（如果前端只订阅了单个文档详情页）
  io?.to(`doc:${payload.docId}`).emit('ai:progress', payload)
}

/** 发送文档整体状态变化事件 */
export function emitDocStatus(payload: DocStatusPayload) {
  io?.to(`productLine:${payload.productLineId}`).emit('doc:status', payload)
  io?.to(`doc:${payload.docId}`).emit('doc:status', payload)
}

/** 发送冲突工单创建事件 */
export function emitConflictCreated(payload: ConflictCreatedPayload) {
  io?.to(`productLine:${payload.productLineId}`).emit('conflict:created', payload)
  io?.to(`doc:${payload.docId}`).emit('conflict:created', payload)
}

/** 发送冲突工单完成事件 */
export function emitConflictDone(payload: ConflictDonePayload) {
  io?.to(`productLine:${payload.productLineId}`).emit('conflict:done', payload)
  io?.to(`doc:${payload.docId}`).emit('conflict:done', payload)
}
