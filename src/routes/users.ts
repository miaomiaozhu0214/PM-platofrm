import { Router, Response , Request} from 'express'
import { z } from 'zod'
import bcrypt from 'bcryptjs'
import { prisma } from '../utils/prisma'
import { authenticate, requireAdmin } from '../middleware/auth'
import { AuthRequest } from '../types'
import { NotFoundError, ValidationError, AppError } from '../utils/errors'
import { UserRole, UserStatus } from '@prisma/client'

const router = Router()

// 仅管理员可访问此模块
router.use(authenticate as any)
router.use(requireAdmin as any)

// ─── 获取用户列表 ─────────────────────────────────────────────────────────────

/**
 * GET /api/users
 * 获取所有用户列表
 */
router.get('/', async (req: Request, res: Response) => {
  const { page = '1', pageSize = '20', keyword } = req.query
  const skip = (Number(page) - 1) * Number(pageSize)

  const where: any = {}
  if (keyword) {
    where.username = { contains: String(keyword) }
  }

  const [total, users] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take: Number(pageSize),
      include: {
        productLines: {
          select: { productLineId: true },
        },
      },
    }),
  ])

  res.json({
    success: true,
    data: {
      items: users.map((u) => ({
        id: u.id,
        username: u.username, // name in PRD, username in DB
        role: u.role,
        status: u.status,
        productLineIds: u.productLines.map((pl) => pl.productLineId),
        createdAt: u.createdAt,
        updatedAt: u.updatedAt,
      })),
      total,
      page: Number(page),
      pageSize: Number(pageSize),
    },
  })
})

// ─── 创建用户 ─────────────────────────────────────────────────────────────────

const CreateUserSchema = z.object({
  username: z.string().min(1).max(100),
  password: z.string().min(6),
  role: z.nativeEnum(UserRole),
  productLineIds: z.array(z.string().uuid()).optional(),
})

/**
 * POST /api/users
 * 创建新用户
 */
router.post('/', async (req: Request, res: Response) => {
  const body = CreateUserSchema.safeParse(req.body)
  if (!body.success) throw new ValidationError(body.error.message)

  const { username, password, role, productLineIds } = body.data

  // 检查用户名唯一性
  const existing = await prisma.user.findUnique({ where: { username } })
  if (existing) throw new ValidationError(`用户名 "${username}" 已存在`)

  // 密码哈希
  const salt = await bcrypt.genSalt(10)
  const passwordHash = await bcrypt.hash(password, salt)

  // 构建产品线关联
  // 仅 PM 角色需要关联产品线，Admin 默认拥有所有权限（不需存表）
  const plData =
    role === UserRole.pm && productLineIds && productLineIds.length > 0
      ? {
          create: productLineIds.map((id) => ({ productLineId: id })),
        }
      : undefined

  const user = await prisma.user.create({
    data: {
      username,
      passwordHash,
      role,
      status: UserStatus.active,
      productLines: plData,
    },
    include: { productLines: true },
  })

  res.status(201).json({
    success: true,
    data: {
      id: user.id,
      username: user.username,
      role: user.role,
      status: user.status,
      productLineIds: user.productLines.map((pl) => pl.productLineId),
      createdAt: user.createdAt,
    },
  })
})

// ─── 编辑用户 ─────────────────────────────────────────────────────────────────

const UpdateUserSchema = z.object({
  username: z.string().min(1).max(100).optional(),
  password: z.string().min(6).optional(),
  role: z.nativeEnum(UserRole).optional(),
  productLineIds: z.array(z.string().uuid()).optional(),
})

/**
 * PUT /api/users/:id
 * 更新用户信息
 */
router.put('/:id', async (req: Request, res: Response) => {
  const userId = req.params.id
  const body = UpdateUserSchema.safeParse(req.body)
  if (!body.success) throw new ValidationError(body.error.message)

  const { username, password, role, productLineIds } = body.data

  const user = await prisma.user.findUnique({ where: { id: userId } })
  if (!user) throw new NotFoundError('用户')

  // 防止修改最后一个 Admin 为 PM
  if (role === UserRole.pm && user.role === UserRole.admin) {
    const adminCount = await prisma.user.count({ where: { role: UserRole.admin } })
    if (adminCount <= 1) {
      throw new ValidationError('系统至少需要保留一个管理员')
    }
  }

  // 检查用户名唯一性
  if (username && username !== user.username) {
    const existing = await prisma.user.findUnique({ where: { username } })
    if (existing) throw new ValidationError(`用户名 "${username}" 已存在`)
  }

  const updateData: any = {}
  if (username) updateData.username = username
  if (role) updateData.role = role
  if (password) {
    const salt = await bcrypt.genSalt(10)
    updateData.passwordHash = await bcrypt.hash(password, salt)
  }

  // 更新产品线关联
  if (productLineIds !== undefined) {
    // 仅当 role 为 pm 或即将在本次更新为 pm 时才更新产品线
    // 若 role 为 admin，则清空产品线关联（因为 admin 不需要）
    const targetRole = role || user.role
    if (targetRole === UserRole.admin) {
      updateData.productLines = { deleteMany: {} }
    } else {
      updateData.productLines = {
        deleteMany: {}, // 先删除所有旧关联
        create: productLineIds.map((id) => ({ productLineId: id })), // 再创建新关联
      }
    }
  }

  const updatedUser = await prisma.user.update({
    where: { id: userId },
    data: updateData,
    include: { productLines: true },
  })

  res.json({
    success: true,
    data: {
      id: updatedUser.id,
      username: updatedUser.username,
      role: updatedUser.role,
      status: updatedUser.status,
      productLineIds: updatedUser.productLines.map((pl) => pl.productLineId),
      updatedAt: updatedUser.updatedAt,
    },
  })
})

// ─── 启用/禁用用户 ─────────────────────────────────────────────────────────────

const StatusSchema = z.object({
  status: z.nativeEnum(UserStatus),
})

/**
 * PUT /api/users/:id/status
 * 修改用户状态（启用/禁用）
 */
router.put('/:id/status', async (req: Request, res: Response) => {
  const userId = req.params.id
  const body = StatusSchema.safeParse(req.body)
  if (!body.success) throw new ValidationError(body.error.message)

  const { status } = body.data

  const user = await prisma.user.findUnique({ where: { id: userId } })
  if (!user) throw new NotFoundError('用户')

  // 防止禁用最后一个管理员
  if (status === UserStatus.disabled && user.role === UserRole.admin) {
    const activeAdminCount = await prisma.user.count({
      where: { role: UserRole.admin, status: UserStatus.active },
    })
    if (activeAdminCount <= 1 && user.status === UserStatus.active) {
      throw new ValidationError('无法禁用最后一个可用管理员')
    }
  }

  const updatedUser = await prisma.user.update({
    where: { id: userId },
    data: { status },
  })

  res.json({
    success: true,
    message: `用户已${status === UserStatus.active ? '启用' : '禁用'}`,
    data: { status: updatedUser.status },
  })
})

export default router
