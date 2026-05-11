// src/middleware/auth.ts
import { Response, NextFunction } from 'express'
import jwt from 'jsonwebtoken'
import { prisma } from '../utils/prisma'
import { AuthRequest, JwtPayload } from '../types'
import { UnauthorizedError, ForbiddenError } from '../utils/errors'
import { UserRole, UserStatus } from '@prisma/client'

export async function authenticate(req: AuthRequest, _res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return next(new UnauthorizedError('请先登录'))
  }

  const token = authHeader.slice(7)
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET!) as JwtPayload
    req.user = payload

    // 检查用户状态
    const user = await prisma.user.findUnique({
      where: { id: payload.userId },
      select: { status: true, role: true }
    })

    if (!user || user.status === UserStatus.disabled) {
      return next(new UnauthorizedError('账号已被禁用或不存在'))
    }

    // 刷新产品线权限（避免 JWT 内 productLineIds 过期导致新产品线不可见）
    // 当前产品权限主要用于 requireProductLineAccess；该查询量在本项目规模内可接受。
    if (user.role !== UserRole.admin) {
      const links = await prisma.userProductLine.findMany({
        where: { userId: payload.userId },
        select: { productLineId: true },
      })
      req.user.productLineIds = links.map((l) => l.productLineId)
    }

    next()
  } catch {
    next(new UnauthorizedError('Token 已过期或无效，请重新登录'))
  }
}

export function requireAdmin(req: AuthRequest, _res: Response, next: NextFunction): void {
  if (req.user?.role !== UserRole.admin) {
    return next(new ForbiddenError('仅管理员可执行此操作'))
  }
  next()
}

/**
 * 校验用户是否有访问指定产品线的权限
 * productLineId 从 req.params 或 req.body 中取
 */
export function requireProductLineAccess(paramName = 'productLineId') {
  return (req: AuthRequest, _res: Response, next: NextFunction): void => {
    // 管理员跳过产品线权限校验
    if (req.user?.role === UserRole.admin) {
      return next()
    }

    const productLineId =
      req.params[paramName] ||
      req.body[paramName] ||
      req.query[paramName]

    if (!productLineId) {
      return next(new ForbiddenError('请指定产品线'))
    }

    if (!req.user?.productLineIds.includes(productLineId as string)) {
      return next(new ForbiddenError('您没有访问该产品线的权限'))
    }

    next()
  }
}
