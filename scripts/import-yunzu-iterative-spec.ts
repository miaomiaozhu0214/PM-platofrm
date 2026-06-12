/**
 * 询比价等迭代需求说明书：Chat 内一次性导入（增量、预览、融合、写库）
 *
 * 用法：
 *   npx ts-node --transpile-only scripts/import-yunzu-iterative-spec.ts \
 *     --doc Doc-spec/产品需求规格说明书-云租-询比价-V1.2.docx \
 *     --product-line 云租 --dry-run
 *
 *   npx ts-node --transpile-only scripts/import-yunzu-iterative-spec.ts \
 *     --doc Doc-spec/产品需求规格说明书-云租-询比价-V1.2.docx \
 *     --product-line 云租 --commit \
 *     --plan Doc-spec/out/yunzu-xbj-v12/import-plan.json
 *
 *   npx ts-node --transpile-only scripts/import-yunzu-iterative-spec.ts \
 *     --commit --plan Doc-spec/out/yunzu-xbj-v12/import-plan.json \
 *     --resolve Doc-spec/out/yunzu-xbj-v12/resolve-mapping.json
 */
import 'dotenv/config'
import fs from 'fs'
import path from 'path'
import OpenAI from 'openai'
import {
  PrismaClient,
  FeatureContentBlockType,
  FeatureStatus,
  FeatureType,
  DocumentStatus,
} from '@prisma/client'
import { preprocessDocument } from '../src/services/documentPreprocess.service'
import { applyPlatformSettingsToProcessEnv } from '../src/services/platformSettings.service'
import {
  extractEmbeddedFieldTables,
  fieldListRowsToStorageMetadata,
  normalizeFieldListMarkdown,
  parseYunzuFieldTableMarkdown,
} from '../src/utils/fieldListContent'
import { execSync } from 'child_process'

const prisma = new PrismaClient()

const DEFAULT_DOC = path.resolve(__dirname, '../Doc-spec/产品需求规格说明书-云租-询比价-V1.2.docx')
const DEFAULT_OUT_DIR = path.resolve(__dirname, '../Doc-spec/out/yunzu-xbj-v12')
const FUSE_PROMPT_PATH = path.resolve(__dirname, 'prompts/fuse-content.txt')

const PLATFORM_MAP: Record<string, string> = {
  前台web: '云租前台',
  '前台(web)': '云租前台',
  PC功能: '云租前台',
  前台APP: '云租APP',
  '前台(App)': '云租APP',
  APP功能: '云租APP',
  后台功能: '云租后台',
}

const SUBSECTION_BLOCK: Record<string, FeatureContentBlockType> = {
  功能概述: FeatureContentBlockType.overview,
  流程说明: FeatureContentBlockType.rule,
  界面原型: FeatureContentBlockType.screenshot,
  页面原型: FeatureContentBlockType.screenshot,
  业务逻辑: FeatureContentBlockType.rule,
  页面字段: FeatureContentBlockType.field,
  关联关系: FeatureContentBlockType.rule,
  状态图: FeatureContentBlockType.rule,
  异常流程: FeatureContentBlockType.rule,
  后置流程: FeatureContentBlockType.rule,
  调整说明: FeatureContentBlockType.overview,
  变更内容: FeatureContentBlockType.rule,
  原型界面: FeatureContentBlockType.screenshot,
}

/** 文档功能名 → 功能库标准名 */
const FEATURE_NAME_ALIASES: Record<string, string> = {
  工作台: '操作台',
  登录: '登录页',
  比价列表: '比价管理',
}

/** 解析名在库中无精确路径时，按平台尝试的叶子名回退 */
const LEAF_FALLBACK_ALIASES: Record<string, string[]> = {
  登录页: ['登录'],
  工作量结算单列表: ['工作量结算单'],
  企业用户管理: ['用户管理'],
}

/** 正文中常嵌入字段表的小节（无独立「页面字段」） */
const SUBSECTIONS_WITH_EMBEDDED_FIELDS = new Set([
  '业务逻辑',
  '异常流程',
  '后置流程',
  '状态图',
  '流程说明',
  '关联关系',
  '变更内容',
  '调整说明',
])

/** 标题含这些词时倾向匹配已有功能并做融合 */
const MODIFY_TITLE_HINTS = /调整|新增字段|变更|修改|优化/

const KEYWORD_MATCH: Record<string, { platform: string; candidates: string[] }> = {
  首页调整: { platform: '云租前台', candidates: ['操作台', '登录页'] },
  首页及操作台调整: { platform: '云租APP', candidates: ['操作台'] },
  设备信息新增字段: { platform: '云租APP', candidates: ['设备管理', '设备详情', '新增/编辑设备'] },
}

/** 无歧义时默认解析目标（可被 --resolve 覆盖）；值可为叶子名或「父 > 子」路径 */
const DEFAULT_RESOLVE: Record<string, string> = {
  首页调整: '操作台',
  首页及操作台调整: '操作台',
  设备信息新增字段: '设备管理',
  登录: '登录',
  企业实名认证: '操作台 > 实名认证',
  企业用户管理: '用户管理',
  设备详情: '设备管理 > 设备详情',
  分配机手: '合同管理 > 分配机手',
  合同详情: '合同管理 > 合同详情',
  工作量结算单列表: '工作量结算单',
}

type ContentUpdate = {
  blockType: FeatureContentBlockType
  operation: 'append' | 'replace'
  title: string | null
  content: string
  metadata?: Record<string, unknown>
}

