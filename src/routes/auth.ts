// src/routes/auth.ts
import { Router, Request, Response } from 'express'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { z } from 'zod'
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

/**
 * POST /api/auth/users
 * 管理员创建账号
 */
router.post(
  '/users',
  authenticate as any,
  requireAdmin as any,
  async (req: AuthRequest, res: Response) => {
    const body = CreateUserSchema.safeParse(req.body)
    if (!body.success) throw new ValidationError(body.error.message)

    const { username, password, role, productLineIds } = body.data

    const passwordHash = await bcrypt.hash(password, 12)

    const user = await prisma.user.create({
      data: {
        username,
        passwordHash,
        role: role as any,
        productLines: {
          create: productLineIds.map((id) => ({ productLineId: id })),
        },
      },
      select: { id: true, username: true, role: true, createdAt: true },
    })

    res.status(201).json({ success: true, data: user })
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
      select: {
        id: true,
        username: true,
        role: true,
        createdAt: true,
        productLines: { select: { productLineId: true } },
      },
      orderBy: { createdAt: 'desc' },
    })
    res.json({ success: true, data: users })
  },
)

// ─── 修改用户产品线权限（管理员） ────────────────────────────────────────────

/**
 * PUT /api/auth/users/:userId/product-lines
 */
router.put(
  '/users/:userId/product-lines',
  authenticate as any,
  requireAdmin as any,
  async (req: Request, res: Response) => {
    const { userId } = req.params
    const { productLineIds } = req.body as { productLineIds: string[] }

    if (!Array.isArray(productLineIds)) throw new ValidationError('productLineIds 必须为数组')

    await prisma.$transaction([
      prisma.userProductLine.deleteMany({ where: { userId } }),
      prisma.userProductLine.createMany({
        data: productLineIds.map((id) => ({ userId, productLineId: id })),
      }),
    ])

    res.json({ success: true, message: '产品线权限已更新' })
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
router.put('/password', authenticate as any, async (req: AuthRequest, res: Response) => {
  const body = ChangePasswordSchema.safeParse(req.body)
  if (!body.success) throw new ValidationError('密码格式错误')

  const { oldPassword, newPassword } = body.data

  const user = await prisma.user.findUnique({ where: { id: req.user.userId } })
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
    await prisma.user.delete({ where: { id: req.params.userId } })
    res.json({ success: true, message: '用户已删除' })
  },
)

export default router
