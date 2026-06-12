// src/utils/errors.ts
import { Request, Response, NextFunction } from 'express'
import { logger } from './logger'

export class AppError extends Error {
  constructor(
    public message: string,
    public statusCode: number = 500,
    public code?: string,
  ) {
    super(message)
    this.name = 'AppError'
    Error.captureStackTrace(this, this.constructor)
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = '未授权访问') {
    super(message, 401, 'UNAUTHORIZED')
  }
}

export class ForbiddenError extends AppError {
  constructor(message = '无权限访问此资源') {
    super(message, 403, 'FORBIDDEN')
  }
}

export class NotFoundError extends AppError {
  constructor(resource = '资源') {
    super(`${resource}不存在`, 404, 'NOT_FOUND')
  }
}

export class ValidationError extends AppError {
  constructor(message: string) {
    super(message, 400, 'VALIDATION_ERROR')
  }
}

export class ConflictError extends AppError {
  constructor(message: string) {
    super(message, 409, 'CONFLICT')
  }
}

function getRawErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message
  if (typeof err === 'string' && err.trim()) return err
  try {
    return JSON.stringify(err)
  } catch {
    return String(err)
  }
}

// ─── 全局错误处理中间件 ───────────────────────────────────────────────────────

export function errorHandler(
  err: Error,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      success: false,
      error: err.message,
      code: err.code,
    })
    return
  }

  // Prisma 唯一约束冲突
  if ((err as any).code === 'P2002') {
    const fields = Array.isArray((err as any).meta?.target)
      ? (err as any).meta.target.join(', ')
      : '唯一字段'
    res.status(409).json({
      success: false,
      error: `数据已存在，请检查字段：${fields}`,
      code: 'DB_UNIQUE_CONFLICT',
      rawError: getRawErrorMessage(err),
    })
    return
  }

  logger.error('Unhandled error:', err)
  const rawError = getRawErrorMessage(err)
  res.status(500).json({
    success: false,
    error: `未处理异常：${rawError}`,
    code: (err as any).code || 'UNHANDLED_ERROR',
    rawError,
  })
}