type ParsedFeature = {
  id: string
  sourceTitle: string
  path: string[]
  name: string
  description: string
  sectionMarkdown: string
  contentUpdates: ContentUpdate[]
  isCrossCutting: boolean
  isNewFeature: boolean
}

type MatchCandidate = {
  featureId: string
  path: string[]
  name: string
  score: number
}

export type PlanItem = {
  id: string
  sourceTitle: string
  path: string[]
  name: string
  changeType: 'added' | 'modified'
  description: string
  contentUpdates: ContentUpdate[]
  incomingSectionMarkdown: string
  targetFeatureId?: string
  targetPath?: string[]
  matchType: 'exact' | 'keyword' | 'manual' | 'leaf' | 'none'
  requiresManualSelection: boolean
  matchCandidates: MatchCandidate[]
  changeSummary?: string
  fused: boolean
}

type ImportPlan = {
  productLineId: string
  productLineName: string
  docPath: string
  docId?: string
  generatedAt: string
  items: PlanItem[]
}

type DbFeature = {
  id: string
  name: string
  parentId: string | null
  description: string | null
  contentBlocks: Array<{
    id: string
    type: FeatureContentBlockType
    title: string | null
    content: string
    metadata: unknown
  }>
}

const MARKDOWN_IMAGE_RE = /!\[[^\]]*\]\(([^)]+)\)/g

