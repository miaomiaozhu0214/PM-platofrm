// src/routes/auth.ts
import { Router, Request, Response } from 'express'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { z } from 'zod'
import { UserRole, UserStatus } from '@prisma/client'
import { prisma } from '../utils/prisma'
import { authenticate, requireAdmin } from '../middleware/auth'
import { AuthRequest } from '../types'
import { UnauthorizedError, NotFoundError, ValidationError } from '../utils/errors'

const router = Router()

// ─── 登录 ─────────────────────────────────────────────────────────────────────

const LoginSchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
})

/**
 * POST /api/auth/login
 * 账号密码登录，返回 JWT Token
 */
router.post('/login', async (req: Request, res: Response) => {
  const body = LoginSchema.safeParse(req.body)
  if (!body.success) throw new ValidationError('用户名和密码不能为空')

  const { username, password } = body.data

  const user = await prisma.user.findUnique({ where: { username } })
  if (!user) throw new UnauthorizedError('用户名或密码错误')

  if (user.status === 'disabled') {
    throw new UnauthorizedError('请联系管理员开通账户')
  }

  const valid = await bcrypt.compare(password, user.passwordHash)
  if (!valid) throw new UnauthorizedError('用户名或密码错误')

  // 获取用户所属产品线 ID 列表
  const productLineLinks = await prisma.userProductLine.findMany({
    where: { userId: user.id },
    select: { productLineId: true },
  })
  const productLineIds = productLineLinks.map((l) => l.productLineId)
  const expiresIn = (process.env.JWT_EXPIRES_IN || '7d') as jwt.SignOptions['expiresIn']

  const token = jwt.sign(
    { userId: user.id, role: user.role, productLineIds },
    process.env.JWT_SECRET!,
    { expiresIn },
  )

  res.json({
    success: true,
    data: {
      token,
      user: {
        id: user.id,
        username: user.username,
        role: user.role,
        productLineIds,
      },
    },
  })
})

// ─── 管理员创建用户 ───────────────────────────────────────────────────────────

const CreateUserSchema = z.object({
  username: z.string().min(2).max(100),
  password: z.string().min(6),
  role: z.enum(['admin', 'pm']).default('pm'),
  productLineIds: z.array(z.string().uuid()).optional().default([]),
})

const UpdateUserSchema = z.object({
  username: z.string().min(2).max(100).optional(),
  role: z.enum(['admin', 'pm']).optional(),
  productLineIds: z.array(z.string().uuid()).optional(),
}).refine(
  (data) => data.username !== undefined || data.role !== undefined || data.productLineIds !== undefined,
  { message: '至少提供一个可更新字段' },
)

const UpdateUserProductLinesSchema = z.object({
  productLineIds: z.array(z.string().uuid()),
})

const ResetUserPasswordSchema = z.object({
  newPassword: z.string().min(6),
})

type UserQueryResult = {
  id: string
  username: string
  role: UserRole
  createdAt: Date
  updatedAt: Date
  productLines: Array<{ productLineId: string }>
}

const userSelect = {
  id: true,
  username: true,
  role: true,
  createdAt: true,
  updatedAt: true,
  productLines: { select: { productLineId: true } },
} as const

function toUserDto(user: UserQueryResult) {
  return {
    id: user.id,
    username: user.username,
    role: user.role,
    productLineIds: user.productLines.map((x) => x.productLineId),
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  }
}

/**
 * POST /api/auth/users
 * 管理员创建账号
 */
router.post(
  '/users',
  authenticate as any,
  requireAdmin as any,
  async (req: Request, res: Response) => {
    const body = CreateUserSchema.safeParse(req.body)
    if (!body.success) throw new ValidationError(body.error.message)

    const { username, password, role, productLineIds } = body.data
    if (role === 'admin' && productLineIds.length > 0) {
      throw new ValidationError('管理员无需分配产品线')
    }

    const passwordHash = await bcrypt.hash(password, 12)

    const user = await prisma.user.create({
      data: {
        username,
        passwordHash,
        role,
        productLines:
          role === 'pm' && productLineIds.length > 0
            ? { create: productLineIds.map((id) => ({ productLineId: id })) }
            : undefined,
      },
      select: userSelect,
    })

    res.status(201).json({ success: true, data: toUserDto(user as UserQueryResult) })
  },
)

// ─── 获取所有用户（管理员） ───────────────────────────────────────────────────

/**
 * GET /api/auth/users
 */
router.get(
  '/users',
  authenticate as any,
  requireAdmin as any,
  async (_req: Request, res: Response) => {
    const users = await prisma.user.findMany({
      select: userSelect,
      orderBy: { createdAt: 'desc' },
    })
    res.json({ success: true, data: users.map((u) => toUserDto(u as UserQueryResult)) })
  },
)

router.get(
  '/user-options',
  authenticate as any,
  async (_req: Request, res: Response) => {
    const users = await prisma.user.findMany({
      where: { status: UserStatus.active },
      select: { id: true, username: true, role: true },
      orderBy: [{ role: 'asc' }, { username: 'asc' }],
    })
    res.json({ success: true, data: users })
  },
)

