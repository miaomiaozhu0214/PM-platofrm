import { Router, Request, Response } from 'express'
import { z } from 'zod'
import { authenticate, requireAdmin } from '../middleware/auth'
import { ValidationError } from '../utils/errors'
import {
  applyPlatformSettingsToProcessEnv,
  isPlatformSettingsSecretConfigured,
  listPlatformSettingsMasked,
  upsertPlatformSetting,
} from '../services/platformSettings.service'
import {
  isPromptTemplateKey,
  listPromptTemplates,
  resetPromptTemplate,
  updatePromptTemplate,
} from '../services/promptTemplates.service'

const router = Router()
router.use(authenticate as any)
router.use(requireAdmin as any)

router.get('/', async (_req: Request, res: Response) => {
  const items = await listPlatformSettingsMasked()
  res.json({ success: true, data: { items } })
})

router.get('/prompt-templates', async (_req: Request, res: Response) => {
  const items = await listPromptTemplates()
  res.json({ success: true, data: { items } })
})

const PromptTemplateUpdateSchema = z.object({
  content: z.string().min(1, '提示词内容不能为空'),
  enabled: z.boolean().optional(),
})

router.put('/prompt-templates/:key', async (req: Request, res: Response) => {
  const key = req.params.key
  if (!isPromptTemplateKey(key)) throw new ValidationError('未知提示词模板 key')
  const body = PromptTemplateUpdateSchema.safeParse(req.body)
  if (!body.success) throw new ValidationError(body.error.message)

  const item = await updatePromptTemplate({
    key,
    content: body.data.content,
    enabled: body.data.enabled,
    updatedByUserId: req.user!.userId,
  })
  res.json({ success: true, data: { item } })
})

router.post('/prompt-templates/:key/reset', async (req: Request, res: Response) => {
  const key = req.params.key
  if (!isPromptTemplateKey(key)) throw new ValidationError('未知提示词模板 key')
  const item = await resetPromptTemplate(key, req.user!.userId)
  res.json({ success: true, data: { item } })
})

const UpdateSchema = z.object({
  // 允许部分更新；secret 为空字符串表示“不修改”
  KIMI_API_KEY: z.string().optional(),
  KIMI_BASE_URL: z.string().optional(),
  KIMI_MODEL: z.string().optional(),
  KIMI_TIMEOUT_MS: z.string().optional(),
  KIMI_TEMPERATURE: z.string().optional(),
})

router.put('/', async (req: Request, res: Response) => {
  const body = UpdateSchema.safeParse(req.body)
  if (!body.success) throw new ValidationError(body.error.message)

  const updates = body.data
  const userId = req.user!.userId

  if (updates.KIMI_API_KEY !== undefined && updates.KIMI_API_KEY.trim() !== '' && !isPlatformSettingsSecretConfigured()) {
    throw new ValidationError('未配置 PLATFORM_SETTINGS_SECRET，无法保存 KIMI_API_KEY。请在服务环境变量中设置该密钥后重试。')
  }

  const tasks: Array<Promise<void>> = []
  for (const [key, value] of Object.entries(updates)) {
    if (value === undefined) continue
    if (key === 'KIMI_API_KEY' && value.trim() === '') continue
    tasks.push(
      upsertPlatformSetting({
        key: key as any,
        value,
        updatedByUserId: userId,
      }),
    )
  }
  await Promise.all(tasks)

  // 立即生效：写入当前进程的 env，避免重启服务
  await applyPlatformSettingsToProcessEnv()

  const items = await listPlatformSettingsMasked()
  res.json({ success: true, data: { items } })
})

export default router

