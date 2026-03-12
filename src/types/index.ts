// src/types/index.ts
// 全局类型定义

import { Request } from 'express'
import {
  UserRole,
  DocumentStatus,
  FeatureType,
  FeatureStatus,
  ConflictOrderStatus,
  AiTaskType,
  AiTaskStatus,
} from '@prisma/client'

// ─── JWT Payload ─────────────────────────────────────────────────────────────

export interface JwtPayload {
  userId: string
  role: UserRole
  productLineIds: string[] // 有权限的产品线 ID 列表
}

// ─── 扩展 Express Request ────────────────────────────────────────────────────

declare module 'express-serve-static-core' {
  interface Request {
    user: JwtPayload
  }
}

export type AuthRequest = Request

// ─── API 通用响应 ─────────────────────────────────────────────────────────────

export interface ApiResponse<T = unknown> {
  success: boolean
  data?: T
  message?: string
  error?: string
}

export interface PaginatedResponse<T> {
  items: T[]
  total: number
  page: number
  pageSize: number
}

// ─── 仪表盘 ──────────────────────────────────────────────────────────────────

export interface DashboardStats {
  productLineCount: number
  documentCount: number
  featureNodeCount: number
  pendingConflictCount: number
}

export interface DashboardRecentDoc {
  id: string
  fileName: string
  projectName: string
  jiraNumbers: string[]
  status: DocumentStatus
  productLineName: string
  productLineId: string
  updatedAt: Date
}

export interface DashboardConflict {
  id: string
  docId: string
  fileName: string
  productLineName: string
  unresolvedCount: number
  firstConflictDesc: string
}

// ─── 产品线 ──────────────────────────────────────────────────────────────────

export interface CreateProductLineDto {
  name: string
  owners: string[]
  description?: string
}

export interface UpdateProductLineDto {
  name?: string
  owners?: string[]
  description?: string
  currentMergedContent?: string
}

export interface ProductLineListItem {
  id: string
  name: string
  owners: string[]
  description?: string
  documentCount: number
  featureCount: number
  updatedAt: Date
}

// ─── 文档 ────────────────────────────────────────────────────────────────────

export interface UploadDocumentDto {
  productLineId: string
  projectName: string
  jiraNumbers?: string[]
}

export interface DocumentListItem {
  id: string
  productLineId: string
  productLineName: string
  projectName: string
  jiraNumbers: string[]
  fileName: string
  fileUrl: string
  status: DocumentStatus
  summary?: string
  errorMessage?: string
  createdAt: Date
  updatedAt: Date
}

// ─── 功能库 ──────────────────────────────────────────────────────────────────

export interface CreateFeatureDto {
  productLineId: string
  parentId?: string
  name: string
  description?: string
  type?: FeatureType
}

export interface UpdateFeatureDto {
  name?: string
  description?: string
}

export interface FeatureNode {
  id: string
  productLineId: string
  parentId?: string
  name: string
  description?: string
  type: FeatureType
  status: FeatureStatus
  order: number
  children: FeatureNode[]
  histories: FeatureHistoryItem[]
}

export interface FeatureHistoryItem {
  id: string
  docId: string
  docName: string
  type: FeatureStatus
  description: string
  date: Date
}

// ─── 冲突工单 ────────────────────────────────────────────────────────────────

export interface ResolveConflictItemDto {
  resolutionText: string
}

export interface ConflictOrderDetail {
  id: string
  docId: string
  productLineId: string
  productLineName: string
  fileName: string
  projectName: string
  status: ConflictOrderStatus
  items: ConflictItemDetail[]
  createdAt: Date
  resolvedAt?: Date
}

export interface ConflictItemDetail {
  id: string
  description: string
  originalText: string
  targetText: string
  resolved: boolean
  resolutionText?: string
}

// ─── Kimi AI 分步任务相关 ─────────────────────────────────────────────────────

/** Step 1: 文档解析结果 */
export interface ParseResult {
  docType: 'full' | 'partial'  // 全量文档 or 局部迭代文档
  content: string               // 规整后的完整文档文本
  summary: string               // ≤100字摘要
  coveredFeatures: string[]     // 本文档涉及的功能范围（语义提取）
  sections: string[]            // 顶层章节标题列表
}

/** Step 2: 版本比对结果 */
export interface CompareResult {
  hasConflict: boolean
  conflicts: ConflictDto[]
  differences: DifferenceDto[]
}

export interface ConflictDto {
  featurePath?: string  // 所属功能路径
  description: string
  originalText: string
  targetText: string
}

export interface DifferenceDto {
  featurePath?: string  // 所属功能路径
  section: string
  type: 'added' | 'modified' | 'deleted'
  originalText?: string
  targetText?: string
  description?: string  // 变更描述
}

/** Step 3: 合并结果 */
export interface MergeResult {
  mergedContent: string // 合并后的完整基线文档 HTML 富文本
}

/** Step 4: 功能库变更提取结果 */
export interface ExtractResult {
  changes: FeatureChangeDto[]
}

export interface FeatureChangeDto {
  path: string[]                     // 功能路径，如 ['用户管理', '账号设置']
  nodeType: 'module' | 'feature'     // 节点类型（语义判断）
  type: FeatureStatus                // 变更类型
  name: string
  description: string
}

export type { UserRole, DocumentStatus, FeatureType, FeatureStatus, ConflictOrderStatus, AiTaskType, AiTaskStatus }
