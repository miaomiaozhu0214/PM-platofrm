import crypto from 'crypto'
import { prisma } from '../utils/prisma'

export type PlatformSettingKey =
  | 'KIMI_API_KEY'
  | 'KIMI_BASE_URL'
  | 'KIMI_MODEL'
  | 'KIMI_TIMEOUT_MS'
  | 'KIMI_TEMPERATURE'

type SettingRow = {
  key: string
  value: string
  isSecret: boolean
  updatedBy: string | null
  updatedAt: Date
  createdAt: Date
}

const SECRET_ENV = 'PLATFORM_SETTINGS_SECRET'

// 启动后内存缓存（用于同步读取，避免在 kimi.service.ts 里引入 async 初始化）
const cache = new Map<string, { value: string; isSecret: boolean }>()
let cacheLoadedAt: Date | null = null

function getSecretKey(): Buffer {
  const raw = process.env[SECRET_ENV]
  if (!raw) {
    throw new Error(`缺少 ${SECRET_ENV}，无法保存/读取敏感平台参数`)
  }
  // 允许直接给 32 字节 base64；否则用 sha256 派生固定长度 key
  try {
    const buf = Buffer.from(raw, 'base64')
    if (buf.length === 32) return buf
  } catch {
    // ignore
  }
  return crypto.createHash('sha256').update(raw).digest()
}

export function isPlatformSettingsSecretConfigured(): boolean {
  return Boolean(process.env[SECRET_ENV])
}

function encryptSecret(plain: string): string {
  const key = getSecretKey()
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
  const ciphertext = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${ciphertext.toString('base64')}`
}

function decryptSecret(payload: string): string {
  const key = getSecretKey()
  const [ver, ivB64, tagB64, ctB64] = String(payload || '').split(':')
  if (ver !== 'v1' || !ivB64 || !tagB64 || !ctB64) {
    throw new Error('敏感参数密文格式不正确')
  }
  const iv = Buffer.from(ivB64, 'base64')
  const tag = Buffer.from(tagB64, 'base64')
  const ct = Buffer.from(ctB64, 'base64')
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv)
  decipher.setAuthTag(tag)
  const plain = Buffer.concat([decipher.update(ct), decipher.final()])
  return plain.toString('utf8')
}

export function isSecretKey(key: string): boolean {
  return key === 'KIMI_API_KEY'
}

export async function listPlatformSettingsMasked(): Promise<
  Array<{ key: string; value: string | null; isSecret: boolean; updatedAt: Date; updatedBy: string | null }>
> {
  const rows = (await prisma.platformSetting.findMany({
    orderBy: { key: 'asc' },
  })) as SettingRow[]

  return rows.map((r) => ({
    key: r.key,
    isSecret: r.isSecret,
    updatedAt: r.updatedAt,
    updatedBy: r.updatedBy,
    value: r.isSecret ? (r.value ? '********' : null) : r.value,
  }))
}

export async function getPlatformSettingPlain(key: string): Promise<string | null> {
  const row = await prisma.platformSetting.findUnique({ where: { key } })
  if (!row) return null
  if (!row.isSecret) return row.value
  return decryptSecret(row.value)
}

export function getPlatformSettingFromCache(key: PlatformSettingKey): string | null {
  const hit = cache.get(key)
  return hit?.value ?? null
}

export function getPlatformSettingsCacheLoadedAt(): Date | null {
  return cacheLoadedAt
}

export async function upsertPlatformSetting(params: {
  key: PlatformSettingKey
  value: string
  updatedByUserId: string
}): Promise<void> {
  const secret = isSecretKey(params.key)
  const stored = secret ? encryptSecret(params.value) : params.value
  await prisma.platformSetting.upsert({
    where: { key: params.key },
    create: {
      key: params.key,
      value: stored,
      isSecret: secret,
      updatedBy: params.updatedByUserId,
    },
    update: {
      value: stored,
      isSecret: secret,
      updatedBy: params.updatedByUserId,
    },
  })
}

export async function applyPlatformSettingsToProcessEnv(): Promise<void> {
  const keys: PlatformSettingKey[] = ['KIMI_API_KEY', 'KIMI_BASE_URL', 'KIMI_MODEL', 'KIMI_TIMEOUT_MS', 'KIMI_TEMPERATURE']
  cache.clear()
  for (const k of keys) {
    try {
      const v = await getPlatformSettingPlain(k)
      if (v && v.trim()) {
        process.env[k] = v.trim()
        cache.set(k, { value: v.trim(), isSecret: isSecretKey(k) })
      }
    } catch {
      // 若缺密钥或密文损坏，跳过（避免影响服务启动）
    }
  }
  cacheLoadedAt = new Date()
}