router.get(
  '/users/:userId',
  authenticate as any,
  requireAdmin as any,
  async (req: Request, res: Response) => {
    const user = await prisma.user.findUnique({
      where: { id: req.params.userId },
      select: userSelect,
    })
    if (!user) throw new NotFoundError('用户')
    res.json({ success: true, data: toUserDto(user as UserQueryResult) })
  },
)

router.put(
  '/users/:userId',
  authenticate as any,
  requireAdmin as any,
  async (req: Request, res: Response) => {
    const body = UpdateUserSchema.safeParse(req.body)
    if (!body.success) throw new ValidationError(body.error.message)

    const { userId } = req.params
    const { username, role, productLineIds } = body.data
    const existing = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, role: true },
    })
    if (!existing) throw new NotFoundError('用户')

    if (req.user!.userId === userId && role === 'pm') {
      throw new ValidationError('不能将当前登录管理员降级为产品经理')
    }
    if (role === 'admin' && productLineIds && productLineIds.length > 0) {
      throw new ValidationError('管理员无需分配产品线')
    }

    const nextRole = role ?? existing.role
    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: {
          ...(username !== undefined ? { username } : {}),
          ...(role !== undefined ? { role } : {}),
        },
      })

      if (nextRole === UserRole.admin) {
        await tx.userProductLine.deleteMany({ where: { userId } })
      } else if (productLineIds !== undefined) {
        await tx.userProductLine.deleteMany({ where: { userId } })
        if (productLineIds.length > 0) {
          await tx.userProductLine.createMany({
            data: productLineIds.map((productLineId) => ({ userId, productLineId })),
          })
        }
      }
    })

    const updated = await prisma.user.findUnique({
      where: { id: userId },
      select: userSelect,
    })
    if (!updated) throw new NotFoundError('用户')
    res.json({ success: true, data: toUserDto(updated as UserQueryResult) })
  },
)

/**
 * PUT /api/auth/users/:userId/product-lines
 */
router.put(
  '/users/:userId/product-lines',
  authenticate as any,
  requireAdmin as any,
  async (req: Request, res: Response) => {
    const { userId } = req.params
    const body = UpdateUserProductLinesSchema.safeParse(req.body)
    if (!body.success) throw new ValidationError(body.error.message)
    const { productLineIds } = body.data

    const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true } })
    if (!user) throw new NotFoundError('用户')
    if (user.role === UserRole.admin) throw new ValidationError('管理员无需配置产品线权限')

    await prisma.$transaction([
      prisma.userProductLine.deleteMany({ where: { userId } }),
      prisma.userProductLine.createMany({
        data: productLineIds.map((id) => ({ userId, productLineId: id })),
      }),
    ])

    res.json({ success: true, message: '产品线权限已更新' })
  },
)

router.put(
  '/users/:userId/reset-password',
  authenticate as any,
  requireAdmin as any,
  async (req: Request, res: Response) => {
    const body = ResetUserPasswordSchema.safeParse(req.body)
    if (!body.success) throw new ValidationError(body.error.message)

    const user = await prisma.user.findUnique({ where: { id: req.params.userId }, select: { id: true } })
    if (!user) throw new NotFoundError('用户')

    const passwordHash = await bcrypt.hash(body.data.newPassword, 12)
    await prisma.user.update({ where: { id: user.id }, data: { passwordHash } })
    res.json({ success: true, message: '用户密码已重置' })
  },
)

// ─── 修改密码 ─────────────────────────────────────────────────────────────────

const ChangePasswordSchema = z.object({
  oldPassword: z.string().min(1),
  newPassword: z.string().min(6),
})

/**
 * PUT /api/auth/password
 * 当前登录用户修改自己的密码
 */
router.put('/password', authenticate as any, async (req: Request, res: Response) => {
  const body = ChangePasswordSchema.safeParse(req.body)
  if (!body.success) throw new ValidationError('密码格式错误')

  const { oldPassword, newPassword } = body.data

  const user = await prisma.user.findUnique({ where: { id: req.user!.userId } })
  if (!user) throw new NotFoundError('用户')

  const valid = await bcrypt.compare(oldPassword, user.passwordHash)
  if (!valid) throw new UnauthorizedError('原密码错误')

  const passwordHash = await bcrypt.hash(newPassword, 12)
  await prisma.user.update({ where: { id: user.id }, data: { passwordHash } })

  res.json({ success: true, message: '密码修改成功' })
})

// ─── 删除用户（管理员） ───────────────────────────────────────────────────────

/**
 * DELETE /api/auth/users/:userId
 */
router.delete(
  '/users/:userId',
  authenticate as any,
  requireAdmin as any,
  async (req: Request, res: Response) => {
    const userId = req.params.userId
    if (req.user!.userId === userId) {
      throw new ValidationError('不能删除当前登录用户')
    }

    const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true } })
    if (!user) throw new NotFoundError('用户')

    if (user.role === UserRole.admin) {
      const adminCount = await prisma.user.count({ where: { role: UserRole.admin } })
      if (adminCount <= 1) {
        throw new ValidationError('系统至少需要保留一个管理员账号')
      }
    }

    await prisma.user.delete({ where: { id: userId } })
    res.json({ success: true, message: '用户已删除' })
  },
)

export default router