function extractMarkdownImageUrls(text: string): string[] {
  const urls: string[] = []
  for (const match of text.matchAll(MARKDOWN_IMAGE_RE)) {
    const url = match[1].trim().replace(/^["']|["']$/g, '')
    if (url) urls.push(url)
  }
  return urls
}

function stripMarkdownImages(text: string): string {
  return text.replace(MARKDOWN_IMAGE_RE, '').trim()
}

function trimContent(text: string): string {
  const t = text.trim()
  if (!t || t === '无') return ''
  return t
}

function parseFeatureTitle(title: string): { baseName: string; variant: string | null; isNewFeature: boolean } {
  if (/[（(]新增功能[）)]/.test(title)) {
    const baseName = title.replace(/[（(]新增功能[）)]/g, '').trim()
    const normalized = FEATURE_NAME_ALIASES[baseName] || baseName
    return { baseName: normalized, variant: null, isNewFeature: true }
  }
  const m = title.match(/^(.+?)[（(](.+)[）)]$/)
  if (m) {
    const baseName = FEATURE_NAME_ALIASES[m[1].trim()] || m[1].trim()
    return { baseName, variant: m[2].trim(), isNewFeature: false }
  }
  const baseName = FEATURE_NAME_ALIASES[title.trim()] || title.trim()
  return { baseName, variant: null, isNewFeature: false }
}

function buildFeaturePath(platform: string, title: string): string[] {
  const { baseName, variant } = parseFeatureTitle(title)
  if (variant) return [platform, baseName, variant]
  return [platform, baseName]
}

function parseArgs() {
  const docIdx = process.argv.indexOf('--doc')
  const plIdx = process.argv.indexOf('--product-line')
  const planIdx = process.argv.indexOf('--plan')
  const resolveIdx = process.argv.indexOf('--resolve')
  return {
    dryRun: process.argv.includes('--dry-run'),
    commit: process.argv.includes('--commit'),
    patchFields: process.argv.includes('--patch-fields'),
    forceFields: process.argv.includes('--force-fields'),
    skipFuse: process.argv.includes('--skip-fuse'),
    docPath: docIdx >= 0 ? path.resolve(process.argv[docIdx + 1]) : DEFAULT_DOC,
    productLineName: plIdx >= 0 ? process.argv[plIdx + 1] : '云租',
    outDir: (() => {
      const idx = process.argv.indexOf('--out-dir')
      return idx >= 0 ? path.resolve(process.argv[idx + 1]) : DEFAULT_OUT_DIR
    })(),
    planPath: (() => {
      const planIdx = process.argv.indexOf('--plan')
      const outIdx = process.argv.indexOf('--out-dir')
      const outDir = outIdx >= 0 ? path.resolve(process.argv[outIdx + 1]) : DEFAULT_OUT_DIR
      return planIdx >= 0 ? path.resolve(process.argv[planIdx + 1]) : path.join(outDir, 'import-plan.json')
    })(),
    resolvePath: (() => {
      const resolveIdx = process.argv.indexOf('--resolve')
      const outIdx = process.argv.indexOf('--out-dir')
      const outDir = outIdx >= 0 ? path.resolve(process.argv[outIdx + 1]) : DEFAULT_OUT_DIR
      return resolveIdx >= 0 ? path.resolve(process.argv[resolveIdx + 1]) : path.join(outDir, 'resolve-mapping.json')
    })(),
  }
}

function pushFieldBlock(feature: ParsedFeature, title: string, markdown: string) {
  const normalized = normalizeFieldListMarkdown(markdown)
  if (!normalized) return
  const rows = parseYunzuFieldTableMarkdown(normalized)
  const { groups } = fieldListRowsToStorageMetadata(rows)
  const displayTitle = title || '字段清单'
  feature.contentUpdates.push({
    blockType: FeatureContentBlockType.field,
    operation: 'append',
    title: displayTitle,
    content: normalized,
    metadata: groups.length > 0 ? { fieldGroups: groups, embeddedIn: 'rule' } : { embeddedIn: 'rule' },
  })
}

function pushRuleWithEmbeddedFields(
  feature: ParsedFeature,
  subsection: string | null,
  content: string,
) {
  const { ruleText, fieldSections } = extractEmbeddedFieldTables(content)
  if (ruleText) {
    feature.contentUpdates.push({
      blockType: FeatureContentBlockType.rule,
      operation: 'append',
      title: subsection,
      content: ruleText,
    })
  }
  fieldSections.forEach((sec, index) => {
    const title =
      sec.title ||
      (fieldSections.length > 1 ? `字段清单 ${index + 1}` : '字段清单')
    pushFieldBlock(feature, title, sec.markdown)
  })
}

function pushContentUpdate(
  feature: ParsedFeature,
  subsection: string | null,
  content: string,
) {
  if (!content) return

  if (subsection && SUBSECTION_BLOCK[subsection]) {
    const blockType = SUBSECTION_BLOCK[subsection]
    if (blockType === FeatureContentBlockType.screenshot) {
      const imageUrls = extractMarkdownImageUrls(content)
      if (imageUrls.length > 0) {
        imageUrls.forEach((url, index) => {
          feature.contentUpdates.push({
            blockType,
            operation: 'append',
            title: imageUrls.length > 1 ? `${subsection} ${index + 1}` : subsection,
            content: url,
          })
        })
        return
      }
      const captionOnly = stripMarkdownImages(content)
      if (captionOnly) {
        feature.contentUpdates.push({
          blockType: FeatureContentBlockType.overview,
          operation: 'append',
          title: subsection,
          content: captionOnly,
        })
      }
      return
    }
    if (blockType === FeatureContentBlockType.field) {
      pushFieldBlock(feature, subsection, content)
      return
    }
    if (blockType === FeatureContentBlockType.rule && subsection && SUBSECTIONS_WITH_EMBEDDED_FIELDS.has(subsection)) {
      pushRuleWithEmbeddedFields(feature, subsection, content)
      return
    }
    feature.contentUpdates.push({
      blockType,
      operation: 'append',
      title: subsection,
      content,
    })
    return
  }

  feature.contentUpdates.push({
    blockType: FeatureContentBlockType.overview,
    operation: 'append',
    title: subsection || '说明',
    content,
  })
}

function parseXbjMarkdown(md: string): ParsedFeature[] {
  const lines = md.split(/\r?\n/)
  const features: ParsedFeature[] = []
  let inFunctionalReq = false
  let currentPlatform: string | null = null
  let currentFeature: ParsedFeature | null = null
  let currentSubsection: string | null = null
  let buffer: string[] = []
  let sectionLines: string[] = []
  let crossCutting = false
  let featureSeq = 0

  const flushSubsection = () => {
    if (!currentFeature) {
      buffer = []
      return
    }
    pushContentUpdate(currentFeature, currentSubsection, trimContent(buffer.join('\n')))
    buffer = []
  }

  const flushFeature = () => {
    flushSubsection()
    if (!currentFeature) return
    if (currentFeature.contentUpdates.length === 0) {
      currentFeature.contentUpdates.push({
        blockType: FeatureContentBlockType.overview,
        operation: 'append',
        title: '功能概述',
        content: currentFeature.description,
      })
    }
    currentFeature.sectionMarkdown = sectionLines.join('\n').trim()
    features.push(currentFeature)
    currentFeature = null
    currentSubsection = null
    sectionLines = []
    crossCutting = false
  }

  const startFeature = (platform: string, title: string, isOther = false) => {
    flushFeature()
    featureSeq += 1
    const pathSegs = isOther
      ? ['云租公共', '其他', title]
      : buildFeaturePath(platform, title)
    const leafName = pathSegs[pathSegs.length - 1]
    const { isNewFeature } = parseFeatureTitle(title)
    currentFeature = {
      id: `f-${String(featureSeq).padStart(3, '0')}`,
      sourceTitle: title,
      path: pathSegs,
      name: leafName,
      description: title,
      sectionMarkdown: '',
      contentUpdates: [],
      isCrossCutting: isOther,
      isNewFeature,
    }
    sectionLines = [`### ${title}`]
  }

  for (const line of lines) {
    if (line.startsWith('# 功能需求说明')) {
      inFunctionalReq = true
      currentPlatform = null
      continue
    }

    const h2 = line.match(/^## (.+)$/)
    const h3 = line.match(/^### (.+)$/)
    const h4 = line.match(/^#### (.+)$/)

    if (!inFunctionalReq) continue

    if (h2) {
      const title = h2[1].trim()
      if (PLATFORM_MAP[title]) {
        flushFeature()
        currentPlatform = PLATFORM_MAP[title]
        crossCutting = false
        continue
      }
      if (title === '其他') {
        flushFeature()
        currentPlatform = null
        crossCutting = true
        continue
      }
    }

    if (crossCutting && h3) {
      startFeature('', h3[1].trim(), true)
      continue
    }

    if (currentPlatform && h3) {
      startFeature(currentPlatform, h3[1].trim())
      continue
    }

    if (currentFeature && h4) {
      flushSubsection()
      currentSubsection = h4[1].trim()
      sectionLines.push(line)
      continue
    }

    if (currentFeature) {
      sectionLines.push(line)
      buffer.push(line)
    }
  }

  flushFeature()
  return features
}

function buildPathIndex(features: DbFeature[]) {
  const byId = new Map(features.map((f) => [f.id, f]))
  const pathOf = (f: DbFeature): string[] => {
    const segs: string[] = []
    let cur: DbFeature | undefined = f
    while (cur) {
      segs.unshift(cur.name)
      cur = cur.parentId ? byId.get(cur.parentId) : undefined
    }
    return segs
  }
  const exact = new Map<string, DbFeature>()
  const byLeaf = new Map<string, DbFeature[]>()
  for (const f of features) {
    const p = pathOf(f)
    exact.set(p.join('>'), f)
    const leaf = p[p.length - 1]
    if (!byLeaf.has(leaf)) byLeaf.set(leaf, [])
    byLeaf.get(leaf)!.push(f)
  }
  return { pathOf, exact, byLeaf, byId }
}

/** resolve 值为叶子名，或「父模块 > 子功能」相对路径 */
function findByResolveTarget(
  targetSpec: string,
  platform: string,
  index: ReturnType<typeof buildPathIndex>,
): DbFeature | undefined {
  const spec = targetSpec.trim()
  if (spec.includes('>')) {
    const suffix = spec.split('>').map((s) => s.trim())
    let best: DbFeature | undefined
    let bestLen = 0
    for (const f of [...index.byId.values()]) {
      const p = index.pathOf(f)
      if (p[0] !== platform) continue
      if (p.length < suffix.length + 1) continue
      const tail = p.slice(-suffix.length)
      if (tail.join('>') !== suffix.join('>')) continue
      if (p.length > bestLen) {
        best = f
        bestLen = p.length
      }
    }
    return best
  }
  const list = index.byLeaf.get(spec) || []
  return list.find((f) => index.pathOf(f)[0] === platform)
}

function findUniqueLeafOnPlatform(
  leafNames: string[],
  platform: string,
  index: ReturnType<typeof buildPathIndex>,
): DbFeature | undefined {
  let found: DbFeature | undefined
  for (const leaf of leafNames) {
    const list = (index.byLeaf.get(leaf) || []).filter((f) => index.pathOf(f)[0] === platform)
    if (list.length === 1) {
      if (found && found.id !== list[0].id) return undefined
      found = list[0]
    } else if (list.length > 1) {
      return undefined
    }
  }
  return found
}

function matchFeature(
  parsed: ParsedFeature,
  index: ReturnType<typeof buildPathIndex>,
  resolveMap: Record<string, string>,
): Omit<PlanItem, 'contentUpdates' | 'incomingSectionMarkdown' | 'fused'> & {
  contentUpdates: ContentUpdate[]
  incomingSectionMarkdown: string
} {
  if (parsed.isNewFeature) {
    return {
      id: parsed.id,
      sourceTitle: parsed.sourceTitle,
      path: parsed.path,
      name: parsed.name,
      changeType: 'added',
      description: parsed.description,
      contentUpdates: parsed.contentUpdates.map((u) => ({ ...u, operation: 'append' as const })),
      incomingSectionMarkdown: parsed.sectionMarkdown,
      matchType: 'none',
      requiresManualSelection: false,
      matchCandidates: [],
      fused: false,
    }
  }

  const pathKey = parsed.path.join('>')
  const platform = parsed.path[0]
  let target: DbFeature | undefined = index.exact.get(pathKey)
  let matchType: PlanItem['matchType'] = target ? 'exact' : 'none'
  const candidates: MatchCandidate[] = []

  if (!target) {
    const fallbacks = LEAF_FALLBACK_ALIASES[parsed.name] || []
    const leafHit = findUniqueLeafOnPlatform([parsed.name, ...fallbacks], platform, index)
    if (leafHit) {
      target = leafHit
      matchType = 'leaf'
    }
  }

  const keywordRule = KEYWORD_MATCH[parsed.sourceTitle]
  if (!target && keywordRule) {
    for (const name of keywordRule.candidates) {
      const list = index.byLeaf.get(name) || []
      for (const f of list) {
        const p = index.pathOf(f)
        if (p[0] !== keywordRule.platform) continue
        candidates.push({ featureId: f.id, path: p, name: f.name, score: 0.85 })
      }
    }
  }

  if (!target && MODIFY_TITLE_HINTS.test(parsed.sourceTitle)) {
    for (const f of [...index.byId.values()]) {
      const p = index.pathOf(f)
      if (p.length < 2) continue
      const leaf = p[p.length - 1]
      if (parsed.sourceTitle.includes(leaf) || leaf.includes(parsed.sourceTitle.replace(/调整|新增字段/g, ''))) {
        candidates.push({ featureId: f.id, path: p, name: f.name, score: 0.6 })
      }
    }
  }

  candidates.sort((a, b) => b.score - a.score)

  const manualSpec =
    resolveMap[parsed.sourceTitle] ||
    resolveMap[parsed.name] ||
    DEFAULT_RESOLVE[parsed.sourceTitle] ||
    DEFAULT_RESOLVE[parsed.name]
  if (!target && manualSpec) {
    target = findByResolveTarget(manualSpec, platform, index)
    if (target) matchType = 'manual'
  }

  if (!target && candidates.length === 1) {
    target = index.byId.get(candidates[0].featureId)
    matchType = 'keyword'
  }

  if (!target && candidates.length > 1 && !manualName) {
    return {
      id: parsed.id,
      sourceTitle: parsed.sourceTitle,
      path: parsed.path,
      name: parsed.name,
      changeType: 'added',
      description: parsed.description,
      contentUpdates: parsed.contentUpdates.map((u) => ({ ...u, operation: 'append' as const })),
      incomingSectionMarkdown: parsed.sectionMarkdown,
      matchType: 'none',
      requiresManualSelection: true,
      matchCandidates: candidates,
      fused: false,
    }
  }

  if (target) {
    return {
      id: parsed.id,
      sourceTitle: parsed.sourceTitle,
      path: parsed.path,
      name: parsed.name,
      changeType: 'modified',
      description: parsed.description,
      contentUpdates: parsed.contentUpdates,
      incomingSectionMarkdown: parsed.sectionMarkdown,
      targetFeatureId: target.id,
      targetPath: index.pathOf(target),
      matchType,
      requiresManualSelection: false,
      matchCandidates: candidates,
      fused: false,
    }
  }

  return {
    id: parsed.id,
    sourceTitle: parsed.sourceTitle,
    path: parsed.path,
    name: parsed.name,
    changeType: 'added',
    description: parsed.description,
    contentUpdates: parsed.contentUpdates.map((u) => ({ ...u, operation: 'append' as const })),
    incomingSectionMarkdown: parsed.sectionMarkdown,
    matchType: 'none',
    requiresManualSelection: false,
    matchCandidates: candidates,
    fused: false,
  }
}

function getKimiClient(): OpenAI | null {
  const apiKey = process.env.KIMI_API_KEY
  if (!apiKey) return null
  return new OpenAI({
    apiKey,
    baseURL: process.env.KIMI_BASE_URL || 'https://api.moonshot.cn/v1',
    timeout: Number(process.env.KIMI_TIMEOUT_MS || 120000),
  })
}

async function fuseContent(
  item: PlanItem,
  existingBlocks: DbFeature['contentBlocks'],
): Promise<{ changeSummary: string; blocks: ContentUpdate[] } | null> {
  const client = getKimiClient()
  if (!client) {
    console.warn(`[fuse] 跳过 ${item.sourceTitle}：未配置 KIMI_API_KEY`)
    return null
  }

  const systemPrompt = fs.readFileSync(FUSE_PROMPT_PATH, 'utf8')
  const userPayload = {
    featureName: item.name,
    featurePath: item.path.join(' > '),
    existingBlocks: existingBlocks.map((b) => ({
      type: b.type,
      title: b.title,
      content: b.content.slice(0, 8000),
    })),
    incomingSection: item.incomingSectionMarkdown.slice(0, 12000),
  }

  const model = process.env.KIMI_MODEL || 'kimi-k2.5'
  const tempRaw = process.env.KIMI_TEMPERATURE
  const temperature = tempRaw ? Number(tempRaw) : 1
  const response = await client.chat.completions.create({
    model,
    temperature: Number.isFinite(temperature) ? temperature : 1,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: JSON.stringify(userPayload, null, 2) },
    ],
  })

  const raw = response.choices[0]?.message?.content?.trim() || ''
  const jsonText = raw.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim()
  let parsed: { changeSummary?: string; blocks?: Array<{ blockType: string; title?: string; content: string }> }
  try {
    parsed = JSON.parse(jsonText)
  } catch {
    console.warn(`[fuse] JSON 解析失败: ${item.sourceTitle}`, raw.slice(0, 200))
    return null
  }

  const blocks: ContentUpdate[] = (parsed.blocks || []).map((b) => {
    const t = (b.blockType || 'rule') as FeatureContentBlockType
    let blockType = FeatureContentBlockType.rule
    if (t === 'overview' || t === 'screenshot' || t === 'field' || t === 'api') {
      blockType = t as FeatureContentBlockType
    }
    let metadata: Record<string, unknown> | undefined
    if (blockType === FeatureContentBlockType.field) {
      const normalized = normalizeFieldListMarkdown(b.content)
      const rows = parseYunzuFieldTableMarkdown(normalized)
      const { groups } = fieldListRowsToStorageMetadata(rows)
      if (groups.length > 0) metadata = { fieldGroups: groups }
      return {
        blockType,
        operation: 'replace' as const,
        title: b.title || '页面字段',
        content: normalized,
        metadata,
      }
    }
    return {
      blockType,
      operation: 'replace' as const,
      title: b.title || null,
      content: b.content,
    }
  })

  return {
    changeSummary: parsed.changeSummary || '已融合迭代文档与现有库内容',
    blocks,
  }
}

function blockTypeLabel(type: FeatureContentBlockType): string {
  if (type === FeatureContentBlockType.rule) return '规则说明'
  if (type === FeatureContentBlockType.field) return '字段清单'
  if (type === FeatureContentBlockType.api) return '接口'
  if (type === FeatureContentBlockType.screenshot) return '效果图'
  return '概述'
}

function writePreview(plan: ImportPlan, outDir: string) {
  const added = plan.items.filter((i) => i.changeType === 'added')
  const modified = plan.items.filter((i) => i.changeType === 'modified')
  const ambiguous = plan.items.filter((i) => i.requiresManualSelection)

  const lines: string[] = [
    '# 迭代需求导入预览',
    '',
    `- 产品线：${plan.productLineName}`,
    `- 源文档：${plan.docPath}`,
    `- 生成时间：${plan.generatedAt}`,
    '',
    '## 统计',
    '',
    `| 类型 | 数量 |`,
    `|------|------|`,
    `| 新增 | ${added.length} |`,
    `| 修改（融合） | ${modified.length} |`,
    `| 待人工选型 | ${ambiguous.length} |`,
    '',
  ]

  if (ambiguous.length > 0) {
    lines.push('## 待选型（请编辑 resolve-mapping.json 后重跑 --dry-run 或 --commit）', '')
    for (const a of ambiguous) {
      lines.push(`### ${a.sourceTitle}`)
      lines.push(`- 解析路径：\`${a.path.join(' > ')}\``)
      lines.push('- 候选：')
      for (const c of a.matchCandidates) {
        lines.push(`  - ${c.name} (\`${c.path.join(' > ')}\`) score=${c.score}`)
      }
      lines.push('')
    }
  }

  lines.push('## 新增功能', '')
  for (const a of added) {
    lines.push(`- **${a.path.join(' > ')}**（${a.contentUpdates.length} 个内容块）`)
  }

  lines.push('', '## 修改功能（融合）', '')
  for (const m of modified) {
    lines.push(`### ${m.sourceTitle}`)
    lines.push(`- 目标：\`${(m.targetPath || []).join(' > ')}\` (${m.matchType})`)
    lines.push(`- 摘要：${m.changeSummary || '（未融合）'}`)
    lines.push('')
  }

  fs.writeFileSync(path.join(outDir, 'preview.md'), lines.join('\n'), 'utf8')
}

async function buildPlan(
  productLineId: string,
  productLineName: string,
  docPath: string,
  markdown: string,
  dbFeatures: DbFeature[],
  resolveMap: Record<string, string>,
  skipFuse: boolean,
  outDir: string,
): Promise<ImportPlan> {
  const parsed = parseXbjMarkdown(markdown)
  const index = buildPathIndex(dbFeatures)
  const items: PlanItem[] = []

  for (const p of parsed) {
    const matched = matchFeature(p, index, resolveMap)
    let item: PlanItem = { ...matched, fused: false }

    if (item.changeType === 'modified' && item.targetFeatureId && !skipFuse) {
      const existing = dbFeatures.find((f) => f.id === item.targetFeatureId)!
      const fusionDir = path.join(outDir, 'fusion')
      fs.mkdirSync(fusionDir, { recursive: true })

      const fused = await fuseContent(item, existing.contentBlocks)
      if (fused) {
        item.changeSummary = fused.changeSummary
        item.contentUpdates = fused.blocks
        item.fused = true
        const slug = item.id
        fs.writeFileSync(
          path.join(fusionDir, `${slug}-existing.md`),
          existing.contentBlocks.map((b) => `## ${b.title || b.type}\n\n${b.content}`).join('\n\n---\n\n'),
          'utf8',
        )
        fs.writeFileSync(path.join(fusionDir, `${slug}-incoming.md`), item.incomingSectionMarkdown, 'utf8')
        fs.writeFileSync(
          path.join(fusionDir, `${slug}-fused.md`),
          fused.blocks.map((b) => `## ${b.title || b.blockType}\n\n${b.content}`).join('\n\n---\n\n'),
          'utf8',
        )
        console.log(`[fuse] OK ${item.sourceTitle} → ${(item.targetPath || []).join(' > ')}`)
      }
    }

    items.push(item)
  }

  return {
    productLineId,
    productLineName,
    docPath,
    generatedAt: new Date().toISOString(),
    items,
  }
}

async function applyAdded(
  tx: Parameters<Parameters<PrismaClient['$transaction']>[0]>[0],
  productLineId: string,
  docId: string,
  docName: string,
  item: PlanItem,
) {
  const nextOrder = async (parentId: string | null) => {
    const last = await tx.feature.findFirst({
      where: { productLineId, parentId, status: { not: FeatureStatus.deleted } },
      orderBy: { order: 'desc' },
      select: { order: true },
    })
    return (last?.order ?? -1) + 1
  }

  let parentId: string | null = null
  let featureId: string | null = null

  for (let i = 0; i < item.path.length; i += 1) {
    const segment = item.path[i]
    const existing = await tx.feature.findFirst({
      where: { productLineId, parentId, name: segment, status: { not: FeatureStatus.deleted } },
    })
    if (existing) {
      parentId = existing.id
      featureId = existing.id
      continue
    }

    const isLeaf = i === item.path.length - 1
    const created = await tx.feature.create({
      data: {
        productLineId,
        parentId,
        name: segment,
        description: isLeaf ? item.description : undefined,
        type: isLeaf ? FeatureType.feature : FeatureType.module,
        status: FeatureStatus.added,
        order: await nextOrder(parentId),
      },
    })
    await tx.featureHistory.create({
      data: {
        featureId: created.id,
        docId,
        docName,
        type: FeatureStatus.added,
        description: isLeaf ? item.description : `模块「${segment}」`,
      },
    })
    parentId = created.id
    featureId = created.id
  }

  if (!featureId) return

  for (const update of item.contentUpdates) {
    const latest = await tx.featureContentBlock.findFirst({
      where: { featureId, type: update.blockType },
      orderBy: { order: 'desc' },
      select: { order: true },
    })
    await tx.featureContentBlock.create({
      data: {
        featureId,
        type: update.blockType,
        title: update.title || blockTypeLabel(update.blockType),
        content: update.content,
        sourceDocId: docId,
        order: (latest?.order ?? -1) + 1,
        metadata: {
          source: 'yunzu_iterative_spec_import',
          changeType: 'added',
          ...(update.metadata || {}),
        },
      },
    })
  }
}

async function applyModified(
  tx: Parameters<Parameters<PrismaClient['$transaction']>[0]>[0],
  docId: string,
  docName: string,
  item: PlanItem,
) {
  if (!item.targetFeatureId) throw new Error(`modified 项缺少 targetFeatureId: ${item.sourceTitle}`)

  const types = [...new Set(item.contentUpdates.map((u) => u.blockType))]
  await tx.featureContentBlock.deleteMany({
    where: { featureId: item.targetFeatureId, type: { in: types } },
  })

  let order = 0
  for (const update of item.contentUpdates) {
    await tx.featureContentBlock.create({
      data: {
        featureId: item.targetFeatureId,
        type: update.blockType,
        title: update.title || blockTypeLabel(update.blockType),
        content: update.content,
        sourceDocId: docId,
        order,
        metadata: {
          source: 'yunzu_iterative_spec_import',
          changeType: 'modified',
          fused: true,
          changeSummary: item.changeSummary,
          ...(update.metadata || {}),
        },
      },
    })
    order += 1
  }

  await tx.feature.update({
    where: { id: item.targetFeatureId },
    data: {
      description: item.description,
      status: FeatureStatus.modified,
    },
  })

  await tx.featureHistory.create({
    data: {
      featureId: item.targetFeatureId,
      docId,
      docName,
      type: FeatureStatus.modified,
      description: item.changeSummary || `迭代融合：${item.sourceTitle}`,
    },
  })
}

async function findFeatureIdByPath(
  productLineId: string,
  pathSegs: string[],
): Promise<string | null> {
  let parentId: string | null = null
  let lastId: string | null = null
  for (const segment of pathSegs) {
    const row = await prisma.feature.findFirst({
      where: {
        productLineId,
        parentId,
        name: segment,
        status: { not: FeatureStatus.deleted },
      },
      select: { id: true },
    })
    if (!row) return null
    parentId = row.id
    lastId = row.id
  }
  return lastId
}

async function findFeatureIdByPathOrResolve(
  productLineId: string,
  pathSegs: string[],
  sourceTitle: string,
  resolveMap: Record<string, string>,
): Promise<string | null> {
  const exact = await findFeatureIdByPath(productLineId, pathSegs)
  if (exact) return exact

  const platform = pathSegs[0]
  const mappedName = resolveMap[sourceTitle] || DEFAULT_RESOLVE[sourceTitle]
  if (!mappedName || !platform) return null

  const candidates = await prisma.feature.findMany({
    where: {
      productLineId,
      name: mappedName,
      status: { not: FeatureStatus.deleted },
    },
    select: { id: true, parentId: true },
  })
  for (const c of candidates) {
    const parent = c.parentId
      ? await prisma.feature.findUnique({ where: { id: c.parentId }, select: { name: true } })
      : null
    if (parent?.name === platform || (!parent && platform === pathSegs[0])) {
      return c.id
    }
    if (parent?.name === platform) return c.id
  }
  return candidates[0]?.id ?? null
}

async function patchEmbeddedFields(
  productLineId: string,
  docPath: string,
  force: boolean,
  resolveMap: Record<string, string>,
  outDir: string,
) {
  const mdPath = path.join(outDir, 'preprocessed.md')
  let markdown: string
  if (fs.existsSync(mdPath)) {
    markdown = fs.readFileSync(mdPath, 'utf8')
    console.log('[patch-fields] 使用缓存:', mdPath)
  } else {
    const docId = `xbj-patch-${Date.now()}`
    const result = await preprocessDocument(docId, docPath, 'docx')
    markdown = result.markdown
    fs.mkdirSync(outDir, { recursive: true })
    fs.writeFileSync(mdPath, markdown, 'utf8')
  }

  const parsed = parseXbjMarkdown(markdown)
  let patched = 0
  let skipped = 0

  for (const p of parsed) {
    const fieldUpdates = p.contentUpdates.filter((u) => u.blockType === FeatureContentBlockType.field)
    if (fieldUpdates.length === 0) continue

    const featureId = await findFeatureIdByPathOrResolve(
      productLineId,
      p.path,
      p.sourceTitle,
      resolveMap,
    )
    if (!featureId) {
      console.warn('[patch-fields] 未找到路径:', p.path.join(' > '), `(${p.sourceTitle})`)
      continue
    }

    const existingCount = await prisma.featureContentBlock.count({
      where: { featureId, type: FeatureContentBlockType.field },
    })
    if (existingCount > 0 && !force) {
      skipped += 1
      continue
    }

    if (force && existingCount > 0) {
      await prisma.featureContentBlock.deleteMany({
        where: { featureId, type: FeatureContentBlockType.field },
      })
    }

    let order = await prisma.featureContentBlock
      .findFirst({
        where: { featureId },
        orderBy: { order: 'desc' },
        select: { order: true },
      })
      .then((r) => (r?.order ?? -1) + 1)

    for (const update of fieldUpdates) {
      await prisma.featureContentBlock.create({
        data: {
          featureId,
          type: FeatureContentBlockType.field,
          title: update.title || '字段清单',
          content: update.content,
          order,
          metadata: {
            source: 'yunzu_iterative_spec_import',
            embeddedIn: 'rule',
            patch: true,
            ...(update.metadata || {}),
          },
        },
      })
      order += 1
    }
    console.log(`[patch-fields] ${p.path.join(' > ')}: +${fieldUpdates.length} 字段块`)
    patched += 1
  }

  console.log(`\n[patch-fields] 完成：处理 ${patched} 个功能，跳过 ${skipped} 个（已有字段表，用 --force-fields 覆盖）`)
}

async function commitPlan(plan: ImportPlan, docPath: string) {
  const ambiguous = plan.items.filter((i) => i.requiresManualSelection)
  if (ambiguous.length > 0) {
    throw new Error(
      `仍有 ${ambiguous.length} 项待选型，请编辑 resolve-mapping.json 后重新 --dry-run 生成 plan`,
    )
  }

  const modifiedWithoutFuse = plan.items.filter((i) => i.changeType === 'modified' && !i.fused)
  if (modifiedWithoutFuse.length > 0) {
    throw new Error(
      `有 ${modifiedWithoutFuse.length} 项 modified 未融合，请配置 KIMI_API_KEY 后重跑 --dry-run`,
    )
  }

  const pl = await prisma.productLine.findUnique({ where: { id: plan.productLineId } })
  if (!pl) throw new Error('产品线不存在')

  const doc = await prisma.document.create({
    data: {
      productLineId: plan.productLineId,
      projectName: '询比价V1.2迭代导入',
      jiraNumbers: [],
      fileName: path.basename(docPath),
      fileUrl: docPath,
      fileType: 'docx',
      fileSize: fs.statSync(docPath).size,
      status: DocumentStatus.success,
      preprocessStatus: 'completed',
      summary: '云租询比价 V1.2 迭代规格导入（Chat 脚本）',
    },
  })

  const added = plan.items.filter((i) => i.changeType === 'added')
  const modified = plan.items.filter((i) => i.changeType === 'modified')

  await prisma.$transaction(async (tx) => {
    for (const item of added) {
      await applyAdded(tx, plan.productLineId, doc.id, path.basename(docPath), item)
    }
    for (const item of modified) {
      await applyModified(tx, doc.id, path.basename(docPath), item)
    }
  })

  console.log('[commit] 完成')
  console.log('  新增:', added.length)
  console.log('  修改:', modified.length)
  console.log('  文档 ID:', doc.id)

  console.log('[hierarchy] 层级推断…')
  execSync(`npx ts-node --transpile-only scripts/reorganize-feature-hierarchy.ts ${plan.productLineName}`, {
    stdio: 'inherit',
    cwd: path.resolve(__dirname, '..'),
  })
}

async function main() {
  const args = parseArgs()

  if (!args.dryRun && !args.commit && !args.patchFields) {
    console.log('请使用 --dry-run | --commit --plan <path> | --patch-fields')
    process.exit(1)
  }

  fs.mkdirSync(args.outDir, { recursive: true })

  let resolveMap: Record<string, string> = {}
  if (fs.existsSync(args.resolvePath)) {
    resolveMap = JSON.parse(fs.readFileSync(args.resolvePath, 'utf8'))
  } else if (args.dryRun) {
    fs.writeFileSync(args.resolvePath, JSON.stringify(DEFAULT_RESOLVE, null, 2), 'utf8')
    resolveMap = { ...DEFAULT_RESOLVE }
    console.log('[resolve] 已写入默认映射:', args.resolvePath)
  }

  if (args.patchFields) {
    const pl = await prisma.productLine.findFirst({ where: { name: args.productLineName } })
    if (!pl) throw new Error(`未找到产品线：${args.productLineName}`)
    await patchEmbeddedFields(pl.id, args.docPath, args.forceFields, resolveMap, args.outDir)
    return
  }

  if (args.commit) {
    if (!fs.existsSync(args.planPath)) {
      throw new Error(`plan 不存在: ${args.planPath}，请先 --dry-run`)
    }
    const plan = JSON.parse(fs.readFileSync(args.planPath, 'utf8')) as ImportPlan
    await commitPlan(plan, args.docPath || plan.docPath)
    return
  }

  const pl = await prisma.productLine.findFirst({ where: { name: args.productLineName } })
  if (!pl) throw new Error(`未找到产品线：${args.productLineName}`)

  console.log('[preprocess]', args.docPath)
  const docId = `xbj-v12-${Date.now()}`
  const { markdown, warnings } = await preprocessDocument(docId, args.docPath, 'docx')
  if (warnings.length) console.log('[preprocess] warnings:', warnings.length)

  const mdOut = path.join(args.outDir, 'preprocessed.md')
  fs.writeFileSync(mdOut, markdown, 'utf8')

  const dbFeatures = await prisma.feature.findMany({
    where: { productLineId: pl.id, status: { not: FeatureStatus.deleted } },
    include: {
      contentBlocks: { orderBy: [{ order: 'asc' }, { createdAt: 'asc' }] },
    },
  }) as DbFeature[]

  await applyPlatformSettingsToProcessEnv()

  console.log('[parse] 构建 import plan…')
  const plan = await buildPlan(
    pl.id,
    pl.name,
    args.docPath,
    markdown,
    dbFeatures,
    resolveMap,
    args.skipFuse,
    args.outDir,
  )

  fs.writeFileSync(args.planPath, JSON.stringify(plan, null, 2), 'utf8')
  writePreview(plan, args.outDir)

  const added = plan.items.filter((i) => i.changeType === 'added').length
  const modified = plan.items.filter((i) => i.changeType === 'modified').length
  const ambiguous = plan.items.filter((i) => i.requiresManualSelection).length

  console.log('\n完成 dry-run')
  console.log('  解析条目:', plan.items.length)
  console.log('  新增:', added)
  console.log('  修改:', modified)
  console.log('  待选型:', ambiguous)
  console.log('  plan:', args.planPath)
  console.log('  preview:', path.join(args.outDir, 'preview.md'))
}

main()
  .catch((err) => {
    console.error(err)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())
